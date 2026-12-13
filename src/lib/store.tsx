import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { DocumentData, DocumentReference } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { Bytes, collection, deleteDoc, deleteField, doc, getDoc, getDocs, onSnapshot, query, setDoc, serverTimestamp, Timestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { runAppTransaction as runTransaction } from './transaction';
import { auth, configurationError, db, isDemo } from './firebase';
import { createDemoData, DEMO_USER_ID } from '../data/demo';
import { deleteDemoImage, readDemoImage, saveDemoImage } from '../data/images';
import { clearDemoAttachments, deleteDemoAttachment, readDemoAttachment, saveDemoAttachment } from '../data/attachments';
import type { AppContextValue, AppData, CalendarLink, EventBallot, Member, MoimEvent, MvpCandidateOverride, Poll, Post, PostAttachment, Receipt, Rsvp, SavedPlace, Vote } from './types';
import { assemblePostAttachment, MAX_POST_FILE_CHUNKS, POST_FILE_CHUNK_BYTES, preparePostAttachment, validatePostAttachments, validatePostFiles } from './attachments';
import type { PostFileManifest } from './attachments';
import { MAX_POST_PHOTOS, preparePostPhoto, prepareReceipt } from './image-upload';
import { errorMessage, uid } from './utils';
import { observeAuthSession, signInWithGoogle } from './google-auth';
import { reportError } from './telemetry';
import { kickKakaoCalendarSync } from './social-auth';
import { needsMemberName } from '../../shared/member-name';
import { registrationComplete } from './registration';
import { validContactEmail } from './member-email';
import { isMvpCandidate, mvpGuestCandidateId, mvpWindow } from './mvp';
import { classifyBankTransactions, MAX_BANK_IMPORT_ROWS } from './bank-import';
import type { TelemetryContext } from '../../shared/error-telemetry';
import { useTimeBoundary } from './useTimeBoundary';
import { isPollOpen } from './poll-list';
import { isNativeApp } from '../native/platform';
import { availablePollMemberIds } from '../../shared/poll-attendance';
import { AppContext } from './app-context';
import { activateOpenMember } from './open-membership';
import { makeAttendanceSession, saveCloudAttendance } from './attendance';
import { syncSurveyNominee } from './year-end-survey-data';
import { BYLAWS_NOTICE_BODY_LIMIT, BYLAWS_NOTICE_ID, createBylawsNotice } from './bylaws-notice';

function queueCalendarSync(batch: {set:(reference:DocumentReference<DocumentData>,data:DocumentData)=>unknown}, eventId: string, memberId: string) {
  const id=`${eventId}_${memberId}`;
  batch.set(doc(db!, 'calendarSyncRequests', id), {id,eventId,requestedBy:memberId,status:'pending',requestedAt:serverTimestamp()});
}

const DEMO_KEY = 'moim-demo-v1';
const emptyData = (): AppData => ({attendance:[],settings:{name:'우리 모임',description:'',smsEnabled:false,smsAutoOnConfirm:false},places:[],ledger:[],ballots:[],ballotResponses:[],mvpVotes:[],mvpCandidates:[],members:[],profiles:[],posts:[],comments:[],polls:[],votes:[],events:[],rsvps:[]});
function initialData(): AppData {
  if (!isDemo) return emptyData();
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      const {bylaws, ...data} = JSON.parse(raw) as AppData & {bylaws?: Parameters<typeof createBylawsNotice>[0]};
      if (data.settings && Array.isArray(data.posts) && Array.isArray(data.ledger) && Array.isArray(data.members) && Array.isArray(data.polls)) {
        const notice = bylaws && !data.posts.some(post => post.id === BYLAWS_NOTICE_ID) ? createBylawsNotice(bylaws, DEMO_USER_ID) : undefined;
        return {...data,attendance:data.attendance ?? [],posts:notice ? [notice,...data.posts] : data.posts,places:data.places ?? [],ballots:data.ballots ?? [],ballotResponses:data.ballotResponses ?? [],mvpVotes:data.mvpVotes ?? [],mvpCandidates:data.mvpCandidates ?? []};
      }
    }
  } catch { /* An invalid saved demo is replaced with the sample. */ }
  return createDemoData();
}
function replace<T extends {id: string}>(items: T[], item: T): T[] { return items.some(i=>i.id===item.id) ? items.map(i=>i.id===item.id ? item : i) : [...items,item]; }
const canonicalPositions=['','회장','부회장','총무'];
function validBirthday(value: string) {if(!value)return true;if(!/^\d{2}-\d{2}$/.test(value))return false;const date=new Date(`2000-${value}T12:00:00Z`);return Number.isFinite(date.getTime()) && date.toISOString().slice(5,10)===value;}
function eventEnd(event: MoimEvent): Date {return new Date(`${event.date}T${event.end}:00+09:00`);}
function clean<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

const sectionCollections = {
  '/board': ['posts', 'comments'],
  '/calendar': ['places'],
  '/ledger': ['ledger'],
  '/polls': ['places'],
  '/places': ['places'],
  '/settings': ['places'],
} as const;
type SectionCollection = (typeof sectionCollections)[keyof typeof sectionCollections][number];
const allSectionCollections = [...new Set(Object.values(sectionCollections).flat())];
function collectionsFor(pathname: string | null | undefined): readonly SectionCollection[] {
  if (pathname === undefined) return allSectionCollections;
  if (pathname === null) return [];
  return sectionCollections[pathname.replace(/\/+$/, '').toLowerCase() as keyof typeof sectionCollections] ?? [];
}

export function AppProvider({children, pathname}: {children: ReactNode; pathname?: string | null}) {
  const [data,setData] = useState<AppData>(initialData);
  const dataRef = useRef(data); dataRef.current = data;
  const [loading,setLoading] = useState(!isDemo && !configurationError);
  const [error,setError] = useState<string | null>(configurationError);
  const [authUid,setAuthUid] = useState<string | null>(null);
  const [authRetry,setAuthRetry] = useState(0);
  const [settingsOwner,setSettingsOwner] = useState<string|null>(null);
  const [loadedCollections, setLoadedCollections] = useState<ReadonlySet<string>>(() => new Set());
  const subscribeSection = useRef<((key: SectionCollection) => void) | null>(null);
  const [self,setSelf] = useState<Member | null>(null);
  const [demoSignedIn,setDemoSignedIn] = useState(true);
  const [imageUrls,setImageUrls] = useState<Record<string,string>>({});
  const imageCache = useRef(new Map<string,string>());
  const reverseImages = useRef(new Map<string,string>());
  const pendingImages = useRef(new Set<string>());
  const imageGeneration = useRef(0);
  const user = isDemo ? (demoSignedIn ? data.members.find(m=>m.id===DEMO_USER_ID) ?? null : null) : self;
  const canParticipate=user?.status==='active';
  const isAdmin = user?.status === 'active' && user.role === 'leader';
  const settingsReady = isDemo || (!!authUid && settingsOwner===authUid && !!self && ['active','pending'].includes(self.status));
  const routeDataReady = isDemo || collectionsFor(pathname).every(key => loadedCollections.has(key));
  const canCreatePoll = user?.status === 'active' && (isAdmin || user.canCreatePoll);
  const fileSession = useRef('');
  fileSession.current = `${isDemo ? demoSignedIn : authUid}:${user?.id ?? ''}:${user?.status ?? ''}`;

  const applyDemo = (next: AppData) => {
    try { localStorage.setItem(DEMO_KEY,JSON.stringify(next)); }
    catch { throw new Error('저장 공간이 부족해요. 브라우저의 사이트 저장 공간을 확인해 주세요.'); }
    dataRef.current = next; setData(next);
  };
  const active = () => { if(!user || user.status!=='active') throw new Error('승인된 멤버만 사용할 수 있어요.'); return user; };
  const readable=()=>{if(!user || !['active','pending'].includes(user.status))throw new Error('로그인 후 모임 내용을 볼 수 있어요.');return user;};
  const admin = () => { const actor=active(); if(actor.role!=='leader') throw new Error('관리자만 변경할 수 있어요.'); return actor; };
  const managePoll = (poll: Poll) => { const actor=active(); if(!isAdmin && !(actor.canCreatePoll && poll.creatorId===actor.id)) throw new Error('투표를 관리할 권한이 없어요.'); if(poll.status==='confirmed') throw new Error('확정한 투표는 변경할 수 없어요. 캘린더에서 일정을 수정해 주세요.'); return actor; };
  const database = () => { if(!db) throw new Error(configurationError ?? 'Firebase에 연결할 수 없어요.'); return db; };
  const checkFileSession = (session:string,uid:string) => {
    if(fileSession.current!==session || (!isDemo && auth?.currentUser?.uid!==uid))throw new Error('로그인 상태가 변경됐어요. 다시 시도해 주세요.');
  };
  const cleanupPostFile = async (id:string) => {
    if(isDemo) {
      if(!dataRef.current.posts.some(post=>post.attachments?.some(file=>file.id===id)))await deleteDemoAttachment(id);
    } else {
      const batch=writeBatch(database());
      for(let index=0;index<MAX_POST_FILE_CHUNKS;index++)batch.delete(doc(database(),'postFiles',id,'chunks',String(index)));
      batch.delete(doc(database(),'postFiles',id));await batch.commit();
    }
  };
  const normalizeImages = (images: string[]) => images.map(image=>reverseImages.current.get(image) ?? image);
  const displayImage = (path: string) => {
    if(imageUrls[path]) return imageUrls[path];
    if(!path.startsWith('storage:') && !path.startsWith('demo-image:') && !path.startsWith('photo:')) return path;
    const placeholder=`data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='600'%3E%3Crect width='800' height='600' fill='%23edf0f5'/%3E%3Ctext x='400' y='300' text-anchor='middle' fill='%23929baa' font-size='20' font-family='sans-serif'%3E사진 불러오는 중%3C/text%3E%3C/svg%3E#${encodeURIComponent(path)}`;
    reverseImages.current.set(placeholder,path);
    return placeholder;
  };
  const displayError = (problem: unknown) => { setError(errorMessage(problem)); setLoading(false); };

  useEffect(()=>{
    if(isDemo || !auth || !db) return;
    let previousUid:string|null=null;
    return observeAuthSession(auth,db,state=>{
      if(state.uid!==previousUid){setData(emptyData());setSettingsOwner(null);previousUid=state.uid;}
      setAuthUid(state.uid);setSelf(state.member);setLoading(state.loading);
      setError(state.error ? errorMessage(state.error):null);
    });
  },[authRetry]);

  useEffect(()=>{
    if(isDemo || !db || !self || ['active','pending'].includes(self.status)) return;
    return onSnapshot(doc(db,'profiles',self.id),snapshot=>{
      setData(previous=>({...previous,profiles:snapshot.exists() ? [{...snapshot.data(),id:snapshot.id} as AppData['profiles'][number]] : []}));
    },problem=>{reportError(problem,{kind:'data',context:'subscription-profiles'});displayError(problem);});
  },[self?.id,self?.status]);

  useEffect(()=>{
    if(isDemo || !db || !self || !['active','pending'].includes(self.status)) return;
    const database=db;
    let listening=true;
    const unsubscribers: (()=>void)[]=[];
    const listenedSections = new Set<SectionCollection>();
    setLoadedCollections(new Set());
    const markLoaded = (key: SectionCollection) => setLoadedCollections(previous => previous.has(key) ? previous : new Set([...previous,key]));
    const listen = (key: keyof Omit<AppData,'settings'>, target: ReturnType<typeof collection> | ReturnType<typeof query>, onLoaded?: () => void) => {
      unsubscribers.push(onSnapshot(target,snapshot=>{
        if (!listening) return;
        const values=snapshot.docs.map(item=>({...(item.data() as DocumentData),id:item.id}));
        setData(previous=>({...previous,[key]:values}));
        onLoaded?.();
      },problem=>{
        if (!listening) return;
        const context = key === 'mvpCandidates' ? 'subscription-mvpVotes' : `subscription-${key}` as TelemetryContext;
        reportError(problem,{kind:'data',context});
        displayError(problem);
        onLoaded?.();
      }));
    };
    const leader=self.status==='active' && self.role==='leader';
    listen('members',leader ? collection(database,'members') : query(collection(database,'members'),where('status','==','active')));
    if(leader) listen('profiles',collection(database,'profiles'));
    else unsubscribers.push(onSnapshot(doc(database,'profiles',self.id),snapshot=>setData(previous=>({...previous,profiles:snapshot.exists() ? [{...snapshot.data(),id:snapshot.id} as AppData['profiles'][number]] : []})),problem=>{reportError(problem,{kind:'data',context:'subscription-profiles'});displayError(problem);}));
    for(const key of ['polls','votes','events','rsvps','mvpVotes','mvpCandidates'] as const) listen(key,collection(database,key));
    subscribeSection.current = key => {
      if (listenedSections.has(key)) return;
      listenedSections.add(key);
      listen(key,collection(database,key),() => markLoaded(key));
    };
    unsubscribers.push(onSnapshot(doc(database,'settings','club'),snapshot=>{
      if(!listening)return;
      setSettingsOwner(self.id);
      if(snapshot.exists()) setData(previous=>({...previous,settings:{...snapshot.data(),smsEnabled:snapshot.data().smsEnabled===true,smsAutoOnConfirm:snapshot.data().smsAutoOnConfirm===true} as AppData['settings']}));
    },problem=>{reportError(problem,{kind:'data',context:'subscription-settings'});displayError(problem);}));
    return ()=>{listening=false;subscribeSection.current=null;unsubscribers.forEach(unsubscribe=>unsubscribe());};
  },[self?.id,self?.status,self?.role]);

  useEffect(() => {
    for (const key of collectionsFor(pathname)) subscribeSection.current?.(key);
  }, [pathname,self?.id,self?.status,self?.role]);

  useEffect(()=>{
    if(!isDemo && (!self || !['active','pending'].includes(self.status))) setData(emptyData());
  },[self?.id,self?.status]);

  const signupProfile=data.profiles.find(profile=>profile.id===user?.id);
  useEffect(()=>{
    if(!user || user.status!=='pending' || user.removedAt || !settingsReady || data.settings.requireApproval!==false
      || !registrationComplete(user.name,signupProfile && {...signupProfile,birthday:signupProfile.birthday ?? user.birthday}))return;
    const memberId=user.id;
    if(isDemo){
      const current=dataRef.current;
      applyDemo({...current,members:current.members.map(member=>member.id===memberId ? {...member,status:'active'}:member)});
      return;
    }
    if(!db)return;
    let alive=true;
    void activateOpenMember(db,memberId,()=>alive&&auth?.currentUser?.uid===memberId).catch(problem=>{
      if(!alive)return;
      reportError(problem,{kind:'auth',context:'member-bootstrap'});displayError(problem);
    });
    return()=>{alive=false;};
  },[user?.id,user?.status,user?.name,user?.birthday,user?.removedAt,settingsReady,data.settings.requireApproval,signupProfile?.phone,signupProfile?.area,signupProfile?.birthday]);

  useEffect(()=>{
    if(isDemo || (self && ['active','pending'].includes(self.status))) return;
    imageGeneration.current+=1;
    for(const url of imageCache.current.values()) URL.revokeObjectURL(url);
    imageCache.current.clear(); reverseImages.current.clear(); pendingImages.current.clear(); setImageUrls({});
  },[authUid,self?.status]);

  useEffect(()=>{
    if(!isDemo && (!db || !self || !['active','pending'].includes(self.status)))return;
    const loadPhoto=async(path:string)=>{
      if(imageCache.current.has(path) || pendingImages.current.has(path))return;
      const generation=imageGeneration.current;pendingImages.current.add(path);
      try{
        let blob:Blob|undefined;
        if(path.startsWith('photo:')){
          const snapshot=await getDoc(doc(db!,'photos',path.slice(6)));if(!snapshot.exists())throw new Error('사진을 찾을 수 없어요.');
          const imageURL=snapshot.data().imageURL as string;if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(imageURL) || imageURL.length>700000)throw new Error('사진 형식을 확인해 주세요.');
          blob=await (await fetch(imageURL)).blob();
        }else blob=path.startsWith('demo-image:') ? await readDemoImage(path.slice(11)) : await (await import('./firebase-storage')).readLegacyPhoto(path.slice(8));
        if(!blob)throw new Error('사진을 찾을 수 없어요.');
        if(generation!==imageGeneration.current)return;
        const url=URL.createObjectURL(blob);imageCache.current.set(path,url);reverseImages.current.set(url,path);setImageUrls(previous=>({...previous,[path]:url}));
      }catch(problem){if(generation===imageGeneration.current)setError(errorMessage(problem));}
      finally{pendingImages.current.delete(path);}
    };
    const pathFor=(element:Element)=>{const source=element.getAttribute('src') ?? '';const marker=source.lastIndexOf('#');if(marker<0)return null;try{const path=decodeURIComponent(source.slice(marker+1));return /^(photo:|storage:|demo-image:)/.test(path) ? path:null;}catch{return null;}};
    const observed=new WeakMap<Element,string>();
    const observer:IntersectionObserver|null=typeof IntersectionObserver!=='undefined' ? new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const path=pathFor(entry.target);observer?.unobserve(entry.target);if(path)void loadPhoto(path);}},{rootMargin:'300px'}):null;
    const watch=(image:Element)=>{const path=pathFor(image);if(observed.get(image)===path)return;observer?.unobserve(image);if(!path){observed.delete(image);return;}observed.set(image,path);if(observer)observer.observe(image);else void loadPhoto(path);};
    const imagesWithin=(node:Node,visit:(image:Element)=>void)=>{if(!(node instanceof Element))return;if(node.matches('img'))visit(node);node.querySelectorAll('img').forEach(visit);};
    // Grid edits can insert hundreds of nodes. Inspect only changed subtrees,
    // rather than scanning every image in the document on each mutation.
    const mutations=new MutationObserver(records=>{for(const record of records){if(record.type==='attributes')watch(record.target as Element);else{record.removedNodes.forEach(node=>imagesWithin(node,image=>{observer?.unobserve(image);observed.delete(image);}));record.addedNodes.forEach(node=>{if(node.isConnected)imagesWithin(node,watch);});}}});
    mutations.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});document.querySelectorAll('img').forEach(watch);
    return()=>{observer?.disconnect();mutations.disconnect();};
  },[self?.id,self?.status]);

  useEffect(()=>()=>{ for(const url of imageCache.current.values()) URL.revokeObjectURL(url); },[]);

  const boundaries = useMemo(() => [
    ...data.polls.filter(poll => poll.status === 'open' && poll.deadline).map(poll => Date.parse(poll.deadline!)),
    ...data.events.flatMap(event => {
      const {opens,closes} = mvpWindow(event);
      return [eventEnd(event).getTime(),opens,closes];
    }),
  ], [data.polls,data.events]);
  const now=useTimeBoundary(boundaries);
  const activeMemberIds=useMemo(()=>new Set(data.members.filter(member=>member.status==='active').map(member=>member.id)),[data.members]);
  const ongoingPollIds=useMemo(()=>new Set(data.polls.filter(poll=>isPollOpen(poll,now)).map(poll=>poll.id)),[data.polls,now]);
  const visibleVotes=useMemo(()=>data.votes.filter(vote=>!ongoingPollIds.has(vote.pollId)||activeMemberIds.has(vote.memberId)),[data.votes,ongoingPollIds,activeMemberIds]);
  const eventEndTimes=useMemo(()=>new Map(data.events.map(event=>[event.id,eventEnd(event).getTime()])),[data.events]);
  const visibleRsvps=useMemo(()=>data.rsvps.filter(rsvp=>{const end=eventEndTimes.get(rsvp.eventId);return end===undefined||end<=now||activeMemberIds.has(rsvp.memberId);}),[data.rsvps,eventEndTimes,activeMemberIds,now]);
  const visiblePosts=useMemo(()=>data.posts.map(post=>({...post,images:post.images.map(displayImage)})),[data.posts,imageUrls]);
  const visibleMembers=useMemo(()=>(isDemo ? data.members.map(member=>{const profile=data.profiles.find(p=>p.id===member.id);return {...member,phone:profile?.phone ?? member.phone,area:profile?.area ?? member.area};}):data.members).filter(member=>isAdmin||member.status==='active'),[data.members,isDemo ? data.profiles : null,isAdmin]);
  const visibleProfiles=useMemo(()=>isAdmin ? data.profiles : data.profiles.filter(profile=>profile.id===user?.id),[data.profiles,isAdmin,user?.id]);
  const value: AppContextValue = useMemo(()=>({
    ...data,
    now,votes:visibleVotes,rsvps:visibleRsvps,posts:visiblePosts,members:visibleMembers,profiles:visibleProfiles,
    user,loading,isDemo,isAdmin,settingsReady,routeDataReady,canParticipate,canCreatePoll,error,
    async login(forceAccountPicker=false) {
      if(isDemo) { setDemoSignedIn(true); return; }
      if(!auth) throw new Error(configurationError ?? 'Firebase 설정을 확인해 주세요.');
      if(!forceAccountPicker && auth.currentUser && !self){setAuthRetry(attempt=>attempt+1);return;}
      await signInWithGoogle(auth);
    },
    async logout() { if(isDemo) { setDemoSignedIn(false); return; } if(auth) await signOut(auth); if(isNativeApp)await Promise.all([import('../native/google').then(module=>module.clearNativeGoogleSession()),import('../native/auth-state').then(module=>module.clearNativeAttempt())]).catch(()=>{}); },
    async saveSettings(settings) {
      admin();if(!settingsReady)throw new Error('모임 정보를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.');const base={name:settings.name.trim(),description:settings.description.trim(),...(settings.photoURL ? {photoURL:settings.photoURL}:{})};
      if(!base.name || base.name.length>40 || base.description.length>140)throw new Error('모임 이름은 1–40자, 소개는 140자 이내로 입력해 주세요.');
      if(base.photoURL && (base.photoURL.length>180000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(base.photoURL)))throw new Error('모임 사진은 JPG, PNG, WebP 형식의 작은 이미지로 올려주세요.');
      if((settings.smsEnabled!==undefined && typeof settings.smsEnabled!=='boolean') || (settings.smsAutoOnConfirm!==undefined && typeof settings.smsAutoOnConfirm!=='boolean'))throw new Error('문자 알림 설정을 확인해 주세요.');
      if(settings.requireApproval!==undefined && typeof settings.requireApproval!=='boolean')throw new Error('가입 승인 설정을 확인해 주세요.');
      const build=(current?:AppData['settings'])=>{
        const bankName=(settings.bankName ?? current?.bankName ?? '').trim();
        const bankAccount=(settings.bankAccount ?? current?.bankAccount ?? '').replace(/[\s-]/g,'');
        if(bankName.length>40 || ((bankName || bankAccount) && (!bankName || !/^[0-9]{8,30}$/.test(bankAccount))))throw new Error('은행과 계좌번호를 확인해 주세요.');
        return {...base,...(bankAccount ? {bankName,bankAccount}:{}),smsEnabled:settings.smsEnabled ?? current?.smsEnabled ?? false,smsAutoOnConfirm:settings.smsAutoOnConfirm ?? current?.smsAutoOnConfirm ?? false,requireApproval:settings.requireApproval ?? current?.requireApproval ?? true};
      };
      if(isDemo)applyDemo({...dataRef.current,settings:build(dataRef.current.settings)});
      else await runTransaction(database(),async transaction=>{const settingsRef=doc(database(),'settings','club');const snapshot=await transaction.get(settingsRef);transaction.set(settingsRef,build(snapshot.exists() ? snapshot.data() as AppData['settings']:undefined));});
    },
    async savePlace(place) {
      admin();const name=place.name.trim(),address=place.address.trim();if(!name || name.length>80 || !address || address.length>300)throw new Error('장소 이름은 80자, 주소는 300자 이내로 입력해 주세요.');
      const now=new Date().toISOString();const build=(current?:SavedPlace)=>({id:place.id,name,address,createdAt:current?.createdAt ?? now,updatedAt:now});
      if(isDemo)applyDemo({...dataRef.current,places:replace(dataRef.current.places,build(dataRef.current.places.find(item=>item.id===place.id)))});
      else await runTransaction(database(),async transaction=>{const placeRef=doc(database(),'places',place.id);const snapshot=await transaction.get(placeRef);transaction.set(placeRef,build(snapshot.exists() ? snapshot.data() as SavedPlace:undefined));});
    },
    async deletePlace(id) {
      admin();if(isDemo)applyDemo({...dataRef.current,places:dataRef.current.places.filter(place=>place.id!==id)});else await deleteDoc(doc(database(),'places',id));
    },
    async importBankTransactions(transactions) {
      const actor=active();if(!['leader','treasurer'].includes(actor.role))throw new Error('관리자와 회계 담당만 회계를 관리할 수 있어요.');
      if(!transactions.length||transactions.length>MAX_BANK_IMPORT_ROWS||new Set(transactions.map(row=>row.id)).size!==transactions.length)throw new Error('가져올 거래내역을 다시 확인해 주세요.');
      for(const row of transactions)if(!/^banktx-[a-f0-9]{64}$/.test(row.id)||!Number.isSafeInteger(row.amount)||row.amount<=0||row.amount>1e10||!['income','expense'].includes(row.type)||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!row.description||row.description.length>1000||row.memo.length>2000)throw new Error('가져올 거래내역을 다시 확인해 주세요.');
      const now=new Date().toISOString();
      const build=(row:typeof transactions[number])=>({id:row.id,type:row.type,category:row.category,amount:row.amount,date:row.date,description:row.description,...(row.memo?{memo:row.memo}:{}),creatorId:actor.id,createdAt:row.createdAt,updatedAt:now});
      if(isDemo){const current=dataRef.current;const rows=classifyBankTransactions(transactions,current.ledger),fresh=rows.filter(row=>!row.duplicateId);applyDemo({...current,ledger:[...current.ledger,...fresh.map(row=>build(row.transaction))]});return {added:fresh.length,skipped:rows.length-fresh.length};}
      const snapshot=await getDocs(collection(database(),'ledger'));
      const ledger=snapshot.docs.map(document=>({...document.data(),id:document.id} as AppData['ledger'][number]));
      const rows=classifyBankTransactions(transactions,ledger);
      return runTransaction(database(),async transaction=>{
        const refs=[...new Set(rows.flatMap(row=>[row.transaction.id,...(row.duplicateId?[row.duplicateId]:[])]))];
        const current=await Promise.all(refs.map(id=>transaction.get(doc(database(),'ledger',id))));
        const exists=new Set(current.filter(document=>document.exists()).map(document=>document.id));let added=0;
        for(const row of rows){if(exists.has(row.transaction.id)||(row.duplicateId&&exists.has(row.duplicateId)))continue;transaction.set(doc(database(),'ledger',row.transaction.id),build(row.transaction));added++;}
        return {added,skipped:rows.length-added};
      });
    },
    async saveLedgerEntry(entry,editing=false) {
      const actor=active(); if(!['leader','treasurer'].includes(actor.role)) throw new Error('관리자와 회계 담당만 회계를 관리할 수 있어요.');
      const old=dataRef.current.ledger.find(item=>item.id===entry.id);
      const mustExist=editing || !!old;
      if(isDemo && editing && !old)throw new Error('이미 삭제된 회계 내역이에요. 목록에서 다시 확인해 주세요.');
      if(isDemo && old && old.updatedAt!==entry.updatedAt)throw new Error('다른 변경이 있어요. 회계 내역을 다시 확인해 주세요.');
      if(!['income','expense'].includes(entry.type) || !Number.isSafeInteger(entry.amount) || entry.amount<=0 || entry.amount>1e10 || !entry.category.trim() || entry.category.length>40 || !entry.description.trim() || entry.description.length>1000 || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new Error('거래 날짜, 금액과 내용을 확인해 주세요.');
      if(entry.memo!==undefined && (typeof entry.memo!=='string' || entry.memo.length>2000))throw new Error('비고는 2,000자 이내로 입력해 주세요.');
      const now=new Date().toISOString();
      const build=(current?: typeof entry)=>{const {hasReceipt:_incomingReceipt,memo:_incomingMemo,...fields}=entry;const memo=entry.memo ?? current?.memo;return clean({...fields,...(memo ? {memo}:{}),category:entry.category.trim(),description:entry.description.trim(),creatorId:current?.creatorId ?? actor.id,createdAt:current?.createdAt ?? now,updatedAt:now,...(current?.hasReceipt ? {hasReceipt:true}:{})});};
      if(isDemo) applyDemo({...dataRef.current,ledger:replace(dataRef.current.ledger,build(old))});
      else await runTransaction(database(),async transaction=>{const entryRef=doc(database(),'ledger',entry.id);const snapshot=await transaction.get(entryRef);if(mustExist && !snapshot.exists())throw new Error('이미 삭제된 회계 내역이에요. 목록에서 다시 확인해 주세요.');if(snapshot.exists() && (!mustExist || snapshot.data().updatedAt!==entry.updatedAt))throw new Error('다른 변경이 있어요. 회계 내역을 다시 확인해 주세요.');transaction.set(entryRef,build(snapshot.exists() ? snapshot.data() as typeof entry:undefined));});
      return now;
    },
    async deleteLedgerEntry(id) {
      const actor=active(); if(!['leader','treasurer'].includes(actor.role)) throw new Error('관리자와 회계 담당만 회계를 관리할 수 있어요.');
      if(isDemo){applyDemo({...dataRef.current,ledger:dataRef.current.ledger.filter(item=>item.id!==id)});await deleteDemoImage(`receipt-${id}`);}
      else {const batch=writeBatch(database());batch.delete(doc(database(),'receipts',id));batch.delete(doc(database(),'ledger',id));await batch.commit();}
    },
    async getReceipt(entryId) {
      readable();if(isDemo && !dataRef.current.ledger.some(entry=>entry.id===entryId && entry.hasReceipt))return null;
      if(isDemo){const blob=await readDemoImage(`receipt-${entryId}`);return blob ? JSON.parse(await blob.text()) as Receipt:null;}
      const snapshot=await getDoc(doc(database(),'receipts',entryId));return snapshot.exists() ? snapshot.data() as Receipt:null;
    },
    async saveReceipt(entryId,file) {
      const actor=active();if(!['leader','treasurer'].includes(actor.role))throw new Error('관리자와 회계 담당만 영수증을 관리할 수 있어요.');
      if(isDemo && !dataRef.current.ledger.some(entry=>entry.id===entryId))throw new Error('회계 내역을 찾을 수 없어요.');
      const prepared=file ? await prepareReceipt(file):null;
      if(prepared && (!prepared.fileName || prepared.fileName.length>200 || prepared.imageURL.length>700000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(prepared.imageURL)))throw new Error('영수증 이미지 크기와 형식을 확인해 주세요.');
      const receipt:Receipt|null=prepared ? {entryId,...prepared,uploadedBy:actor.id,updatedAt:new Date().toISOString()}:null;
      if(isDemo){if(receipt)await saveDemoImage(`receipt-${entryId}`,new Blob([JSON.stringify(receipt)],{type:'application/json'}));applyDemo({...dataRef.current,ledger:dataRef.current.ledger.map(entry=>entry.id===entryId ? {...entry,hasReceipt:!!receipt}:entry)});if(!receipt)await deleteDemoImage(`receipt-${entryId}`);}
      else {const batch=writeBatch(database());const receiptRef=doc(database(),'receipts',entryId);if(receipt)batch.set(receiptRef,receipt);else batch.delete(receiptRef);batch.update(doc(database(),'ledger',entryId),{hasReceipt:!!receipt});await batch.commit();}
    },
    async savePreferences(preferences) {
      if(!user)throw new Error('로그인 후 개인 설정을 저장할 수 있어요.');
      if(!['ko','en'].includes(preferences.language) || !['system','light','dark'].includes(preferences.theme))throw new Error('언어와 화면 설정을 확인해 주세요.');
      const id=user.id;const build=(current?:AppData['profiles'][number])=>({...current,id,phone:current?.phone ?? '',area:current?.area ?? '',language:preferences.language,theme:preferences.theme});
      if(isDemo)applyDemo({...dataRef.current,profiles:replace(dataRef.current.profiles,build(dataRef.current.profiles.find(profile=>profile.id===id)))});
      else await runTransaction(database(),async transaction=>{const profileRef=doc(database(),'profiles',id);const snapshot=await transaction.get(profileRef);transaction.set(profileRef,build(snapshot.exists() ? snapshot.data() as AppData['profiles'][number]:undefined));});
    },
    async saveContactEmail(value) {
      if (!user || !['active', 'pending'].includes(user.status) || user.isRoster)
        throw new Error('로그인 후 이메일을 등록해 주세요.');
      const contactEmail = value.trim();
      if (!validContactEmail(contactEmail)) throw new Error('이메일 주소를 확인해 주세요.');
      if (isDemo) {
        const current = dataRef.current;
        applyDemo({ ...current, members: current.members.map(member => member.id === user.id ? { ...member, contactEmail } : member) });
      } else {
        await updateDoc(doc(database(), 'members', user.id), { contactEmail });
      }
    },
    async saveProfile(id,profile) {
      if(!user || (id!==user.id && !isAdmin))throw new Error('프로필을 변경할 권한이 없어요.');
      const name=profile.name.trim(),phone=profile.phone.trim(),area=profile.area.trim(),birthday=profile.birthday?.trim();
      if(id===user.id && user.status==='pending' && !registrationComplete(name,{phone,area,birthday:birthday ?? user.birthday}))throw new Error('이름·전화번호·거주 지역·생일을 모두 입력해 주세요.');
      const basketballPosition = profile.basketballPosition;
      if(needsMemberName(name) || name.length>30 || phone.length>30 || area.length>100 || (birthday!==undefined && !validBirthday(birthday))
        || (basketballPosition !== undefined && !['', 'PG', 'SG', 'SF', 'PF', 'C'].includes(basketballPosition)))throw new Error('프로필 입력 내용을 확인해 주세요.');
      const build=(current?:AppData['profiles'][number],member?:Member)=>{const value=birthday===undefined ? member?.birthday ?? current?.birthday:birthday;return {id,phone,area,...(value ? {birthday:value}:{}),...(current?.language ? {language:current.language}:{}),...(current?.theme ? {theme:current.theme}:{})};};
      if(isDemo){const current=dataRef.current;const next=build(current.profiles.find(item=>item.id===id),current.members.find(member=>member.id===id));applyDemo({...current,members:current.members.map(member=>{if(member.id!==id)return member;const {birthday:_oldBirthday,...fields}=member;if (basketballPosition !== undefined) {
          if (basketballPosition) fields.basketballPosition = basketballPosition;
          else delete fields.basketballPosition;
        }
        return {...fields,name,phone,area,...(next.birthday ? {birthday:next.birthday}:{})};}),profiles:replace(current.profiles,next)});}
      else await runTransaction(database(),async transaction=>{const profileRef=doc(database(),'profiles',id),memberRef=doc(database(),'members',id);const [snapshot,member]=await Promise.all([transaction.get(profileRef),transaction.get(memberRef)]);const next=build(snapshot.exists() ? snapshot.data() as AppData['profiles'][number]:undefined,member.exists() ? member.data() as Member:undefined);transaction.update(memberRef,{name,phone,area,birthday:next.birthday ?? deleteField(),
        ...(basketballPosition !== undefined ? { basketballPosition: basketballPosition || deleteField() } : {})});transaction.set(profileRef,next);});
    },
    async addRosterMember(input) {
      admin();const name=input.name.trim(),phone=input.phone.trim(),area=input.area.trim(),birthday=input.birthday?.trim(),position=input.position?.trim();
      if(!name || name.length>30 || phone.length>30 || area.length>100 || (birthday!==undefined && !validBirthday(birthday)) || !canonicalPositions.includes(position ?? ''))throw new Error('이름, 연락처, 생일과 직책을 확인해 주세요.');
      const membershipType=input.membershipType ?? 'regular';
      if(membershipType!=='regular' && membershipType!=='nonMember')throw new Error('회원 구분을 확인해 주세요.');
      const id=`roster-${uid()}`;const member:Member={id,name,email:'',phone,area,role:'member',status:'active',membershipType,canCreatePoll:false,joinedAt:new Date().toISOString(),isRoster:true,...(position ? {position}:{}),...(birthday ? {birthday}:{})};const profile={id,phone,area,...(birthday ? {birthday}:{})};
      if(isDemo)applyDemo({...dataRef.current,members:[...dataRef.current.members,member],profiles:[...dataRef.current.profiles,profile]});
      else {const batch=writeBatch(database());batch.set(doc(database(),'members',id),member);batch.set(doc(database(),'profiles',id),profile);await batch.commit();}
    },
    async linkRosterMember(rosterId,userId) {
      admin();if(rosterId===userId)throw new Error('연결할 가입 계정을 선택해 주세요.');
      const merge=(source:Member|undefined,target:Member|undefined,sourceProfile?:AppData['profiles'][number],targetProfile?:AppData['profiles'][number])=>{
        if(!source?.isRoster || !target || target.isRoster || !target.email)throw new Error('명부와 가입 계정을 다시 확인해 주세요.');
        const birthday=source.birthday ?? sourceProfile?.birthday ?? target.birthday ?? targetProfile?.birthday;
        const membershipType=target.role==='leader' ? 'regular' : source.membershipType ?? target.membershipType;
        const basketballPosition = target.basketballPosition ?? source.basketballPosition;
        const member:Member={...target,name:source.name,status:'active',isRoster:false,...(basketballPosition ? {basketballPosition} : {}),...(membershipType ? {membershipType}:{}),...(source.position && canonicalPositions.includes(source.position) ? {position:source.position}:{}),...(birthday ? {birthday}:{})};
        const profile={id:userId,phone:sourceProfile?.phone || targetProfile?.phone || '',area:sourceProfile?.area || targetProfile?.area || '',...(birthday ? {birthday}:{}),...(targetProfile?.language ? {language:targetProfile.language}:{}),...(targetProfile?.theme ? {theme:targetProfile.theme}:{})};
        return {member:{...member,phone:profile.phone,area:profile.area},profile};
      };
      if(isDemo){const current=dataRef.current;const merged=merge(current.members.find(item=>item.id===rosterId),current.members.find(item=>item.id===userId),current.profiles.find(item=>item.id===rosterId),current.profiles.find(item=>item.id===userId));applyDemo({...current,members:replace(current.members.filter(item=>item.id!==rosterId),merged.member),profiles:replace(current.profiles.filter(item=>item.id!==rosterId),merged.profile)});}
      else await runTransaction(database(),async transaction=>{const sourceRef=doc(database(),'members',rosterId),targetRef=doc(database(),'members',userId),sourceProfileRef=doc(database(),'profiles',rosterId),targetProfileRef=doc(database(),'profiles',userId);const [source,target,sourceProfile,targetProfile]=await Promise.all([transaction.get(sourceRef),transaction.get(targetRef),transaction.get(sourceProfileRef),transaction.get(targetProfileRef)]);const merged=merge(source.exists() ? source.data() as Member:undefined,target.exists() ? target.data() as Member:undefined,sourceProfile.exists() ? sourceProfile.data() as AppData['profiles'][number]:undefined,targetProfile.exists() ? targetProfile.data() as AppData['profiles'][number]:undefined);transaction.set(targetRef,merged.member);transaction.set(targetProfileRef,merged.profile);transaction.delete(sourceRef);if(sourceProfile.exists())transaction.delete(sourceProfileRef);});
    },
    async removeMember(id) {
      const actor=admin();if(id===actor.id)throw new Error('본인 계정은 삭제할 수 없어요.');
      const removedAt=new Date().toISOString();
      const build=(member:Member|undefined):Member=>{
        if(!member||member.removedAt)throw new Error('이미 삭제된 멤버예요.');
        return {id:member.id,name:member.name,email:member.email,joinedAt:member.joinedAt,...(member.isRoster!==undefined?{isRoster:member.isRoster}:{}),role:'member',status:'rejected',canCreatePoll:false,removedAt,removedBy:actor.id};
      };
      if(isDemo){const current=dataRef.current,next=build(current.members.find(member=>member.id===id));await syncSurveyNominee(next);applyDemo({...current,members:replace(current.members,next),profiles:replace(current.profiles,{id,phone:'',area:''})});}
      else await runTransaction(database(),async transaction=>{
        const target=doc(database(),'members',id),snapshot=await transaction.get(target);
        const next=build(snapshot.exists()?snapshot.data() as Member:undefined);
        await syncSurveyNominee(next,transaction);
        transaction.set(target,next);
        transaction.set(doc(database(),'profiles',id),{id,phone:'',area:''});
      });
    },
    async updateMember(id,patch) {
      const actor=admin(); const current=dataRef.current.members.find(member=>member.id===id); if(!current || current.removedAt) throw new Error('멤버를 찾을 수 없어요.');
      if(id===actor.id && ((patch.role && patch.role!=='leader') || (patch.status && patch.status!=='active'))) throw new Error('본인의 관리자 권한은 해제할 수 없어요.');
      if(patch.position!==undefined && patch.position!==current.position && !canonicalPositions.includes(patch.position))throw new Error('직책은 회장, 부회장, 총무 중에서 선택해 주세요.');
      if(patch.membershipType!==undefined && !['regular','nonMember'].includes(patch.membershipType)) throw new Error('회원 구분을 확인해 주세요.');
      const updates=patch.role==='leader' ? {...patch,membershipType:'regular' as const} : patch;
      const next={...current,...updates};
      if(!['leader','treasurer','member'].includes(next.role) || !['active','pending','rejected'].includes(next.status)) throw new Error('유효한 역할과 가입 상태를 선택해 주세요.');
      if(next.role==='leader' && next.membershipType==='nonMember') throw new Error('관리자는 정회원으로 등록해 주세요.');
      const affectsNominees=updates.membershipType!==undefined || updates.status!==undefined;
      if(isDemo) {
        if(affectsNominees) await syncSurveyNominee(next);
        applyDemo({...dataRef.current,members:replace(dataRef.current.members,next)});
      } else {
        const target=doc(database(),'members',id);
        if (!affectsNominees) await updateDoc(target,clean(updates));
        else await runTransaction(database(),async transaction=>{
          const saved=(await transaction.get(target)).data() as Member|undefined;
          if(!saved || saved.removedAt)throw new Error('멤버를 찾을 수 없어요.');
          await syncSurveyNominee({...saved,...updates},transaction);
          transaction.update(target,clean(updates));
        });
      }
    },
    async savePost(post,newFiles=[],options={}) {
      const actor=active(); const old=dataRef.current.posts.find(item=>item.id===post.id);
      const expectedExisting=options.editing ?? Boolean(old);
      const pinChanged=options.pinChanged ?? (post.pinned!==(old?.pinned ?? false));
      if(expectedExisting && !old)throw new Error('이미 삭제된 게시글이에요. 목록에서 다시 확인해 주세요.');
      if(old && old.updatedAt!==post.updatedAt) throw new Error('다른 변경이 있어요. 글을 다시 확인한 뒤 수정해 주세요.');
      if(old && old.authorId!==actor.id && !isAdmin) throw new Error('작성자만 글을 수정할 수 있어요.');
      if(!isAdmin && (post.category==='notice' || (pinChanged && post.pinned!==(old?.pinned ?? false)) || old?.category==='notice')) throw new Error('공지사항은 관리자만 작성할 수 있어요.');
      if(!post.title.trim() || post.title.length>120 || post.body.length>(post.id===BYLAWS_NOTICE_ID ? BYLAWS_NOTICE_BODY_LIMIT : 20000) || post.images.length>8) throw new Error('제목, 본문과 사진 개수를 확인해 주세요.');
      const retained=post.attachments ?? old?.attachments ?? [];
      validatePostAttachments(retained);validatePostFiles(newFiles,retained.length);
      const session=fileSession.current;
      const staged:PostAttachment[]=[];
      const now=new Date().toISOString();
      try {
        for(const file of newFiles) {
          const prepared=await preparePostAttachment(file,post.id,old?.authorId ?? actor.id,actor.id);
          checkFileSession(session,actor.id);staged.push(prepared.attachment);
          if(isDemo)await saveDemoAttachment(prepared.manifest,file);
          else {
            const batch=writeBatch(database());
            for(const [index,bytes] of prepared.chunks.entries())batch.set(doc(database(),'postFiles',prepared.attachment.id,'chunks',String(index)),{index,bytes:Bytes.fromUint8Array(bytes)});
            batch.set(doc(database(),'postFiles',prepared.attachment.id),{...prepared.manifest});await batch.commit();
          }
          checkFileSession(session,actor.id);
        }
        const attachments=[...retained,...staged];
        const next:Post=clean({...post,attachments,title:post.title.trim(),authorId:old?.authorId ?? actor.id,createdAt:old?.createdAt ?? now,updatedAt:now,likedBy:old?.likedBy ?? [],images:normalizeImages(post.images)});
        let removed:PostAttachment[]=[];
        checkFileSession(session,actor.id);
        if(isDemo) {
          removed=(old?.attachments ?? []).filter(file=>!attachments.some(value=>value.id===file.id));
          const currentPosts = dataRef.current.posts;
          const current = currentPosts.find(item => item.id === post.id);
          applyDemo({...dataRef.current,posts:replace(currentPosts,{...next,pinned:pinChanged ? next.pinned : current?.pinned ?? false})});
        } else removed=await runTransaction(database(),async transaction=>{
          const postRef=doc(database(),'posts',post.id);const snapshot=await transaction.get(postRef);
          checkFileSession(session,actor.id);
          if(expectedExisting && !snapshot.exists())throw new Error('이미 삭제된 게시글이에요. 목록에서 다시 확인해 주세요.');
          if(snapshot.exists()) {
            const current=snapshot.data() as Post;
            if(current.updatedAt!==post.updatedAt)throw new Error('다른 변경이 있어요. 글을 다시 확인한 뒤 수정해 주세요.');
            if(current.authorId!==actor.id && !isAdmin)throw new Error('작성자만 글을 수정할 수 있어요.');
            transaction.set(postRef,{...next,authorId:current.authorId,createdAt:current.createdAt,likedBy:current.likedBy,pinned:pinChanged ? next.pinned : current.pinned ?? false});
            return (current.attachments ?? []).filter(file=>!attachments.some(value=>value.id===file.id));
          }
          transaction.set(postRef,next);return [];
        });
        await Promise.allSettled(removed.map(file=>cleanupPostFile(file.id)));
      } catch(problem) {
        // The cleanup rules preserve a file if a lost acknowledgement already linked it to a post.
        await Promise.allSettled(staged.map(file=>cleanupPostFile(file.id)));
        throw problem;
      }
    },
    async setPostPinned(postId, pinned) {
      admin();
      if (!isDemo) {
        await updateDoc(doc(database(), 'posts', postId), { pinned });
        return;
      }
      const current = dataRef.current;
      const post = current.posts.find(item => item.id === postId);
      if (!post) throw new Error('이미 삭제된 게시글이에요. 목록에서 다시 확인해 주세요.');
      applyDemo({ ...current, posts: replace(current.posts, { ...post, pinned }) });
    },
    async getPostAttachment(postId,attachmentId) {
      const actor=readable(),session=fileSession.current;
      const infoError=()=>new Error('첨부 파일 정보를 확인해 주세요.');
      if(!/^[A-Za-z0-9_-]{1,80}$/.test(attachmentId) || !/^[A-Za-z0-9:_-]{1,128}$/.test(postId))throw infoError();
      const post=isDemo ? dataRef.current.posts.find(value=>value.id===postId) : (await getDoc(doc(database(),'posts',postId))).data() as Post|undefined;
      const attachment=post?.attachments?.find(file=>file.id===attachmentId);
      if(!attachment)throw infoError();validatePostAttachments([attachment]);
      let manifest:PostFileManifest,chunks:{index:number;bytes:Uint8Array}[];
      if(isDemo) {
        const saved=await readDemoAttachment(attachmentId);if(!saved)throw infoError();manifest=saved.manifest;
        const bytes=new Uint8Array(await saved.blob.arrayBuffer());chunks=[];
        for(let offset=0;offset<bytes.byteLength;offset+=POST_FILE_CHUNK_BYTES)chunks.push({index:chunks.length,bytes:bytes.slice(offset,offset+POST_FILE_CHUNK_BYTES)});
      } else {
        const snapshot=await getDoc(doc(database(),'postFiles',attachmentId));if(!snapshot.exists())throw infoError();manifest=snapshot.data() as PostFileManifest;
        if(!Number.isInteger(manifest.chunkCount) || manifest.chunkCount<1 || manifest.chunkCount>MAX_POST_FILE_CHUNKS)throw infoError();
        const snapshots=await Promise.all(Array.from({length:manifest.chunkCount},(_,index)=>getDoc(doc(database(),'postFiles',attachmentId,'chunks',String(index)))));
        chunks=snapshots.map(value=>{const data=value.data();if(!data || !(data.bytes instanceof Bytes))throw infoError();return {index:data.index as number,bytes:data.bytes.toUint8Array()};});
      }
      if(manifest.postId!==postId || manifest.id!==attachmentId || manifest.name!==attachment.name || manifest.size!==attachment.size || manifest.mimeType!==attachment.mimeType)throw infoError();
      const blob=await assemblePostAttachment(manifest,chunks);
      checkFileSession(session,actor.id);
      if(isDemo && !dataRef.current.posts.find(value=>value.id===postId)?.attachments?.some(file=>file.id===attachmentId))throw infoError();
      return blob;
    },
    async deletePost(id) {
      const actor=active(); const post=dataRef.current.posts.find(item=>item.id===id); if(!post || (!isAdmin && post.authorId!==actor.id)) throw new Error('글을 삭제할 권한이 없어요.');
      if(!isAdmin && post.category==='notice') throw new Error('공지사항은 관리자만 관리할 수 있어요.');
      let removed=post.attachments ?? [];
      if(isDemo)applyDemo({...dataRef.current,posts:dataRef.current.posts.filter(item=>item.id!==id),comments:dataRef.current.comments.filter(item=>item.postId!==id)});
      else removed=await runTransaction(database(),async transaction=>{
        const target=doc(database(),'posts',id),snapshot=await transaction.get(target);if(!snapshot.exists())return [];
        const current=snapshot.data() as Post;if(!isAdmin && (current.authorId!==actor.id || current.category==='notice'))throw new Error('글을 삭제할 권한이 없어요.');
        transaction.delete(target);return current.attachments ?? [];
      });
      await Promise.allSettled(removed.map(file=>cleanupPostFile(file.id)));
    },
    async toggleLike(id) {
      const actor=active();
      if(isDemo) { const post=dataRef.current.posts.find(item=>item.id===id); if(!post) throw new Error('글을 찾을 수 없어요.'); const likedBy=post.likedBy.includes(actor.id) ? post.likedBy.filter(item=>item!==actor.id) : [...post.likedBy,actor.id]; applyDemo({...dataRef.current,posts:replace(dataRef.current.posts,{...post,likedBy})}); }
      else await runTransaction(database(),async transaction=>{ const postRef=doc(database(),'posts',id); const snapshot=await transaction.get(postRef); if(!snapshot.exists()) throw new Error('글을 찾을 수 없어요.'); const likedBy=(snapshot.data().likedBy ?? []) as string[]; transaction.update(postRef,{likedBy:likedBy.includes(actor.id) ? likedBy.filter(item=>item!==actor.id) : [...likedBy,actor.id]}); });
    },
    async addComment(postId,body) {
      const actor=active(); if(!body.trim() || body.length>2000) throw new Error('댓글은 1–2,000자로 입력해 주세요.');
      const comment={id:uid(),postId,authorId:actor.id,body:body.trim(),createdAt:new Date().toISOString()};
      if(isDemo) { if(!dataRef.current.posts.some(post=>post.id===postId)) throw new Error('글을 찾을 수 없어요.'); applyDemo({...dataRef.current,comments:[...dataRef.current.comments,comment]}); } else await setDoc(doc(database(),'comments',comment.id),comment);
    },
    async deleteComment(id) {
      const actor=active(); const comment=dataRef.current.comments.find(item=>item.id===id); if(!comment || (!isAdmin && comment.authorId!==actor.id)) throw new Error('댓글을 삭제할 권한이 없어요.');
      if(isDemo) applyDemo({...dataRef.current,comments:dataRef.current.comments.filter(item=>item.id!==id)}); else await deleteDoc(doc(database(),'comments',id));
    },
    async savePoll(poll,editing=false) {
      const actor=active(); const old=dataRef.current.polls.find(item=>item.id===poll.id);
      const mustExist=editing || !!old;
      if(editing && !old)throw new Error('이미 삭제된 투표예요. 목록에서 다시 확인해 주세요.');
      if(old && old.updatedAt!==poll.updatedAt) throw new Error('다른 변경이 있어요. 새로 확인한 뒤 수정해 주세요.');
      if(old) managePoll(old); else if(!canCreatePoll) throw new Error('투표 생성 권한이 필요해요.');
      if(poll.status==='confirmed') throw new Error('결과에서 일정을 확정해 주세요.');
      if(!poll.title.trim() || poll.title.length>120 || poll.description.length>5000 || poll.slots.length<1 || poll.slots.length>2000 || new Set(poll.slots.map(slot=>slot.id)).size!==poll.slots.length || poll.slots.some(slot=>!/^\d{4}-\d{2}-\d{2}$/.test(slot.date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.start) || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(slot.end) || slot.start>=slot.end)) throw new Error('투표 제목과 후보 날짜·시간을 확인해 주세요.');
      if(poll.deadline!==null && !Number.isFinite(new Date(poll.deadline).getTime())) throw new Error('마감 일시를 확인해 주세요.');
      if(poll.slotMinutes!==undefined && ![30,60].includes(poll.slotMinutes)) throw new Error('선택 단위는 30분 또는 1시간으로 정해 주세요.');
      if(poll.timeWindows && (poll.timeWindows.length>248 || poll.timeWindows.some(window=>!/^\d{4}-\d{2}-\d{2}$/.test(window.date) || !/^\d{2}:\d{2}$/.test(window.start) || !/^\d{2}:\d{2}$/.test(window.end) || window.start>=window.end))) throw new Error('날짜별 시간대를 확인해 주세요.');
      const now=new Date().toISOString();
      const next=clean({...poll,title:poll.title.trim(),slotIds:poll.slots.map(slot=>slot.id),creatorId:old?.creatorId ?? actor.id,createdAt:old?.createdAt ?? now,updatedAt:now});
      if(isDemo) applyDemo({...dataRef.current,polls:replace(dataRef.current.polls,next)});
      else await runTransaction(database(),async transaction=>{ const pollRef=doc(database(),'polls',poll.id); const snapshot=await transaction.get(pollRef); if(mustExist && !snapshot.exists())throw new Error('이미 삭제된 투표예요. 목록에서 다시 확인해 주세요.'); if(snapshot.exists()) { const current=snapshot.data() as Poll; managePoll(current); if(!mustExist || current.updatedAt!==poll.updatedAt) throw new Error('다른 변경이 있어요. 새로 확인한 뒤 수정해 주세요.'); } transaction.set(pollRef,{...next,deadlineAt:next.deadline===null ? null : Timestamp.fromDate(new Date(next.deadline))}); });
    },
    async deletePoll(id) {
      const poll=dataRef.current.polls.find(item=>item.id===id); if(!poll) throw new Error('투표를 찾을 수 없어요.'); managePoll(poll);
      if(isDemo) applyDemo({...dataRef.current,polls:dataRef.current.polls.filter(item=>item.id!==id),votes:dataRef.current.votes.filter(item=>item.pollId!==id)});
      else await runTransaction(database(),async transaction=>{const pollRef=doc(database(),'polls',id); const snapshot=await transaction.get(pollRef); if(!snapshot.exists()) return; managePoll(snapshot.data() as Poll); transaction.delete(pollRef);});
    },
    async saveVote(pollId,slotIds) {
      const actor=active(); const id=`${pollId}_${actor.id}`;
      const validate=(poll: Poll)=>{ if(poll.status!=='open' || (poll.deadline!==null && new Date(poll.deadline).getTime()<=Date.now())) throw new Error('투표가 마감됐어요.'); if(slotIds.some(slotId=>!poll.slots.some(slot=>slot.id===slotId))) throw new Error('후보 시간이 변경됐어요. 다시 선택해 주세요.'); };
      const vote={id,pollId,memberId:actor.id,slotIds:[...new Set(slotIds)],updatedAt:new Date().toISOString()};
      if(isDemo) { const poll=dataRef.current.polls.find(item=>item.id===pollId); if(!poll) throw new Error('투표를 찾을 수 없어요.'); validate(poll); applyDemo({...dataRef.current,votes:replace(dataRef.current.votes,vote)}); }
      else await runTransaction(database(),async transaction=>{ const pollSnapshot=await transaction.get(doc(database(),'polls',pollId)); if(!pollSnapshot.exists()) throw new Error('투표를 찾을 수 없어요.'); validate(pollSnapshot.data() as Poll); transaction.set(doc(database(),'votes',id),vote); });
    },
    async confirmPoll(pollId,slotId,location,endSlotId) {
      const actor=admin(),eventId=`poll-${uid()}`;
      const build=(poll: Poll, members: Member[]) => {
        if(poll.status==='confirmed') return null;
        const slot=poll.slots.find(item=>item.id===slotId);
        if(!slot) throw new Error('후보 시간이 변경됐어요. 다시 확인해 주세요.');
        if(!location.trim()) throw new Error('모임 장소를 입력해 주세요.');
        const endSlot=poll.slots.find(item=>item.id===(endSlotId ?? slotId));
        if(!endSlot || endSlot.date!==slot.date)throw new Error('같은 날짜의 연속된 시간을 선택해 주세요.');
        const candidates=poll.slots.filter(item=>item.date===slot.date).sort((a,b)=>a.start.localeCompare(b.start));
        const from=candidates.findIndex(item=>item.id===slot.id),to=candidates.findIndex(item=>item.id===endSlot.id);
        if(to<from || candidates.slice(from,to).some((item,index)=>item.end!==candidates[from+index+1].start))throw new Error('같은 날짜의 연속된 시간을 선택해 주세요.');
        const event: MoimEvent={id:eventId,title:poll.title,description:poll.description,date:slot.date,start:slot.start,end:endSlot.end,location:location.trim(),creatorId:actor.id,createdAt:new Date().toISOString(),pollId,invitedMemberIds:members.filter(member=>member.status==='active'&&!member.removedAt).map(member=>member.id)};
        return event;
      };
      const attendance=(event: MoimEvent,poll: Poll,votes: Vote[],members: Member[]): Rsvp[] => availablePollMemberIds(event,poll,votes,members)
        .map(memberId=>({id:`${event.id}_${memberId}`,eventId:event.id,memberId,status:'going',updatedAt:event.createdAt}));
      if(isDemo) {
        const current=dataRef.current,poll=current.polls.find(item=>item.id===pollId);
        if(!poll) throw new Error('투표를 찾을 수 없어요.');
        const event=build(poll,current.members);
        if(!event) {if(!poll.eventId)throw new Error('일정을 찾을 수 없어요.');return poll.eventId;}
        applyDemo({...current,events:replace(current.events,event),polls:replace(current.polls,{...poll,status:'confirmed',eventId:event.id,updatedAt:event.createdAt}),rsvps:[...current.rsvps,...attendance(event,poll,current.votes,current.members)]});
        return event.id;
      }
      // Read each member and vote again inside the transaction so a concurrent
      // availability change retries confirmation before creating any attendance.
      const memberRefs=(await getDocs(query(collection(database(),'members'),where('status','==','active')))).docs.map(snapshot=>snapshot.ref);
      const confirmedId=await runTransaction(database(),async transaction=>{
        const pollRef=doc(database(),'polls',pollId),snapshot=await transaction.get(pollRef);
        if(!snapshot.exists())throw new Error('투표를 찾을 수 없어요.');
        const current=snapshot.data() as Poll;
        if(current.status==='confirmed'){if(!current.eventId)throw new Error('일정을 찾을 수 없어요.');return current.eventId;}
        const memberSnapshots=await Promise.all(memberRefs.map(reference=>transaction.get(reference)));
        const members=memberSnapshots.filter(item=>item.exists()).map(item=>item.data() as Member).filter(member=>member.status==='active'&&!member.removedAt);
        const voteSnapshots=await Promise.all(members.map(member=>transaction.get(doc(database(),'votes',`${pollId}_${member.id}`))));
        const votes=voteSnapshots.filter(item=>item.exists()).map(item=>item.data() as Vote);
        const event=build(current,members)!;
        const rsvps=attendance(event,current,votes,members);
        if(rsvps.length>450)throw new Error('참석자가 많은 일정이에요. 관리자 데이터 도구에서 확정해 주세요.');
        transaction.set(doc(database(),'events',event.id),{...event,endAt:Timestamp.fromDate(eventEnd(event))});
        transaction.update(pollRef,{status:'confirmed',eventId:event.id,updatedAt:event.createdAt});
        for(const rsvp of rsvps)transaction.set(doc(database(),'rsvps',rsvp.id),rsvp);
        queueCalendarSync(transaction,event.id,actor.id);
        return event.id;
      });
      kickKakaoCalendarSync(confirmedId);
      return confirmedId;
    },
    async saveBallot(ballot,editing=false) {
      const actor=active();const old=dataRef.current.ballots.find(item=>item.id===ballot.id);
      const mustExist=editing || !!old;
      if(editing && !old)throw new Error('이미 삭제된 장소 투표예요. 일정에서 다시 확인해 주세요.');
      const allowed=(record:EventBallot)=>{if(record.kind==='mvp'){admin();return;}if(!isAdmin && !(actor.canCreatePoll && record.creatorId===actor.id))throw new Error('투표를 관리할 권한이 없어요.');};
      if(old){allowed(old);if(old.status==='confirmed')throw new Error('확정한 장소 투표는 변경할 수 없어요.');if(old.updatedAt!==ballot.updatedAt)throw new Error('다른 변경이 있어요. 투표를 다시 확인해 주세요.');}
      else if(ballot.kind==='mvp')admin();else if(!canCreatePoll)throw new Error('투표 생성 권한이 필요해요.');
      if(!['venue','mvp'].includes(ballot.kind) || !['open','closed'].includes(ballot.status) || !ballot.title.trim() || ballot.title.length>120 || ballot.options.length<1 || ballot.options.length>30 || new Set(ballot.options.map(option=>option.id)).size!==ballot.options.length || ballot.options.some(option=>!option.id || !option.label.trim() || option.label.length>100 || (option.detail?.length ?? 0)>300 || (option.menu?.length ?? 0)>2000))throw new Error('투표 제목과 후보를 확인해 주세요.');
      if(ballot.kind==='mvp' && (new Set(ballot.options.map(option=>option.memberId)).size!==ballot.options.length || ballot.options.some(option=>!option.memberId || !dataRef.current.members.some(member=>member.id===option.memberId && member.status==='active'))))throw new Error('MVP 후보는 승인된 멤버 중에서 선택해 주세요.');
      const {selectedOptionId:_selected,...fields}=ballot;const now=new Date().toISOString();const next=clean({...fields,title:ballot.title.trim(),optionIds:ballot.options.map(option=>option.id),creatorId:old?.creatorId ?? actor.id,createdAt:old?.createdAt ?? now,updatedAt:now});
      if(isDemo){if(!dataRef.current.events.some(event=>event.id===ballot.eventId))throw new Error('일정을 찾을 수 없어요.');applyDemo({...dataRef.current,ballots:replace(dataRef.current.ballots,next)});}
      else await runTransaction(database(),async transaction=>{const ballotRef=doc(database(),'ballots',ballot.id);const snapshot=await transaction.get(ballotRef);const event=await transaction.get(doc(database(),'events',ballot.eventId));if(!event.exists())throw new Error('일정을 찾을 수 없어요.');if(mustExist && !snapshot.exists())throw new Error('이미 삭제된 장소 투표예요. 일정에서 다시 확인해 주세요.');if(snapshot.exists()){const current=snapshot.data() as EventBallot;allowed(current);if(!mustExist || current.status==='confirmed' || current.updatedAt!==ballot.updatedAt)throw new Error('다른 변경이 있어요. 투표를 다시 확인해 주세요.');}transaction.set(ballotRef,next);});
    },
    async deleteBallot(id) {
      const actor=active();const validate=(ballot:EventBallot)=>{if(ballot.status==='confirmed')throw new Error('확정한 장소 투표는 삭제할 수 없어요.');if(ballot.kind==='mvp')admin();else if(!isAdmin && !(actor.canCreatePoll && ballot.creatorId===actor.id))throw new Error('투표를 삭제할 권한이 없어요.');};
      if(isDemo){const ballot=dataRef.current.ballots.find(item=>item.id===id);if(!ballot)throw new Error('투표를 찾을 수 없어요.');validate(ballot);applyDemo({...dataRef.current,ballots:dataRef.current.ballots.filter(item=>item.id!==id),ballotResponses:dataRef.current.ballotResponses.filter(item=>item.ballotId!==id)});}
      else {
        const ballotRef=doc(database(),'ballots',id);const closingRevision=new Date().toISOString();
        const exists=await runTransaction(database(),async transaction=>{const snapshot=await transaction.get(ballotRef);if(!snapshot.exists())return false;validate(snapshot.data() as EventBallot);transaction.update(ballotRef,{status:'closed',updatedAt:closingRevision});return true;});
        if(!exists)return;
        const responses=await getDocs(query(collection(database(),'ballotResponses'),where('ballotId','==',id)));
        if(responses.size>450)throw new Error('응답이 많은 투표예요. 관리자 데이터 도구에서 삭제해 주세요.');
        await runTransaction(database(),async transaction=>{const snapshot=await transaction.get(ballotRef);if(!snapshot.exists())return;const current=snapshot.data() as EventBallot;validate(current);if(current.status!=='closed' || current.updatedAt!==closingRevision)throw new Error('삭제 중 투표가 변경됐어요. 다시 확인해 주세요.');for(const response of responses.docs)transaction.delete(response.ref);transaction.delete(ballotRef);});
      }
    },
    async saveBallotResponse(ballotId,optionId) {
      const actor=active();const id=`${ballotId}_${actor.id}`;const validate=(ballot:EventBallot)=>{if(ballot.status!=='open')throw new Error('투표가 마감됐어요.');if(!ballot.options.some(option=>option.id===optionId))throw new Error('후보가 변경됐어요. 다시 선택해 주세요.');};
      if(isDemo){const ballot=dataRef.current.ballots.find(item=>item.id===ballotId);if(!ballot)throw new Error('투표를 찾을 수 없어요.');validate(ballot);applyDemo({...dataRef.current,ballotResponses:replace(dataRef.current.ballotResponses,{id,ballotId,eventId:ballot.eventId,memberId:actor.id,optionId,updatedAt:new Date().toISOString()})});}
      else await runTransaction(database(),async transaction=>{const snapshot=await transaction.get(doc(database(),'ballots',ballotId));if(!snapshot.exists())throw new Error('투표를 찾을 수 없어요.');const ballot=snapshot.data() as EventBallot;validate(ballot);transaction.set(doc(database(),'ballotResponses',id),{id,ballotId,eventId:ballot.eventId,memberId:actor.id,optionId,updatedAt:new Date().toISOString()});});
    },
    async confirmVenue(ballotId,optionId) {
      const actor=admin();const prepare=(ballot:EventBallot)=>{if(ballot.kind!=='venue')throw new Error('장소 투표에서 선택해 주세요.');if(ballot.status==='confirmed')return null;const option=ballot.options.find(item=>item.id===optionId);if(!option)throw new Error('후보가 변경됐어요. 다시 확인해 주세요.');const location=`${option.label}${option.detail ? ` · ${option.detail}`:''}`.trim();if(location.length>500)throw new Error('장소 이름과 주소는 합쳐서 500자 이내로 정해 주세요.');return location;};
      if(isDemo){const ballot=dataRef.current.ballots.find(item=>item.id===ballotId);if(!ballot)throw new Error('투표를 찾을 수 없어요.');const location=prepare(ballot);if(location===null)return;const event=dataRef.current.events.find(item=>item.id===ballot.eventId);if(!event)throw new Error('일정을 찾을 수 없어요.');applyDemo({...dataRef.current,ballots:replace(dataRef.current.ballots,{...ballot,status:'confirmed',selectedOptionId:optionId,updatedAt:new Date().toISOString()}),events:replace(dataRef.current.events,{...event,location})});}
      else {const changedId=await runTransaction(database(),async transaction=>{const ballotRef=doc(database(),'ballots',ballotId);const snapshot=await transaction.get(ballotRef);if(!snapshot.exists())throw new Error('투표를 찾을 수 없어요.');const ballot=snapshot.data() as EventBallot;const location=prepare(ballot);if(location===null)return;const eventRef=doc(database(),'events',ballot.eventId);const event=await transaction.get(eventRef);if(!event.exists())throw new Error('일정을 찾을 수 없어요.');transaction.update(ballotRef,{status:'confirmed',selectedOptionId:optionId,updatedAt:new Date().toISOString()});transaction.update(eventRef,{location});queueCalendarSync(transaction,ballot.eventId,actor.id);return ballot.eventId;});if(changedId)kickKakaoCalendarSync(changedId);}
    },
    async saveEvent(event,editing=false) {
      const actor=admin(); const old=dataRef.current.events.find(item=>item.id===event.id);
      const mustExist=editing || !!old;
      if(editing && !old)throw new Error('이미 삭제된 일정이에요. 캘린더에서 다시 확인해 주세요.');
      if(!event.title.trim() || event.title.length>120 || event.description.length>10000 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.start) || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(event.end) || !event.location.trim() || event.location.length>500 || !/^\d{4}-\d{2}-\d{2}$/.test(event.date) || event.start>=event.end) throw new Error('일정 제목, 날짜, 시간과 장소를 확인해 주세요.');
      if(event.invitedMemberIds && (event.invitedMemberIds.length>500 || new Set(event.invitedMemberIds).size!==event.invitedMemberIds.length || event.invitedMemberIds.some(id=>!dataRef.current.members.some(member=>member.id===id&&member.status==='active'&&!member.removedAt))))throw new Error('초대할 멤버를 다시 확인해 주세요.');
      if(event.calendarLink && !old?.calendarLink) throw new Error('Google 캘린더 초대에서 일정을 연결해 주세요.');
      const {calendarLink:_incomingCalendarLink,mvpStartedAt:_incomingMvpStart,mvpClosedAt:_incomingMvpClose,...eventFields}=event;
      const build=(current?: MoimEvent): MoimEvent => ({
        ...clean({...eventFields,title:event.title.trim(),location:event.location.trim(),creatorId:current?.creatorId ?? actor.id,createdAt:current?.createdAt ?? new Date().toISOString(),...(current?.pollId ? {pollId:current.pollId}:{}),...(current?.calendarLink ? {calendarLink:current.calendarLink}:{})}),
        ...(current?.mvpStartedAt != null ? {mvpStartedAt:current.mvpStartedAt}:{}),
        ...(current?.mvpClosedAt != null ? {mvpClosedAt:current.mvpClosedAt}:{}),
      });
      if(isDemo) applyDemo({...dataRef.current,events:replace(dataRef.current.events,build(old))});
      else {await runTransaction(database(),async transaction=>{const eventRef=doc(database(),'events',event.id);const snapshot=await transaction.get(eventRef);if(mustExist && !snapshot.exists())throw new Error('이미 삭제된 일정이에요. 캘린더에서 다시 확인해 주세요.');if(!mustExist && snapshot.exists())throw new Error('다른 변경이 있어요. 새로 확인한 뒤 수정해 주세요.');const next=build(snapshot.exists() ? snapshot.data() as MoimEvent : undefined);transaction.set(eventRef,{...next,endAt:Timestamp.fromDate(eventEnd(next))});queueCalendarSync(transaction,event.id,actor.id);});kickKakaoCalendarSync(event.id);}
    },
    async updateEventLocation(eventId, value) {
      const actor = admin();
      const location = value.trim();
      if (!location || location.length > 500) throw new Error('일정 장소를 확인해 주세요.');
      if (isDemo) {
        const event = dataRef.current.events.find(item => item.id === eventId);
        if (!event) throw new Error('일정을 찾을 수 없어요.');
        applyDemo({ ...dataRef.current, events: replace(dataRef.current.events, { ...event, location }) });
      } else {
        const batch = writeBatch(database());
        batch.update(doc(database(), 'events', eventId), { location });
        queueCalendarSync(batch, eventId, actor.id);
        await batch.commit();
        kickKakaoCalendarSync(eventId);
      }
    },
    async saveAttendance(eventId, attendees, revision) {
      admin();
      if (!isDemo) return saveCloudAttendance(eventId, attendees, revision);
      const current=dataRef.current;
      const event=current.events.find(item=>item.id===eventId);
      if (!event) throw new Error('일정을 찾을 수 없어요.');
      const previous=current.attendance.find(item=>item.entry.id===eventId) ?? null;
      const session=makeAttendanceSession(event,previous,attendees,current.members,revision);
      applyDemo({...current,attendance:[...current.attendance.filter(item=>item.entry.id!==eventId),session]});
    },
    async addEventAttendee(eventId, memberId) {
      const actor = admin();
      if (!dataRef.current.members.some(member => member.id === memberId && member.status === 'active' && !member.removedAt))
        throw new Error('추가할 멤버를 확인해 주세요.');
      const id = `${eventId}_${memberId}`;
      const next: Rsvp = { id, eventId, memberId, status: 'going', updatedAt: new Date().toISOString() };
      const canAdd = (current: Rsvp['status'] | undefined) => {
        if (current === 'notGoing') throw new Error('이 멤버는 이미 불참으로 응답했어요.');
        return current !== 'going';
      };
      if (isDemo) {
        if (!dataRef.current.events.some(event => event.id === eventId)) throw new Error('일정을 찾을 수 없어요.');
        if (canAdd(dataRef.current.rsvps.find(rsvp => rsvp.id === id)?.status))
          applyDemo({ ...dataRef.current, rsvps: replace(dataRef.current.rsvps, next) });
      } else {
        const changed = await runTransaction(database(), async transaction => {
          const event = await transaction.get(doc(database(), 'events', eventId));
          if (!event.exists()) throw new Error('일정을 찾을 수 없어요.');
          const reference = doc(database(), 'rsvps', id);
          const current = await transaction.get(reference);
          if (!canAdd(current.data()?.status)) return false;
          transaction.set(reference, next);
          queueCalendarSync(transaction, eventId, actor.id);
          return true;
        });
        if (changed) kickKakaoCalendarSync(eventId);
      }
    },
    async saveCalendarLink(eventId,link) {
      const actor=admin();
      if(link.ownerId!==actor.id || !link.googleEventId || link.googleEventId.length>1024 || !/^https:\/\/(calendar\.google\.com\/|www\.google\.com\/calendar\/)/.test(link.htmlLink) || link.htmlLink.length>4000 || !Number.isFinite(new Date(link.syncedAt).getTime()) || typeof link.signature!=='string' || link.signature.length>20000 || link.attendeeIds.length>500 || link.attendeeIds.some(id=>typeof id!=='string' || !id || id.length>128) || new Set(link.attendeeIds).size!==link.attendeeIds.length) throw new Error('Google 캘린더 연결 정보를 확인해 주세요.');
      const next: CalendarLink=clean(link);
      const validate=(event: MoimEvent) => {if(event.calendarLink && event.calendarLink.ownerId!==actor.id)throw new Error('처음 캘린더에 연결한 관리자가 업데이트할 수 있어요.');};
      if(isDemo){const event=dataRef.current.events.find(item=>item.id===eventId);if(!event)throw new Error('일정을 찾을 수 없어요.');validate(event);applyDemo({...dataRef.current,events:replace(dataRef.current.events,{...event,calendarLink:next})});}
      else await runTransaction(database(),async transaction=>{const eventRef=doc(database(),'events',eventId);const snapshot=await transaction.get(eventRef);if(!snapshot.exists())throw new Error('일정을 찾을 수 없어요.');validate(snapshot.data() as MoimEvent);transaction.update(eventRef,{calendarLink:next});});
    },
    async deleteEvent(id) {
      const actor=admin();
      if(isDemo) {
        const event=dataRef.current.events.find(item=>item.id===id);
        const polls=dataRef.current.polls.map(poll=>{ if(poll.id!==event?.pollId || poll.eventId!==id) return poll; const {eventId: _removed,...remaining}=poll; return {...remaining,status:'closed' as const,updatedAt:new Date().toISOString()}; });
        applyDemo({...dataRef.current,polls,events:dataRef.current.events.filter(item=>item.id!==id),rsvps:dataRef.current.rsvps.filter(item=>item.eventId!==id)});
      } else {await runTransaction(database(),async transaction=>{
        const eventRef=doc(database(),'events',id); const snapshot=await transaction.get(eventRef); if(!snapshot.exists())return;
        const event=snapshot.data() as MoimEvent;
        const pollSnapshot=event.pollId ? await transaction.get(doc(database(),'polls',event.pollId)) : null;
        transaction.delete(eventRef);queueCalendarSync(transaction,id,actor.id);
        if(pollSnapshot?.exists() && pollSnapshot.data().eventId===id && pollSnapshot.data().status==='confirmed') transaction.update(pollSnapshot.ref,{status:'closed',eventId:deleteField(),updatedAt:new Date().toISOString()});
      });kickKakaoCalendarSync(id);}
    },
    async setMvpVoting(eventId, action) {
      admin();
      const field = action === 'start' ? 'mvpStartedAt' : 'mvpClosedAt';
      const validate = (event: MoimEvent | undefined, now: number) => {
        if (!event) throw new Error('일정을 찾을 수 없어요.');
        const voting = mvpWindow(event, now);
        if (action === 'start' ? !voting.canStart : !voting.isOpen)
          throw new Error('투표 상태가 바뀌었어요. 다시 확인해 주세요.');
      };
      if (isDemo) {
        const current = dataRef.current;
        const event = current.events.find(item => item.id === eventId);
        const now = Date.now();
        validate(event, now);
        applyDemo({...current,events:replace(current.events,{...event!,[field]:now})});
        return;
      }
      await runTransaction(database(), async transaction => {
        const event = await transaction.get(doc(database(), 'events', eventId));
        validate(event.data() as MoimEvent | undefined, Date.now());
        transaction.update(event.ref, {[field]:serverTimestamp()});
      });
    },
    async changeMvpCandidate(eventId, change) {
      admin();
      const name = 'guestName' in change ? change.guestName.trim().replace(/\s+/g, ' ') : '';
      if ('guestName' in change && (!name || name.length > 40)) throw new Error('후보 이름을 1~40자로 입력해 주세요.');
      const candidateId = 'memberId' in change ? change.memberId : 'removeGuestId' in change ? change.removeGuestId : mvpGuestCandidateId(name);
      const id = `${eventId}_${candidateId}`;
      const update = (event: MoimEvent | undefined, previous: MvpCandidateOverride | undefined, member?: Member) => {
        if (!event) throw new Error('일정을 찾을 수 없어요.');
        if (mvpWindow(event).isClosed) throw new Error('마감된 투표의 후보는 변경할 수 없어요.');
        if ('removeGuestId' in change) {
          if (previous?.kind !== 'guest') throw new Error('후보를 찾을 수 없어요.');
          return null;
        }
        if ('memberId' in change) {
          if (member?.status !== 'active') throw new Error('멤버를 확인해 주세요.');
          return { id, eventId, candidateId, kind: 'member', included: change.included } as const;
        }
        if (previous) throw new Error('같은 이름의 후보가 이미 있어요.');
        return { id, eventId, candidateId, kind: 'guest', name } as const;
      };
      if (isDemo) {
        const current = dataRef.current;
        const next = update(current.events.find(event => event.id === eventId), current.mvpCandidates.find(item => item.id === id), current.members.find(member => member.id === candidateId));
        applyDemo({ ...current, mvpCandidates: next ? replace(current.mvpCandidates, next) : current.mvpCandidates.filter(item => item.id !== id) });
        return;
      }
      const db = database();
      await runTransaction(db, async transaction => {
        const reference = doc(db, 'mvpCandidates', id);
        const [event, previous, member] = await Promise.all([
          transaction.get(doc(db, 'events', eventId)),
          transaction.get(reference),
          'memberId' in change ? transaction.get(doc(db, 'members', candidateId)) : undefined,
        ]);
        const next = update(event.data() as MoimEvent | undefined, previous.data() as MvpCandidateOverride | undefined, member?.data() as Member | undefined);
        if (next) transaction.set(reference, next);
        else transaction.delete(reference);
      });
    },
    async saveMvpVote(eventId, candidateId) {
      const actor = active();
      const id = `${eventId}_${actor.id}`;
      const candidateRsvpId = `${eventId}_${candidateId}`;
      const validate = (event: MoimEvent | undefined, voterGoing: boolean, candidateAllowed: boolean) => {
        if (!event) throw new Error('일정을 찾을 수 없어요.');
        if (!mvpWindow(event).isOpen) throw new Error('현재 MVP 투표에 참여할 수 없어요.');
        if (!voterGoing) throw new Error('이 모임에 참여한 멤버만 투표할 수 있어요.');
        if (!candidateAllowed) throw new Error('후보가 변경됐어요. 다시 선택해 주세요.');
      };
      const next = { id, eventId, memberId: actor.id, candidateId, updatedAt: new Date().toISOString() };
      if (isDemo) {
        const current = dataRef.current;
        const override = current.mvpCandidates.find(item => item.id === candidateRsvpId);
        const candidateActive = current.members.some(member => member.id === candidateId && member.status === 'active');
        const isGoing = (rsvpId: string) => current.rsvps.some(item => item.id === rsvpId && item.status === 'going');
        validate(current.events.find(item => item.id === eventId), isGoing(id), isMvpCandidate(override, candidateActive, isGoing(candidateRsvpId)));
        applyDemo({ ...current, mvpVotes: replace(current.mvpVotes, next) });
        return;
      }
      const db = database();
      await runTransaction(db, async transaction => {
        const [event, voter, choice] = await Promise.all([
          transaction.get(doc(db, 'events', eventId)),
          transaction.get(doc(db, 'rsvps', id)),
          transaction.get(doc(db, 'mvpCandidates', candidateRsvpId)),
        ]);
        const override = choice.data() as MvpCandidateOverride | undefined;
        let candidateAllowed = override?.kind === 'guest';
        if (!candidateAllowed) {
          const [member, rsvp] = await Promise.all([
            transaction.get(doc(db, 'members', candidateId)),
            transaction.get(doc(db, 'rsvps', candidateRsvpId)),
          ]);
          candidateAllowed = isMvpCandidate(override, member.data()?.status === 'active', rsvp.data()?.status === 'going');
        }
        validate(event.data() as MoimEvent | undefined, voter.data()?.status === 'going', candidateAllowed);
        transaction.set(doc(db, 'mvpVotes', id), next);
      });
    },
    async saveRsvp(eventId,status) {
      const actor=active(); if(!['going','notGoing'].includes(status)) throw new Error('참석 여부를 확인해 주세요.');
      const rsvp={id:`${eventId}_${actor.id}`,eventId,memberId:actor.id,status,updatedAt:new Date().toISOString()} as Rsvp;
      if(isDemo) {if(!dataRef.current.events.some(item=>item.id===eventId))throw new Error('일정을 찾을 수 없어요.');applyDemo({...dataRef.current,rsvps:replace(dataRef.current.rsvps,rsvp)});} else {const batch=writeBatch(database());batch.set(doc(database(),'rsvps',rsvp.id),rsvp);queueCalendarSync(batch,eventId,actor.id);await batch.commit();kickKakaoCalendarSync(eventId);}
    },
    async uploadImages(files) {
      const actor=active(); if(files.length>MAX_POST_PHOTOS) throw new Error('사진은 최대 6장까지 올릴 수 있어요.');
      const generation=imageGeneration.current;
      const urls:string[]=[];
      // Decode one phone photo at a time to keep mobile memory use bounded.
      for(const file of files){const id=uid();let path:string;
        const prepared=await preparePostPhoto(file);if(prepared.imageURL.length>700000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(prepared.imageURL))throw new Error('사진을 저장할 수 있는 크기로 줄여 주세요.');
        if(generation!==imageGeneration.current)throw new Error('로그인 상태가 변경됐어요. 다시 시도해 주세요.');
        const blob=await (await fetch(prepared.imageURL)).blob();
        if(isDemo){await saveDemoImage(id,blob);path=`demo-image:${id}`;}
        else{await setDoc(doc(database(),'photos',id),{id,imageURL:prepared.imageURL,uploadedBy:actor.id,createdAt:new Date().toISOString()});path=`photo:${id}`;}
        if(generation!==imageGeneration.current)throw new Error('로그인 상태가 변경됐어요. 다시 시도해 주세요.');const url=URL.createObjectURL(blob);imageCache.current.set(path,url);reverseImages.current.set(url,path);setImageUrls(previous=>({...previous,[path]:url}));urls.push(url);
      }
      return urls;
    },
    resetDemo() { if(!isDemo) return; const next=createDemoData();applyDemo(next);void clearDemoAttachments().catch(()=>{});setDemoSignedIn(true);setError(null); },
  }),[data,user,loading,isAdmin,canParticipate,canCreatePoll,error,imageUrls,self,settingsReady,routeDataReady,now,visibleVotes,visibleRsvps,visiblePosts,visibleMembers,visibleProfiles]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
export { useApp } from './app-context';
