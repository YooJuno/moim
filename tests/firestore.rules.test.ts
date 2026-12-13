import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { arrayRemove, arrayUnion, Bytes, collection, deleteDoc, deleteField, doc, getDoc, getDocs, increment, query, setDoc, serverTimestamp, Timestamp, updateDoc, where, writeBatch } from 'firebase/firestore';

const enabled=Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let environment: RulesTestEnvironment;
const now=new Date().toISOString();
const member=(id: string,role='member',status='active',canCreatePoll=false)=>({id,name:id,email:`${id}@example.com`,role,status,canCreatePoll,joinedAt:now});
const post=(id: string,authorId='member',category='chat')=>({id,category,title:'제목',body:'내용',authorId,createdAt:now,updatedAt:now,images:[],pinned:false,likedBy:[]});
const poll=(id: string,deadline=Date.now()+86400000)=>({id,title:'투표',description:'가능한 시간',slots:[{id:'s1',date:'2026-11-01',start:'14:00',end:'16:00'}],slotIds:['s1'],deadline:new Date(deadline).toISOString(),deadlineAt:Timestamp.fromMillis(deadline),status:'open',creatorId:'creator',createdAt:now,updatedAt:now});
const calendarLink=(ownerId='leader')=>({ownerId,googleEventId:'google-event-1',htmlLink:'https://calendar.google.com/calendar/event?eid=local-test',syncedAt:now,attendeeIds:['member'],signature:'version-1'});
const event=(id: string)=>({id,title:'모임',description:'일정',date:'2026-11-01',start:'14:00',end:'16:00',location:'서울',creatorId:'leader',createdAt:now,endAt:Timestamp.fromDate(new Date('2026-11-01T16:00:00+09:00'))});
const client=(id: string)=>environment.authenticatedContext(id,{email:`${id}@example.com`}).firestore();
const ballot=(id:string,kind='venue')=>({id,eventId:'e1',kind,title:kind==='venue'?'장소 투표':'MVP 투표',options:[{id:'o1',label:'식당 A',detail:'서울 마포구',menu:'파스타'},{id:'o2',label:'식당 B'}],optionIds:['o1','o2'],status:'open',creatorId:kind==='venue'?'creator':'leader',createdAt:now,updatedAt:now});
const ledger=(id: string,creatorId='treasurer')=>({id,type:'income',category:'회비',amount:10000,date:'2026-10-24',description:'회비 납부',creatorId,createdAt:now,updatedAt:now});
const fileRecord=(id:string,postId='p1',ownerId='member',uploadedBy=ownerId,size=3)=>({id,postId,ownerId,uploadedBy,size,name:'기록.bin',mimeType:'application/octet-stream',createdAt:now,chunkCount:Math.ceil(size/786432),sha256:'a'.repeat(64)});
const fileReference=(file:ReturnType<typeof fileRecord>)=>({id:file.id,name:file.name,size:file.size,mimeType:file.mimeType});
function stageFile(db:ReturnType<typeof client>,file:ReturnType<typeof fileRecord>,missingIndex=-1){const batch=writeBatch(db);for(let index=0;index<file.chunkCount;index++){if(index===missingIndex)continue;const length=Math.min(786432,file.size-index*786432);batch.set(doc(db,'postFiles',file.id,'chunks',String(index)),{index,bytes:Bytes.fromUint8Array(new Uint8Array(length))});}batch.set(doc(db,'postFiles',file.id),file);return batch.commit();}
function removeFile(db:ReturnType<typeof client>,id:string){const batch=writeBatch(db);for(let index=0;index<7;index++)batch.delete(doc(db,'postFiles',id,'chunks',String(index)));batch.delete(doc(db,'postFiles',id));return batch.commit();}

describe.skipIf(!enabled)('Firebase access boundaries',()=>{
  beforeAll(async()=>{
    environment=await initializeTestEnvironment({projectId:'demo-moim',firestore:{rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}});
  },30000);
  beforeEach(async()=>{
    await environment.clearFirestore();
    await environment.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();const batch=writeBatch(db);
      for(const record of [member('leader','leader'),member('leader2','leader'),member('treasurer','treasurer'),member('member'),member('creator','member','active',true),member('pending','member','pending'),member('rejected','member','rejected')]) batch.set(doc(db,'members',record.id),record);
      for(const id of ['leader','treasurer','member','pending']) batch.set(doc(db,'profiles',id),{id,phone:'010-0000-0000',area:'서울'});
      batch.set(doc(db,'settings','club'),{name:'테스트 모임',description:''});
      batch.set(doc(db,'settings','bylaws'),{content:'회칙',updatedAt:now,editorId:'leader'});
      batch.set(doc(db,'posts','p1'),post('p1'));
      batch.set(doc(db,'posts','notice'),post('notice','leader','notice'));
      batch.set(doc(db,'polls','open'),poll('open'));
      batch.set(doc(db,'polls','no-deadline'),{...poll('no-deadline'),deadline:null,deadlineAt:null,slotMinutes:30,timeWindows:[{id:'w1',date:'2026-11-01',start:'14:00',end:'16:00'}]});
      batch.set(doc(db,'polls','expired'),poll('expired',Date.now()-86400000));
      batch.set(doc(db,'polls','confirmed'),{...poll('confirmed'),status:'confirmed',eventId:'poll-confirmed'});
      batch.set(doc(db,'events','e1'),event('e1'));
      batch.set(doc(db,'events','poll-confirmed'),{...event('poll-confirmed'),pollId:'confirmed'});
      batch.set(doc(db,'ledger','l1'),ledger('l1'));
      batch.set(doc(db,'places','saved'),{id:'saved',name:'테스트 장소',address:'테스트 지역',createdAt:now,updatedAt:now});
      batch.set(doc(db,'ballots','venue'),ballot('venue'));
      for(const [id,offset] of [['mvp-before',300000],['mvp-open',-300000],['mvp-expired',-3605000]] as const){
        batch.set(doc(db,'events',id),{...event(id),endAt:Timestamp.fromMillis(Date.now()+offset)});
        for(const memberId of ['member','creator'])batch.set(doc(db,'rsvps',`${id}_${memberId}`),{id:`${id}_${memberId}`,eventId:id,memberId,status:'going',updatedAt:now});
      }
      await batch.commit();
    });
  });
  afterAll(async()=>{await environment?.cleanup();});

  it('counts each fresh login once using its connected provider and protects the member totals', async () => {
    const authTime = Math.floor(Date.now() / 1000) - 5;
    await environment.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'authAccounts', 'member'), { kakao: 'linked-subject' });
    });
    const session = (provider: string, time = authTime) => environment.authenticatedContext('member', {
      auth_time: time, firebase: { sign_in_provider: provider, identities: {} },
    }).firestore();
    const google = session('google.com');
    const social = session('custom', authTime + 1);
    const save = (db: ReturnType<typeof client>, provider: string, time = authTime, uid = 'member', count = 1) =>
      setDoc(doc(db, 'loginActivity', uid), {
        lastProvider: provider, lastAuthTime: time, [provider]: { count: increment(count), lastAuthTime: time },
      }, { merge: true });
    await assertFails(save(google, 'google', authTime, 'creator'));
    await assertFails(save(google, 'google', authTime, 'member', 2));
    await assertFails(save(google, 'kakao'));
    await assertFails(save(google, 'google', authTime - 1));
    await assertSucceeds(save(google, 'google'));
    await assertFails(save(google, 'google'));
    await assertFails(save(social, 'naver', authTime + 1));
    await assertSucceeds(save(social, 'kakao', authTime + 1));
    await assertSucceeds(save(session('custom', authTime + 2), 'kakao', authTime + 2));
    await assertFails(save(social, 'kakao', authTime + 1));
    await environment.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), 'authAccounts', 'member'), { naver: 'another-linked-subject' });
    });
    await assertFails(save(session('custom', authTime + 2), 'naver', authTime + 2));
    await assertSucceeds(save(session('custom', authTime + 3), 'naver', authTime + 3));
    await assertFails(save(session('google.com', authTime - 3600), 'google', authTime - 3600, 'member'));
    await assertFails(getDoc(doc(google, 'loginActivity', 'member')));
    await assertFails(getDoc(doc(google, 'authAccounts', 'member')));
    await assertFails(getDoc(doc(client('treasurer'), 'loginActivity', 'member')));
    await assertFails(deleteDoc(doc(client('leader'), 'loginActivity', 'member')));
    expect((await assertSucceeds(getDoc(doc(client('leader'), 'loginActivity', 'member')))).data()).toEqual({
      lastProvider: 'naver',
      lastAuthTime: authTime + 3,
      google: { count: 1, lastAuthTime: authTime },
      kakao: { count: 2, lastAuthTime: authTime + 2 },
      naver: { count: 1, lastAuthTime: authTime + 3 },
    });
  });

  it('stores checklists privately and exposes each member only their own attendance entry', async () => {
    const leader = client('leader'), voter = client('member');
    const entry = { id: 'e1', title: '모임', date: '2026-11-01', start: '14:00', end: '16:00' };
    const session = { entry, attendees: { member: '멤버', creator: '등록자' }, revision: 1 };
    const group = 'attendanceSessions/e1';
    const own = 'memberAttendance/member/entries/e1';
    const other = 'memberAttendance/creator/entries/e1';
    await assertFails(setDoc(doc(voter, group), session));
    await assertFails(setDoc(doc(leader, own), entry));
    const batch = writeBatch(leader);
    batch.set(doc(leader, group), session);
    batch.set(doc(leader, own), entry);
    batch.set(doc(leader, other), entry);
    await assertSucceeds(batch.commit());
    await assertFails(getDoc(doc(voter, group)));
    await assertSucceeds(getDocs(collection(voter, 'memberAttendance', 'member', 'entries')));
    await assertFails(getDoc(doc(voter, other)));
    await assertFails(deleteDoc(doc(voter, own)));
    const correction = writeBatch(leader);
    correction.set(doc(leader, group), { ...session, attendees: { creator: '등록자' }, revision: 2 });
    correction.delete(doc(leader, own));
    await assertSucceeds(correction.commit());
    expect((await getDoc(doc(voter, own))).exists()).toBe(false);
  });

  it('allows a separate board survey and keeps drafts and aggregate results private', async () => {
    const leader = client('leader'), voter = client('member');
    const id = 'survey-11a11111-1111-4111-8111-111111111111';
    const path = `yearEndSurveys/${id}`;
    const draft = { title: '새 설문', createdAt: now, status: 'draft', revision: 1, candidates: {},
      questions: [{ title: '제목', prompt: '어떤 멤버를 고르시겠어요?' }] };
    await assertFails(setDoc(doc(voter, path), draft));
    await assertSucceeds(setDoc(doc(leader, path), draft));
    await assertFails(getDoc(doc(voter, path)));
    const publicList = query(collection(voter, 'yearEndSurveys'), where('status', 'in', ['open', 'closed']));
    expect((await assertSucceeds(getDocs(publicList))).empty).toBe(true);
    const publish = writeBatch(leader);
    publish.set(doc(leader, path), { ...draft, status: 'open', revision: 2, candidates: { member: '멤버' }, nomineeIds: ['member'] });
    publish.set(doc(leader, 'surveyState', 'active'), { ids: arrayUnion(id) }, { merge: true });
    for (const part of ['first', 'second', 'third']) {
      publish.set(doc(leader, path, 'results', part), { revision: 2, total: 0, counts: {} });
    }
    await assertSucceeds(publish.commit());
    expect((await assertSucceeds(getDocs(publicList))).docs[0]?.id).toBe(id);
    await assertFails(getDoc(doc(voter, path, 'results', 'first')));
    await assertFails(deleteDoc(doc(leader, path)));
  });

  it('keeps survey participation separate from totals and accepts exactly one complete ballot per active member', async () => {
    const path = 'yearEndSurveys/year-end-2026-official';
    const leader = client('leader'), voter = client('member'), newcomer = client('creator');
    const candidates = { leader: '회장', member: '멤버', creator: '신규', pending: '대기' };
    // Exercise the largest allowed ballot and an edit with a stale concurrent ballot.
    const questions = Array.from({length: 12}, (_, index) => ({ title: `질문 ${index + 1}`, prompt: '누구인가요?' }));
    const survey = { status: 'open', revision: 1, candidates, nomineeIds: Object.keys(candidates), questions };
    const nonAdmins = ['member', 'creator', 'treasurer', 'pending'].map(client);
    const draft = { ...survey, status: 'draft', candidates: {}, nomineeIds: [] };
    for (const db of nonAdmins) await assertFails(setDoc(doc(db, path), draft));
    const publish = writeBatch(leader);
    publish.set(doc(leader, path), survey);
    const parts = ['first', 'second', 'third'];
    for (const part of parts) publish.set(doc(leader, path, 'results', part), { revision: 1, total: 0, counts: {} });
    await assertSucceeds(publish.commit());
    await assertFails(setDoc(doc(leader, 'yearEndSurveys/year-end-2026'), draft));
    const edited = [{ ...questions[0], title: '수정한 질문' }, ...questions.slice(1)];
    for (const db of nonAdmins) await assertFails(updateDoc(doc(db, path), { revision: 2, questions: edited }));
    await assertSucceeds(updateDoc(doc(client('leader2'), path), { revision: 2, questions: edited }));
    const editTokens = questions.map(() => randomUUID());
    const saveId = randomUUID();
    const changes = (id: string, total = 12, tokens?: string[]) => Object.fromEntries(Array.from({length: total}, (_, index) =>
      [`q${index + 1}`, { [id]: { id, tokens: arrayUnion(tokens?.[index] ?? randomUUID()) } }]));
    function submit(db: ReturnType<typeof client>, uid: string, counts: object, revision = 2, omitLast = false, id?: string) {
      const batch = writeBatch(db);
      batch.set(doc(db, path, 'participation', uid), id ? { submitted: true, saveId: id } : { submitted: true });
      for (const [partIndex, part] of parts.entries()) {
        if (omitLast && part === 'third') continue;
        const offset = partIndex * 4;
        const shard = Object.fromEntries(Object.entries(counts).filter(([id]) => {
          const index = Number(id.slice(1));
          return index > offset && index <= offset + 4;
        }));
        batch.set(doc(db, path, 'results', part), { revision, total: increment(1), counts: shard }, { merge: true });
      }
      return batch.commit();
    }
    function revise(db: ReturnType<typeof client>, uid: string, tokens: string[], from: string, to: string, withProof = true) {
      const batch = writeBatch(db);
      batch.set(doc(db, path, 'participation', uid), { submitted: true, saveId: randomUUID() });
      for (const [group, part] of parts.entries()) {
        const offset = group * 4;
        const moves = tokens.slice(offset, offset + 4).map((token, index) => [`q${offset + index + 1}`, { from, to, token }] as const);
        if (withProof) batch.set(doc(db, path, 'editProofs', part), { at: serverTimestamp(), moves: Object.fromEntries(moves) });
        batch.set(doc(db, path, 'results', part), { counts: Object.fromEntries(moves.map(([question, { token }]) => [question, {
          [from]: { id: from, tokens: arrayRemove(token) },
          [to]: { id: to, tokens: arrayUnion(token) },
        }])) }, { merge: true });
      }
      return batch.commit();
    }
    await assertFails(getDoc(doc(leader, path, 'results/first')));
    await assertFails(getDoc(doc(voter, path, 'results/first')));
    await assertFails(getDocs(collection(voter, path, 'participation')));
    await assertFails(setDoc(doc(voter, path, 'participation/member'), { submitted: true }));
    await assertFails(submit(voter, 'member', changes('creator'), 1));
    await assertFails(submit(voter, 'member', changes('not-a-candidate')));
    await assertFails(updateDoc(doc(voter, path), { nomineeIds: ['leader', 'member', 'creator'] }));
    await assertFails(updateDoc(doc(leader, path), { nomineeIds: ['leader', 'not-a-candidate'] }));
    await assertSucceeds(updateDoc(doc(leader, path), { nomineeIds: ['leader', 'member', 'creator'] }));
    await assertFails(submit(voter, 'member', changes('pending')));
    await assertFails(submit(voter, 'member', changes('creator', 11)));
    await assertFails(submit(voter, 'member', changes('creator'), 2, true));
    await assertFails(submit(client('pending'), 'pending', changes('creator')));
    const tampered = { ...changes('creator'), q1: { creator: {id: 'creator', tokens: arrayUnion(randomUUID(), randomUUID())} } };
    await assertFails(submit(voter, 'member', tampered));
    const double = { ...changes('creator'), q1: { creator: {id: 'creator', tokens: arrayUnion(randomUUID())}, leader: {id:'leader', tokens:arrayUnion(randomUUID())} } };
    await assertFails(submit(voter, 'member', double));
    await assertSucceeds(submit(voter, 'member', changes('creator', 12, editTokens), 2, false, saveId));
    await assertFails(submit(voter, 'member', changes('creator')));
    await assertFails(getDoc(doc(newcomer, path, 'participation/member')));
    await assertFails(updateDoc(doc(leader, path), { revision: 3, questions: questions.slice(0, 11) }));
    const revisedText = [{ ...edited[0], prompt: '응답 중 문구 수정' }, ...edited.slice(1)];
    await assertFails(updateDoc(doc(voter, path), { questions: revisedText }));
    await assertFails(updateDoc(doc(leader, path), { questions: revisedText.slice(0, 11) }));
    await assertFails(updateDoc(doc(leader, path), { questions: revisedText }));
    expect((await getDoc(doc(leader, path))).data()).toMatchObject({ revision: 2, questions: edited });
    expect((await assertSucceeds(getDocs(collection(leader, path, 'participation')))).docs[0].data()).toEqual({ submitted: true, saveId });
    await Promise.all([assertSucceeds(submit(newcomer, 'creator', changes('creator'))), assertSucceeds(submit(leader, 'leader', changes('member')))]);
    await assertFails(getDoc(doc(leader, path, 'results/first')));
    await assertFails(updateDoc(doc(voter, path, 'participation/member'), { saveId: randomUUID() }));
    await assertFails(revise(voter, 'member', questions.map(() => randomUUID()), 'creator', 'member'));
    await assertFails(revise(voter, 'member', editTokens, 'creator', 'member', false));
    await assertFails(revise(voter, 'creator', editTokens, 'creator', 'member'));
    await assertFails(revise(newcomer, 'creator', editTokens, 'creator', 'member'));
    await assertSucceeds(updateDoc(doc(leader, path), { nomineeIds: ['leader', 'member'] }));
    await assertSucceeds(revise(voter, 'member', editTokens, 'creator', 'member'));
    await assertFails(getDoc(doc(leader, path, 'editProofs/first')));
    await assertFails(getDoc(doc(voter, path, 'editProofs/first')));
    await assertFails(revise(voter, 'member', editTokens, 'creator', 'member'));
    const close = writeBatch(leader);
    close.update(doc(leader, path), { status: 'closed' });
    for (const part of parts) close.delete(doc(leader, path, 'editProofs', part));
    await assertSucceeds(close.commit());
    await assertFails(revise(voter, 'member', editTokens, 'member', 'creator'));
    for (const part of parts) {
      const result = (await assertSucceeds(getDoc(doc(leader, path, 'results', part)))).data();
      expect(result?.total).toBe(3);
      expect(Object.keys(result?.counts ?? {})).toHaveLength(4);
      for (const counts of Object.values(result?.counts ?? {}) as Record<string, {id: string; tokens: string[]}>[]) {
        expect(Object.keys(counts).sort()).toEqual(['creator', 'member']);
        expect(counts.creator.tokens).toHaveLength(1);
        expect(counts.member.tokens).toHaveLength(2);
      }
    }
    await assertFails(getDoc(doc(voter, path, 'results/first')));
    await assertFails(updateDoc(doc(leader, path), { status: 'open', revision: 3 }));
    await assertFails(updateDoc(doc(leader, path), { questions }));
  });

  it('hides a closed survey aggregate with fewer than three respondents', async () => {
    await environment.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'yearEndSurveys/year-end-2026-official'), { status: 'closed' });
      await setDoc(doc(ctx.firestore(), 'yearEndSurveys/year-end-2026-official/results/first'), { total: 2 });
    });
    await assertFails(getDoc(doc(client('leader'), 'yearEndSurveys/year-end-2026-official/results/first')));
  });

  it('allows a member with no email to register only their verified sign-in email', async () => {
    await environment.withSecurityRulesDisabled(async context => {
      await updateDoc(doc(context.firestore(), 'members', 'member'), { email: '' });
    });
    const address = 'google@example.com';
    const unverified = environment.authenticatedContext('member', { email: address, email_verified: false }).firestore();
    const verified = environment.authenticatedContext('member', { email: address, email_verified: true }).firestore();
    await assertFails(updateDoc(doc(unverified, 'members', 'member'), { email: address }));
    await assertFails(updateDoc(doc(verified, 'members', 'member'), { email: 'someone-else@example.com' }));
    await assertFails(updateDoc(doc(verified, 'members', 'member'), { email: address, role: 'leader' }));
    await assertSucceeds(updateDoc(doc(verified, 'members', 'member'), { email: address }));
    const other = environment.authenticatedContext('member', { email: 'other@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(other, 'members', 'member'), { email: 'other@example.com' }));
  });

  it('lets a member save an invitation email without changing their sign-in address or role', async () => {
    const contactEmail = 'calendar@example.com';
    const own = doc(client('member'), 'members', 'member');
    await assertFails(updateDoc(own, { contactEmail: 'two@example.com,other@example.com' }));
    await assertFails(updateDoc(own, { contactEmail, email: contactEmail }));
    await assertFails(updateDoc(own, { contactEmail, role: 'leader' }));
    await assertFails(updateDoc(doc(client('leader'), 'members', 'member'), { contactEmail }));
    await assertFails(updateDoc(doc(client('rejected'), 'members', 'rejected'), { contactEmail }));
    await assertSucceeds(updateDoc(own, { contactEmail }));
    expect((await getDoc(own)).data()).toMatchObject({ email: 'member@example.com', contactEmail, role: 'member' });
    await assertSucceeds(updateDoc(own, { name: 'Updated name' }));
    await assertSucceeds(updateDoc(doc(client('pending'), 'members', 'pending'), { contactEmail }));
  });

  it('keeps basketball positions independent of office titles and permissions', async () => {
    const own = doc(client('member'), 'members', 'member');
    await assertSucceeds(updateDoc(own, { basketballPosition: 'PG' }));
    await assertFails(updateDoc(own, { basketballPosition: 'manager' }));
    await assertFails(updateDoc(own, { basketballPosition: 'C', position: '회장' }));
    await assertFails(updateDoc(doc(client('member'), 'members', 'creator'), { basketballPosition: 'C' }));
    await assertSucceeds(updateDoc(doc(client('leader'), 'members', 'member'), { basketballPosition: 'PF' }));
    await assertSucceeds(updateDoc(own, { basketballPosition: deleteField() }));
  });

  it('blocks anonymous and rejected users from member content',async()=>{
    for(const db of [environment.unauthenticatedContext().firestore(),client('rejected')]) {
      await assertFails(getDoc(doc(db,'settings','club')));
      await assertFails(getDocs(collection(db,'posts')));
      await assertFails(getDoc(doc(db,'ledger','l1')));
    }
    await assertSucceeds(getDoc(doc(client('pending'),'members','pending')));
    await assertSucceeds(getDoc(doc(client('pending'),'profiles','pending')));
  });
  it('only administrators can configure a valid group bank account',async()=>{
    const ref=doc(client('leader'),'settings','club');
    await assertSucceeds(updateDoc(ref,{bankName:'카카오뱅크',bankAccount:'3333000012345'}));
    await assertSucceeds(getDoc(doc(client('pending'),'settings','club')));
    for(const id of ['member','treasurer','pending'])await assertFails(updateDoc(doc(client(id),'settings','club'),{bankAccount:'3333000098765'}));
    for(const bankAccount of ['123','not-an-account','1'.repeat(31)])await assertFails(updateDoc(ref,{bankAccount}));
    await assertFails(updateDoc(ref,{bankName:''}));
    await assertFails(updateDoc(ref,{bankName:'a'.repeat(41)}));
    await assertSucceeds(updateDoc(ref,{bankName:deleteField(),bankAccount:deleteField()}));
  });
  it('creates new Google users only as pending members without privileges',async()=>{
    const db=client('new');
    await assertFails(setDoc(doc(db,'members','new'),member('new','leader')));
    await assertFails(setDoc(doc(db,'members','new'),member('new','member','active')));
    await assertFails(setDoc(doc(db,'members','new'),member('new','member','pending',true)));
    await assertSucceeds(setDoc(doc(db,'members','new'),member('new','member','pending')));
    await assertFails(updateDoc(doc(db,'members','new'),{status:'active'}));
  });
  it('lets a complete pending account join when approval is disabled, without granting privileges',async()=>{
    const leader=client('leader'),pending=client('pending');
    const details={phone:'010-1234-5678',area:'서울 중랑구',birthday:'02-20'};
    await assertFails(updateDoc(doc(client('member'),'settings','club'),{requireApproval:false}));
    await assertFails(updateDoc(doc(leader,'settings','club'),{requireApproval:'false'}));
    await assertSucceeds(updateDoc(doc(leader,'settings','club'),{requireApproval:false}));
    await assertFails(setDoc(doc(client('new'),'members','new'),member('new','member','active')));
    await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active'}));
    await assertSucceeds(updateDoc(doc(pending,'profiles','pending'),details));
    await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active',...details,role:'leader'}));
    await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active',...details,canCreatePoll:true}));
    await assertFails(updateDoc(doc(client('rejected'),'members','rejected'),{status:'active',...details}));
    await assertFails(updateDoc(doc(pending,'members','member'),{status:'active',...details}));
    await assertSucceeds(updateDoc(doc(pending,'members','pending'),{status:'active',...details}));
    expect((await getDoc(doc(pending,'members','pending'))).data()).toMatchObject({status:'active',role:'member',canCreatePoll:false});
  });
  it('keeps incomplete profiles pending and requires approval again when enabled',async()=>{
    const leader=client('leader'),pending=client('pending');
    await updateDoc(doc(leader,'settings','club'),{requireApproval:false});
    for(const details of [
      {phone:'',area:'서울 중랑구',birthday:'02-20'},
      {phone:'123',area:'서울 중랑구',birthday:'02-20'},
      {phone:'010-1234-5678',area:' ',birthday:'02-20'},
    ]){
      await updateDoc(doc(pending,'profiles','pending'),details);
      await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active',...details}));
    }
    const details={phone:'+82 10-1234-5678',area:'서울 중랑구',birthday:'02-20'};
    await updateDoc(doc(pending,'profiles','pending'),details);
    await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active',name:'새 멤버',...details}));
    await updateDoc(doc(leader,'settings','club'),{requireApproval:true});
    await assertFails(updateDoc(doc(pending,'members','pending'),{status:'active',...details}));
    await updateDoc(doc(leader,'settings','club'),{requireApproval:false});
    await assertSucceeds(updateDoc(doc(pending,'members','pending'),{status:'active',...details}));
  });
  it('keeps private profile preferences separate from the shared member directory',async()=>{
    await assertSucceeds(getDoc(doc(client('member'),'profiles','member')));
    await assertSucceeds(getDoc(doc(client('leader'),'profiles','member')));
    await assertFails(getDoc(doc(client('treasurer'),'profiles','member')));
    await assertFails(getDoc(doc(client('creator'),'profiles','member')));
    await assertFails(getDocs(collection(client('member'),'profiles')));
  });
  it('shares member contact details inside the group while keeping edits limited to owner and admin',async()=>{
    await assertSucceeds(updateDoc(doc(client('member'),'members','member'),{phone:'010-1234-5678',area:'서울 중랑구'}));
    for(const id of ['leader','treasurer','creator','pending']) {
      const snapshot=await assertSucceeds(getDoc(doc(client(id),'members','member')));
      expect(snapshot.data()).toMatchObject({phone:'010-1234-5678',area:'서울 중랑구',email:'member@example.com'});
    }
    for(const db of [environment.unauthenticatedContext().firestore(),client('rejected')]) await assertFails(getDoc(doc(db,'members','member')));
    await assertFails(updateDoc(doc(client('creator'),'members','member'),{phone:'010-9999-9999'}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{role:'leader'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'members','member'),{area:'서울 마포구'}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{phone:'1'.repeat(31)}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{area:'a'.repeat(101)}));
  });
  it('lets only admins set event invitations and rejects duplicate or malformed lists',async()=>{
    await assertSucceeds(updateDoc(doc(client('leader'),'events','e1'),{invitedMemberIds:['member','creator']}));
    await assertSucceeds(getDoc(doc(client('member'),'events','e1')));
    await assertFails(updateDoc(doc(client('member'),'events','e1'),{invitedMemberIds:['member']}));
    await assertFails(updateDoc(doc(client('leader'),'events','e1'),{invitedMemberIds:['member','member']}));
    await assertFails(updateDoc(doc(client('leader'),'events','e1'),{invitedMemberIds:'member'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'events','e1'),{invitedMemberIds:[]}));
  });
  it('allows filtered active directory reads and prevents self role escalation',async()=>{
    const db=client('member');
    await assertSucceeds(getDocs(query(collection(db,'members'),where('status','==','active'))));
    await assertFails(getDocs(collection(db,'members')));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{name:'변경한 이름'}));
    await assertFails(updateDoc(doc(db,'members','member'),{role:'leader'}));
    await assertFails(updateDoc(doc(db,'members','member'),{canCreatePoll:true}));
    await assertFails(updateDoc(doc(client('leader'),'members','leader'),{role:'member'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'members','pending'),{status:'active'}));
  });
  it('limits notices, pin changes and settings to leaders and retires the old rules editor',async()=>{
    const memberDb=client('member');
    const leaderDb=client('leader');
    await assertFails(setDoc(doc(memberDb,'posts','n2'),post('n2','member','notice')));
    await assertFails(updateDoc(doc(memberDb,'posts','p1'),{pinned:true}));
    const postRef = doc(leaderDb, 'posts', 'p1');
    const original = (await getDoc(postRef)).data();
    await assertSucceeds(updateDoc(postRef, { pinned: true }));
    expect((await getDoc(postRef)).data()).toEqual({ ...original, pinned: true });
    await assertSucceeds(updateDoc(postRef, { pinned: false }));
    await assertFails(updateDoc(postRef, { pinned: 'true' }));
    const legacyRef = doc(leaderDb, 'posts', 'legacy');
    await environment.withSecurityRulesDisabled(async context => {
      const { pinned: _, ...legacy } = post('legacy');
      await setDoc(doc(context.firestore(), 'posts', 'legacy'), legacy);
    });
    await assertFails(updateDoc(doc(memberDb, 'posts', 'legacy'), { pinned: true }));
    await assertSucceeds(updateDoc(legacyRef, { pinned: true }));
    await assertFails(setDoc(doc(memberDb,'settings','club'),{name:'변경',description:''}));
    await assertFails(setDoc(doc(client('treasurer'),'settings','bylaws'),{content:'변경',updatedAt:now,editorId:'treasurer'}));
    await assertFails(setDoc(doc(leaderDb,'settings','bylaws'),{content:'변경',updatedAt:now,editorId:'leader'}));
    await assertFails(setDoc(doc(memberDb,'posts','group-bylaws'),post('group-bylaws')));
    const rulesPost=doc(leaderDb,'posts','group-bylaws');
    await assertSucceeds(setDoc(rulesPost,{...post('group-bylaws','leader','notice'),body:'회'.repeat(20001),pinned:true}));
    await assertSucceeds(getDoc(doc(memberDb,'posts','group-bylaws')));
    await assertFails(updateDoc(doc(memberDb,'posts','group-bylaws'),{body:'임의 변경'}));
    await assertFails(updateDoc(rulesPost,{category:'chat'}));
    await assertSucceeds(updateDoc(rulesPost,{body:'회칙 수정'}));
    await assertSucceeds(setDoc(doc(memberDb,'posts','p2'),post('p2')));
    await assertFails(updateDoc(doc(client('creator'),'posts','p1'),{body:'다른 사람 글 수정'}));
  });
  it('allows only own like changes without forging other member likes',async()=>{
    const db=client('member');
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{likedBy:['member']}));
    await assertFails(updateDoc(doc(db,'posts','p1'),{likedBy:['member','creator']}));
    await assertFails(updateDoc(doc(db,'posts','p1'),{likedBy:['member','member']}));
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{likedBy:[]}));
  });
  it('requires explicit poll creation permission and preserves creator identity',async()=>{
    await assertFails(setDoc(doc(client('member'),'polls','new'),{...poll('new'),creatorId:'member'}));
    await assertSucceeds(setDoc(doc(client('creator'),'polls','new'),poll('new')));
    await assertFails(updateDoc(doc(client('member'),'polls','open'),{title:'임의 변경'}));
    await assertFails(updateDoc(doc(client('creator'),'polls','open'),{creatorId:'member'}));
    await assertSucceeds(updateDoc(doc(client('creator'),'polls','open'),{title:'수정'}));
    await assertFails(updateDoc(doc(client('creator'),'polls','confirmed'),{title:'확정 후 수정'}));
    await assertFails(deleteDoc(doc(client('leader'),'polls','confirmed')));
  });
  it('accepts own valid availability and an empty answer, rejecting expired and forged votes',async()=>{
    const db=client('member');
    const vote={id:'open_member',pollId:'open',memberId:'member',slotIds:['s1'],updatedAt:now};
    await assertSucceeds(setDoc(doc(db,'votes','open_member'),vote));
    await assertSucceeds(setDoc(doc(db,'votes','open_member'),{...vote,slotIds:[]}));
    await assertFails(setDoc(doc(db,'votes','open_member'),{...vote,slotIds:['unknown']}));
    await assertFails(setDoc(doc(db,'votes','open_creator'),{...vote,id:'open_creator',memberId:'creator'}));
    await assertFails(setDoc(doc(db,'votes','expired_member'),{...vote,id:'expired_member',pollId:'expired'}));
    await assertFails(setDoc(doc(db,'votes','confirmed_member'),{...vote,id:'confirmed_member',pollId:'confirmed'}));
  });
  it('confirms a poll with one linked event atomically, for leaders only',async()=>{
    const creatorDb=client('creator');
    await assertFails(updateDoc(doc(creatorDb,'polls','open'),{status:'confirmed',eventId:'poll-fresh-instance'}));
    const db=client('leader');
    await assertFails(updateDoc(doc(db,'polls','open'),{status:'confirmed',eventId:'poll-fresh-instance'}));
    const batch=writeBatch(db);
    batch.set(doc(db,'events','poll-fresh-instance'),{...event('poll-fresh-instance'),pollId:'open'});
    batch.update(doc(db,'polls','open'),{status:'confirmed',eventId:'poll-fresh-instance'});
    await assertSucceeds(batch.commit());
  });
  it('cannot confirm a poll by reusing an existing event and its old responses',async()=>{
    await environment.withSecurityRulesDisabled(async context=>{await updateDoc(doc(context.firestore(),'events','e1'),{pollId:'open'});});
    const db=client('leader'),batch=writeBatch(db);
    batch.set(doc(db,'events','e1'),{...event('e1'),pollId:'open'});
    batch.update(doc(db,'polls','open'),{status:'confirmed',eventId:'e1'});
    await assertFails(batch.commit());
    expect((await getDoc(doc(db,'polls','open'))).data()!.status).toBe('open');
  });
  it('atomically creates attendance for 25 members without allowing later admin overrides, and enables MVP voting',async()=>{
    const ids=['member','creator','leader',...Array.from({length:22},(_,index)=>`attendee-${index}`)];
    const db=client('leader'),id='auto-attendance',batch=writeBatch(db);
    batch.set(doc(db,'events',id),{...event(id),pollId:'open',invitedMemberIds:ids,endAt:Timestamp.fromMillis(Date.now()-60000)});
    batch.update(doc(db,'polls','open'),{status:'confirmed',eventId:id});
    for(const memberId of ids)batch.set(doc(db,'rsvps',`${id}_${memberId}`),{id:`${id}_${memberId}`,eventId:id,memberId,status:'going',updatedAt:now});
    batch.set(doc(db,'calendarSyncRequests',`${id}_leader`),{id:`${id}_leader`,eventId:id,requestedBy:'leader',status:'pending',requestedAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    const vote={id:`${id}_member`,eventId:id,memberId:'member',candidateId:'creator',updatedAt:now};
    await assertSucceeds(setDoc(doc(client('member'),'mvpVotes',vote.id),vote));
    const response=doc(client('member'),'rsvps',`${id}_member`);
    await assertSucceeds(updateDoc(response,{status:'notGoing'}));
    await assertFails(updateDoc(doc(db,'rsvps',`${id}_member`),{status:'going'}));
    await assertFails(setDoc(doc(client('member'),'mvpVotes',vote.id),vote));
  });
  it('rejects attendance for a new event without an atomic linked poll confirmation',async()=>{
    for(const [id,actor,withPoll,status,invited] of [
      ['no-poll','leader',false,'going',true],
      ['wrong-actor','creator',true,'going',true],
      ['declined','leader',true,'notGoing',true],
      ['not-invited','leader',true,'going',false],
    ] as const){
      const db=client(actor),batch=writeBatch(db);
      batch.set(doc(db,'events',id),{...event(id),...(withPoll?{pollId:'open'}:{}),invitedMemberIds:invited?['member']:[]});
      if(withPoll)batch.update(doc(db,'polls','open'),{status:'confirmed',eventId:id});
      batch.set(doc(db,'rsvps',`${id}_member`),{id:`${id}_member`,eventId:id,memberId:'member',status,updatedAt:now});
      await assertFails(batch.commit());
    }
  });
  it('allows a leader to add active attendees to an existing event without overwriting responses', async () => {
    const leader = client('leader');
    const response = (memberId: string, status = 'going', eventId = 'e1') => ({
      id: `${eventId}_${memberId}`, eventId, memberId, status, updatedAt: now,
    });
    const write = (db: ReturnType<typeof client>, data: ReturnType<typeof response>) =>
      setDoc(doc(db, 'rsvps', data.id), data);
    await assertFails(write(client('creator'), response('treasurer')));
    await assertFails(write(leader, response('pending')));
    await assertFails(write(leader, response('missing')));
    await assertFails(write(leader, response('treasurer', 'going', 'missing')));
    await assertFails(write(leader, response('treasurer', 'notGoing')));
    const batch = writeBatch(leader);
    const added = response('treasurer');
    batch.set(doc(leader, 'rsvps', added.id), added);
    batch.set(doc(leader, 'calendarSyncRequests', 'e1_leader'), {
      id: 'e1_leader', eventId: 'e1', requestedBy: 'leader', status: 'pending', requestedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());
    await assertSucceeds(write(client('treasurer'), response('treasurer', 'notGoing')));
    await assertFails(write(leader, added));
  });

  it('returns a confirmed poll to closed only when its linked event is deleted in the same batch',async()=>{
    const db=client('leader');
    await assertFails(updateDoc(doc(db,'polls','confirmed'),{status:'closed',eventId:deleteField()}));
    const batch=writeBatch(db);
    batch.delete(doc(db,'events','poll-confirmed'));
    batch.update(doc(db,'polls','confirmed'),{status:'closed',eventId:deleteField()});
    await assertSucceeds(batch.commit());
  });
  it('limits event editing to leaders and RSVPs to the responding member',async()=>{
    await assertFails(setDoc(doc(client('treasurer'),'events','e2'),{...event('e2'),creatorId:'treasurer'}));
    await assertSucceeds(setDoc(doc(client('leader'),'events','e2'),event('e2')));
    const rsvp={id:'e1_member',eventId:'e1',memberId:'member',status:'going',updatedAt:now};
    await assertSucceeds(setDoc(doc(client('member'),'rsvps','e1_member'),rsvp));
    await assertFails(setDoc(doc(client('creator'),'rsvps','e1_member'),rsvp));
    await assertFails(setDoc(doc(client('member'),'rsvps','unknown_member'),{...rsvp,id:'unknown_member',eventId:'unknown'}));
  });

  it('allows no-deadline votes until manual closure and validates optional deadline pairs',async()=>{
    const db=client('member');
    const vote={id:'no-deadline_member',pollId:'no-deadline',memberId:'member',slotIds:['s1'],updatedAt:now};
    await assertSucceeds(setDoc(doc(db,'votes',vote.id),vote));
    await assertSucceeds(updateDoc(doc(client('creator'),'polls','no-deadline'),{status:'closed'}));
    await assertFails(setDoc(doc(db,'votes',vote.id),{...vote,slotIds:[]}));
    await assertSucceeds(updateDoc(doc(client('creator'),'polls','no-deadline'),{status:'open'}));
    await assertSucceeds(setDoc(doc(db,'votes',vote.id),{...vote,slotIds:[]}));
    await assertFails(setDoc(doc(client('creator'),'polls','invalid-null'),{...poll('invalid-null'),deadline:null}));
    await assertFails(setDoc(doc(client('creator'),'polls','invalid-timestamp'),{...poll('invalid-timestamp'),deadlineAt:null}));
  });
  it('supports 2000 fine-grained availability candidates and rejects invalid segmentation metadata',async()=>{
    const slots=Array.from({length:2000},(_,index)=>({id:`segment-${index}`,date:'2026-11-01',start:'14:00',end:'14:30'}));
    const detailed={...poll('segments'),slots,slotIds:slots.map(slot=>slot.id),deadline:null,deadlineAt:null,slotMinutes:30,timeWindows:[{id:'window',date:'2026-11-01',start:'14:00',end:'16:00'}]};
    await assertSucceeds(setDoc(doc(client('creator'),'polls','segments'),detailed));
    await assertSucceeds(setDoc(doc(client('member'),'votes','segments_member'),{id:'segments_member',pollId:'segments',memberId:'member',slotIds:detailed.slotIds,updatedAt:now}));
    await assertFails(updateDoc(doc(client('creator'),'polls','segments'),{slotMinutes:15}));
    await assertFails(updateDoc(doc(client('creator'),'polls','segments'),{timeWindows:Array.from({length:249},()=>detailed.timeWindows[0])}));
    await assertFails(updateDoc(doc(client('creator'),'polls','segments'),{slots:[...slots,{...slots[0],id:'one-too-many'}],slotIds:[...detailed.slotIds,'one-too-many']}));
  });
  it('restricts calendar metadata to the linking leader while other leaders can edit event details',async()=>{
    const leaderDb=client('leader'),otherDb=client('leader2');
    await assertFails(updateDoc(doc(client('member'),'events','e1'),{calendarLink:calendarLink('member')}));
    await assertFails(updateDoc(doc(client('treasurer'),'events','e1'),{calendarLink:calendarLink('treasurer')}));
    await assertSucceeds(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:calendarLink()}));
    await assertSucceeds(updateDoc(doc(otherDb,'events','e1'),{title:'다른 관리자의 일정 수정'}));
    await assertFails(updateDoc(doc(otherDb,'events','e1'),{calendarLink:calendarLink('leader2')}));
    await assertFails(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:calendarLink('leader2')}));
    await assertFails(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:deleteField()}));
    await assertSucceeds(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:{...calendarLink(),signature:'version-2',attendeeIds:['member','creator']}}));
    await assertFails(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:{...calendarLink(),htmlLink:'javascript:alert(1)'}}));
    await assertFails(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:{...calendarLink(),attendeeIds:['member','member']}}));
    await assertFails(updateDoc(doc(leaderDb,'events','e1'),{calendarLink:{...calendarLink(),accessToken:'never-store-tokens'}}));
  });
  it('allows only leader-managed raster thumbnails in group settings, including removal',async()=>{
    const db=client('leader');const settings={name:'모임 사진',description:'대표 이미지',photoURL:'data:image/png;base64,aGVsbG8='};
    await assertSucceeds(setDoc(doc(db,'settings','club'),settings));
    await assertFails(setDoc(doc(client('member'),'settings','club'),settings));
    await assertFails(setDoc(doc(db,'settings','club'),{...settings,photoURL:'data:image/svg+xml;base64,aGVsbG8='}));
    await assertFails(setDoc(doc(db,'settings','club'),{...settings,photoURL:'https://example.com/photo.jpg'}));
    await assertFails(setDoc(doc(db,'settings','club'),{...settings,photoURL:'data:image/png;base64,'+'a'.repeat(180000)}));
    await assertSucceeds(setDoc(doc(db,'settings','club'),{name:'모임 사진',description:'대표 이미지 삭제'}));
  });


  it('allows delegated venue ballots while limiting legacy manual MVP setup to leaders',async()=>{
    await assertSucceeds(setDoc(doc(client('creator'),'ballots','new-venue'),ballot('new-venue')));
    await assertFails(setDoc(doc(client('member'),'ballots','member-venue'),{...ballot('member-venue'),creatorId:'member'}));
    await assertFails(setDoc(doc(client('creator'),'ballots','manual-mvp'),{...ballot('manual-mvp','mvp'),creatorId:'creator'}));
    await assertFails(setDoc(doc(client('creator'),'ballots','missing-event'),{...ballot('missing-event'),eventId:'missing'}));
    await assertFails(updateDoc(doc(client('member'),'ballots','venue'),{title:'다른 사람 수정'}));
    await assertSucceeds(updateDoc(doc(client('creator'),'ballots','venue'),{title:'후보 업데이트'}));
  });
  it('stores one editable own venue choice only while open and rejects forged options or identities',async()=>{
    const db=client('member');const response={id:'venue_member',ballotId:'venue',eventId:'e1',memberId:'member',optionId:'o1',updatedAt:now};
    await assertSucceeds(setDoc(doc(db,'ballotResponses',response.id),response));
    await assertSucceeds(setDoc(doc(db,'ballotResponses',response.id),{...response,optionId:'o2'}));
    await assertFails(setDoc(doc(db,'ballotResponses',response.id),{...response,optionId:'unknown'}));
    await assertFails(setDoc(doc(db,'ballotResponses','venue_creator'),{...response,id:'venue_creator',memberId:'creator'}));
    await assertFails(setDoc(doc(db,'ballotResponses',response.id),{...response,eventId:'different-event'}));
    await assertSucceeds(updateDoc(doc(client('creator'),'ballots','venue'),{status:'closed'}));
    await assertFails(setDoc(doc(db,'ballotResponses',response.id),response));
  });
  it('allows only ballot managers to remove closed responses together with the deleted ballot',async()=>{
    const response={id:'venue_member',ballotId:'venue',eventId:'e1',memberId:'member',optionId:'o1',updatedAt:now};
    await assertSucceeds(setDoc(doc(client('member'),'ballotResponses',response.id),response));
    await assertFails(deleteDoc(doc(client('creator'),'ballotResponses',response.id)));
    await assertSucceeds(updateDoc(doc(client('creator'),'ballots','venue'),{status:'closed'}));
    await assertFails(deleteDoc(doc(client('member'),'ballotResponses',response.id)));
    const db=client('creator');const batch=writeBatch(db);batch.delete(doc(db,'ballotResponses',response.id));batch.delete(doc(db,'ballots','venue'));await assertSucceeds(batch.commit());
  });
  it('confirms venue and event location together, including the thirtieth option',async()=>{
    const db=client('leader');
    const options=Array.from({length:30},(_,index)=>({id:`v${index}`,label:`장소 ${index}`,detail:`주소 ${index}`,menu:'함께 먹을 메뉴'}));
    await environment.withSecurityRulesDisabled(async context=>{await setDoc(doc(context.firestore(),'ballots','venue30'),{...ballot('venue30'),options,optionIds:options.map(option=>option.id)});});
    await assertFails(updateDoc(doc(db,'ballots','venue30'),{status:'confirmed',selectedOptionId:'v29'}));
    const incorrect=writeBatch(db);incorrect.update(doc(db,'events','e1'),{location:'다른 장소'});incorrect.update(doc(db,'ballots','venue30'),{status:'confirmed',selectedOptionId:'v29'});await assertFails(incorrect.commit());
    const batch=writeBatch(db);batch.update(doc(db,'events','e1'),{location:'장소 29 · 주소 29'});batch.update(doc(db,'ballots','venue30'),{status:'confirmed',selectedOptionId:'v29'});await assertSucceeds(batch.commit());
    await assertFails(updateDoc(doc(db,'ballots','venue30'),{status:'open'}));
    await assertFails(deleteDoc(doc(db,'ballots','venue30')));
  });
  it('allows MVP votes only from the event end until one hour later',async()=>{
    const db=client('member');
    const vote=(eventId:string)=>({id:`${eventId}_member`,eventId,memberId:'member',candidateId:'creator',updatedAt:now});
    await assertFails(setDoc(doc(db,'mvpVotes','mvp-before_member'),vote('mvp-before')));
    await assertSucceeds(setDoc(doc(db,'mvpVotes','mvp-open_member'),vote('mvp-open')));
    await assertSucceeds(setDoc(doc(db,'mvpVotes','mvp-open_member'),{...vote('mvp-open'),candidateId:'member'}));
    await assertFails(setDoc(doc(db,'mvpVotes','mvp-expired_member'),vote('mvp-expired')));
    await environment.withSecurityRulesDisabled(async context=>{await setDoc(doc(context.firestore(),'mvpVotes','mvp-expired_member'),vote('mvp-expired'));});
    await assertFails(updateDoc(doc(db,'mvpVotes','mvp-expired_member'),{candidateId:'member'}));
    await assertFails(setDoc(doc(client('leader'),'mvpVotes','mvp-open_leader'),{...vote('mvp-open'),id:'mvp-open_leader',memberId:'leader'}));
    await assertFails(setDoc(doc(db,'mvpVotes','mvp-open_member'),{...vote('mvp-open'),candidateId:'leader'}));
    await assertFails(setDoc(doc(db,'mvpVotes','mvp-open_creator'),{...vote('mvp-open'),id:'mvp-open_creator',memberId:'creator'}));
  });
  it('lets leaders add and remove MVP candidates without changing who can vote', async () => {
    const leader = client('leader'), attendee = client('member'), eventId = 'mvp-open';
    const candidateId = 'mvp-guest:%EC%B6%A9%ED%98%B8';
    const entry = {id: `${eventId}_${candidateId}`, eventId, candidateId, kind: 'guest', name: '충호'};
    const leaderEntry = doc(leader, 'mvpCandidates', entry.id);
    const vote = {id: `${eventId}_member`, eventId, memberId: 'member', candidateId, updatedAt: now};
    const voteRef = doc(attendee, 'mvpVotes', vote.id);
    await assertFails(setDoc(doc(attendee, 'mvpCandidates', entry.id), entry));
    await assertFails(setDoc(leaderEntry, {...entry, name: '  '}));
    await assertFails(setDoc(voteRef, vote));
    await assertSucceeds(setDoc(leaderEntry, entry));
    await assertSucceeds(getDoc(doc(client('pending'), 'mvpCandidates', entry.id)));
    await assertSucceeds(setDoc(voteRef, vote));

    const nonAttendee = {id: `${eventId}_leader`, eventId, memberId: 'leader', candidateId, updatedAt: now};
    await assertFails(setDoc(doc(leader, 'mvpVotes', nonAttendee.id), nonAttendee));
    const memberEntry = {id: `${eventId}_leader`, eventId, candidateId: 'leader', kind: 'member', included: true};
    await assertSucceeds(setDoc(doc(leader, 'mvpCandidates', memberEntry.id), memberEntry));
    await assertSucceeds(updateDoc(voteRef, {candidateId: 'leader'}));

    const excluded = {id: `${eventId}_creator`, eventId, candidateId: 'creator', kind: 'member', included: false};
    await assertSucceeds(setDoc(doc(leader, 'mvpCandidates', excluded.id), excluded));
    await assertFails(updateDoc(voteRef, {candidateId: 'creator'}));
    await assertSucceeds(deleteDoc(leaderEntry));
    await assertFails(updateDoc(voteRef, {candidateId}));
    await assertSucceeds(updateDoc(doc(leader, 'events', eventId), {mvpClosedAt: serverTimestamp()}));
    await assertFails(setDoc(leaderEntry, entry));
    await assertFails(updateDoc(doc(leader, 'mvpCandidates', excluded.id), {included: true}));
  });
  it('lets only administrators open MVP early and close it for all voters', async () => {
    const leader = client('leader'), attendee = client('member'), id = 'mvp-before';
    const eventRef = doc(leader, 'events', id);
    const vote = {id:`${id}_member`,eventId:id,memberId:'member',candidateId:'creator',updatedAt:now};
    const voteRef = doc(attendee, 'mvpVotes', vote.id);
    await assertFails(updateDoc(doc(attendee,'events',id), {mvpStartedAt:serverTimestamp()}));
    await assertFails(updateDoc(eventRef, {mvpClosedAt:serverTimestamp()}));
    await assertFails(updateDoc(eventRef, {mvpStartedAt:Timestamp.fromMillis(Date.now()-60000)}));
    await assertSucceeds(updateDoc(eventRef, {mvpStartedAt:serverTimestamp()}));
    await assertSucceeds(setDoc(voteRef, vote));
    await assertSucceeds(updateDoc(eventRef, {location:'변경한 장소'}));
    await assertFails(updateDoc(eventRef, {mvpStartedAt:serverTimestamp()}));
    await assertFails(updateDoc(doc(attendee,'events',id), {mvpClosedAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(eventRef, {mvpClosedAt:serverTimestamp()}));
    await assertFails(updateDoc(voteRef, {candidateId:'member'}));
    await assertFails(updateDoc(eventRef, {mvpClosedAt:deleteField()}));
    await assertFails(updateDoc(doc(leader,'events','mvp-expired'), {mvpStartedAt:serverTimestamp()}));
  });


  it('limits membership classification to administrators and keeps administrators regular', async () => {
    const leader = client('leader');
    const memberRef = (db: ReturnType<typeof client>, id = 'member') => doc(db, 'members', id);
    await assertFails(updateDoc(memberRef(client('member')), { membershipType: 'nonMember' }));
    await assertFails(updateDoc(memberRef(leader), { membershipType: 'unknown' }));
    await assertFails(updateDoc(memberRef(leader, 'leader'), { membershipType: 'nonMember' }));
    await assertSucceeds(updateDoc(memberRef(leader), { membershipType: 'nonMember' }));
    await assertSucceeds(updateDoc(memberRef(client('member')), { area: '서울 중랑구' }));
    expect((await assertSucceeds(getDoc(memberRef(client('creator'))))).data()).toMatchObject({
      membershipType: 'nonMember', status: 'active', role: 'member',
    });
    await assertFails(updateDoc(memberRef(leader), { role: 'leader' }));
    await assertSucceeds(updateDoc(memberRef(leader), { role: 'leader', membershipType: 'regular' }));
    await assertFails(setDoc(memberRef(client('new-signup'), 'new-signup'), {
      ...member('new-signup', 'member', 'pending'), membershipType: 'nonMember',
    }));
  });

  it('lets only leaders add offline roster records without granting authentication permissions',async()=>{
    const record={...member('roster-test'),email:'',isRoster:true,position:'회장'};
    await assertFails(setDoc(doc(client('member'),'members',record.id),record));
    await assertFails(setDoc(doc(client('treasurer'),'members',record.id),record));
    await assertSucceeds(setDoc(doc(client('leader'),'members',record.id),record));
    await assertFails(setDoc(doc(client('leader'),'members','roster-admin'),{...record,id:'roster-admin',role:'leader'}));
    await assertFails(setDoc(doc(client('new'),'members','new'),{...member('new','member','pending'),position:'회장'}));
    await assertFails(setDoc(doc(client('new'),'members','new'),{...member('new','member','pending'),isRoster:true}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{position:'회장'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'members','member'),{position:'회장'}));
    await assertFails(updateDoc(doc(client('leader'),'members','member'),{isRoster:true}));
  });
  it('validates private month-day birthdays including leap day and rejects invalid dates',async()=>{
    const db=client('member');const profile={id:'member',phone:'',area:'',birthday:'02-29'};
    await assertSucceeds(setDoc(doc(db,'profiles','member'),profile));
    await assertFails(setDoc(doc(db,'profiles','member'),{...profile,birthday:'02-30'}));
    await assertFails(setDoc(doc(db,'profiles','member'),{...profile,birthday:'04-31'}));
    await assertFails(setDoc(doc(db,'profiles','member'),{...profile,birthday:'2000-02-29'}));
    await assertFails(getDoc(doc(client('treasurer'),'profiles','member')));
    await assertSucceeds(getDoc(doc(client('leader'),'profiles','member')));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{birthday:'02-29'}));
    await assertSucceeds(setDoc(doc(db,'profiles','member'),{id:'member',phone:'',area:''}));
  });
  it('links a roster to a real signup and removes only roster documents in one authorized batch',async()=>{
    const leader=client('leader');const roster={...member('roster-link'),email:'',isRoster:true,position:'부회장'};
    await assertSucceeds(setDoc(doc(leader,'members','roster-link'),roster));
    await assertSucceeds(setDoc(doc(leader,'profiles','roster-link'),{id:'roster-link',phone:'010-0000-0000',area:'테스트 지역',birthday:'03-15'}));
    await assertFails(deleteDoc(doc(client('member'),'members','roster-link')));
    const batch=writeBatch(leader);
    batch.update(doc(leader,'members','pending'),{name:roster.name,status:'active',isRoster:false,position:'부회장'});
    batch.set(doc(leader,'profiles','pending'),{id:'pending',phone:'010-0000-0000',area:'테스트 지역',birthday:'03-15'});
    batch.delete(doc(leader,'profiles','roster-link'));batch.delete(doc(leader,'members','roster-link'));
    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(client('pending'),'profiles','pending')));
    await assertFails(deleteDoc(doc(leader,'members','pending')));
    await assertFails(deleteDoc(doc(leader,'profiles','pending')));
  });


  it('stores receipt image and ledger flag atomically with accountant-only writes and active reads',async()=>{
    const db=client('treasurer');const receipt={entryId:'l1',fileName:'receipt.png',imageURL:'data:image/png;base64,aGVsbG8=',uploadedBy:'treasurer',updatedAt:now};
    await assertFails(setDoc(doc(db,'receipts','l1'),receipt));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{hasReceipt:true}));
    const memberDb=client('member');const unauthorized=writeBatch(memberDb);unauthorized.set(doc(memberDb,'receipts','l1'),{...receipt,uploadedBy:'member'});unauthorized.update(doc(memberDb,'ledger','l1'),{hasReceipt:true});await assertFails(unauthorized.commit());
    const batch=writeBatch(db);batch.set(doc(db,'receipts','l1'),receipt);batch.update(doc(db,'ledger','l1'),{hasReceipt:true});await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(client('member'),'receipts','l1')));
    await assertSucceeds(getDoc(doc(client('pending'),'receipts','l1')));
    await assertFails(updateDoc(doc(db,'receipts','l1'),{imageURL:'data:image/svg+xml;base64,aGVsbG8='}));
    await assertFails(updateDoc(doc(db,'receipts','l1'),{imageURL:'data:image/png;base64,'+'a'.repeat(700000)}));
    await assertFails(updateDoc(doc(db,'receipts','l1'),{uploadedBy:'leader'}));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{hasReceipt:false}));
    await assertFails(deleteDoc(doc(db,'receipts','l1')));
    await assertFails(deleteDoc(doc(db,'ledger','l1')));
    const remove=writeBatch(db);remove.delete(doc(db,'receipts','l1'));remove.update(doc(db,'ledger','l1'),{hasReceipt:false});await assertSucceeds(remove.commit());
  });
  it('deletes receipt together with the parent ledger entry and prevents orphan receipt uploads',async()=>{
    const db=client('leader');const receipt={entryId:'l1',fileName:'receipt.jpg',imageURL:'data:image/jpeg;base64,aGVsbG8=',uploadedBy:'leader',updatedAt:now};
    const add=writeBatch(db);add.set(doc(db,'receipts','l1'),receipt);add.update(doc(db,'ledger','l1'),{hasReceipt:true});await assertSucceeds(add.commit());
    await assertSucceeds(updateDoc(doc(db,'ledger','l1'),{description:'수정해도 첨부 유지'}));
    const remove=writeBatch(db);remove.delete(doc(db,'receipts','l1'));remove.delete(doc(db,'ledger','l1'));await assertSucceeds(remove.commit());
    await assertFails(setDoc(doc(db,'receipts','l1'),receipt));
  });


  it('exposes saved places only to active members',async()=>{
    await assertSucceeds(getDocs(collection(client('member'),'places')));
    await assertSucceeds(getDoc(doc(client('treasurer'),'places','saved')));
    await assertSucceeds(getDocs(collection(client('pending'),'places')));
    await assertFails(getDoc(doc(client('rejected'),'places','saved')));
    await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(),'places','saved')));
  });
  it('restricts saved-place CRUD to leaders and preserves the creation date',async()=>{
    const place={id:'new-place',name:'장소 이름',address:'모임 장소 주소',createdAt:now,updatedAt:now};
    await assertFails(setDoc(doc(client('member'),'places',place.id),place));
    await assertFails(updateDoc(doc(client('treasurer'),'places','saved'),{name:'임의 변경'}));
    await assertFails(deleteDoc(doc(client('member'),'places','saved')));
    const db=client('leader');await assertSucceeds(setDoc(doc(db,'places',place.id),place));
    await assertSucceeds(updateDoc(doc(db,'places',place.id),{address:'다른 주소'}));
    await assertFails(updateDoc(doc(db,'places',place.id),{createdAt:'changed'}));
    await assertSucceeds(deleteDoc(doc(db,'places',place.id)));
  });
  it('rejects malformed saved-place fields, empty names and oversized addresses',async()=>{
    const db=client('leader');const place={id:'invalid',name:'장소',address:'주소',createdAt:now,updatedAt:now};
    await assertFails(setDoc(doc(db,'places',place.id),{...place,name:''}));
    await assertFails(setDoc(doc(db,'places',place.id),{...place,name:'a'.repeat(81)}));
    await assertFails(setDoc(doc(db,'places',place.id),{...place,address:''}));
    await assertFails(setDoc(doc(db,'places',place.id),{...place,address:'a'.repeat(301)}));
    await assertFails(setDoc(doc(db,'places',place.id),{...place,id:'different'}));
    await assertFails(setDoc(doc(db,'places',place.id),{...place,privateField:'not-allowed'}));
  });


  it('allows active members to create and read immutable group photos with owner or leader deletion',async()=>{
    const db=client('member');const photo={id:'group-photo',imageURL:'data:image/jpeg;base64,aGVsbG8=',uploadedBy:'member',createdAt:now};
    await assertSucceeds(setDoc(doc(db,'photos',photo.id),photo));
    await assertSucceeds(getDoc(doc(client('creator'),'photos',photo.id)));
    await assertSucceeds(getDoc(doc(client('pending'),'photos',photo.id)));
    await assertFails(updateDoc(doc(db,'photos',photo.id),{imageURL:'data:image/jpeg;base64,YQ=='}));
    await assertFails(deleteDoc(doc(client('creator'),'photos',photo.id)));
    await assertSucceeds(deleteDoc(doc(client('leader'),'photos',photo.id)));
    await assertSucceeds(setDoc(doc(db,'photos',photo.id),photo));await assertSucceeds(deleteDoc(doc(db,'photos',photo.id)));
  });
  it('rejects unapproved, forged, oversized and non-raster group photo uploads',async()=>{
    const photo={id:'invalid-photo',imageURL:'data:image/png;base64,aGVsbG8=',uploadedBy:'member',createdAt:now};const db=client('member');
    await assertFails(setDoc(doc(client('pending'),'photos',photo.id),{...photo,uploadedBy:'pending'}));
    await assertFails(setDoc(doc(db,'photos',photo.id),{...photo,uploadedBy:'leader'}));
    await assertFails(setDoc(doc(db,'photos',photo.id),{...photo,imageURL:'data:image/png;base64,'+'a'.repeat(700000)}));
    await assertFails(setDoc(doc(db,'photos',photo.id),{...photo,imageURL:'data:image/svg+xml;base64,aGVsbG8='}));
    await assertFails(setDoc(doc(db,'photos',photo.id),{...photo,imageURL:'https://example.com/private-photo.jpg'}));
    await assertFails(setDoc(doc(db,'photos',photo.id),{...photo,unexpected:'field'}));
  });


  it('allows members to publish only a valid month-day birthday without changing privileges',async()=>{
    const db=client('member');await assertSucceeds(updateDoc(doc(db,'members','member'),{birthday:'02-29'}));
    await assertSucceeds(getDoc(doc(client('creator'),'members','member')));
    await assertFails(updateDoc(doc(db,'members','member'),{birthday:'02-30'}));
    await assertFails(updateDoc(doc(db,'members','member'),{birthday:'2000-02-29'}));
    await assertFails(updateDoc(doc(db,'members','member'),{birthday:'03-15',role:'leader'}));
    await assertFails(updateDoc(doc(db,'members','member'),{birthday:'03-15',canCreatePoll:true}));
    await assertFails(updateDoc(doc(db,'members','creator'),{birthday:'03-15'}));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{birthday:deleteField()}));
  });
  it('mirrors shared member details while retaining private profile boundaries',async()=>{
    const db=client('member');const batch=writeBatch(db);
    batch.update(doc(db,'members','member'),{name:'생일 등록',birthday:'03-15'});
    batch.set(doc(db,'profiles','member'),{id:'member',phone:'010-0000-0000',area:'테스트 지역',birthday:'03-15'});await assertSucceeds(batch.commit());
    await assertSucceeds(updateDoc(doc(db,'members','member'),{phone:'010-0000-0000'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'members','member'),{area:'테스트 지역'}));
    await assertFails(getDoc(doc(client('creator'),'profiles','member')));
    await assertSucceeds(updateDoc(doc(client('leader'),'members','member'),{birthday:'12-31'}));
  });


  it('restricts new office assignments to canonical positions without granting authority and preserves unchanged legacy labels',async()=>{
    const db=client('leader');
    for(const position of ['회장','부회장','총무',''])await assertSucceeds(updateDoc(doc(db,'members','member'),{position}));
    await assertFails(updateDoc(doc(db,'members','member'),{position:'비품관리'}));
    await assertFails(setDoc(doc(db,'members','roster-custom'),{...member('roster-custom'),email:'',isRoster:true,position:'기쁨조'}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{position:'회장'}));
    await environment.withSecurityRulesDisabled(async context=>{await updateDoc(doc(context.firestore(),'members','member'),{position:'예전 직책'});});
    await assertSucceeds(updateDoc(doc(client('member'),'members','member'),{name:'이름만 수정',birthday:'03-15'}));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{canCreatePoll:true}));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{position:'총무'}));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{role:'treasurer'}));
  });


  it('stores private per-account language/theme without exposing them or granting authority',async()=>{
    const db=client('member');await assertSucceeds(updateDoc(doc(db,'profiles','member'),{language:'en',theme:'dark'}));
    await assertSucceeds(updateDoc(doc(db,'profiles','member'),{language:'ko',theme:'system'}));
    await assertFails(updateDoc(doc(db,'profiles','member'),{language:'ja'}));
    await assertFails(updateDoc(doc(db,'profiles','member'),{theme:'automatic'}));
    await assertFails(updateDoc(doc(db,'profiles','creator'),{language:'en',theme:'light'}));
    await assertFails(getDoc(doc(client('creator'),'profiles','member')));
    await assertFails(updateDoc(doc(db,'profiles','member'),{language:'en',role:'leader'}));
    await assertFails(updateDoc(doc(db,'members','member'),{theme:'dark'}));
    await assertSucceeds(updateDoc(doc(db,'members','member'),{name:'개인 정보 수정',birthday:'02-29'}));
    await assertSucceeds(updateDoc(doc(db,'profiles','member'),{phone:'010-0000-0000',area:'테스트 지역',birthday:'02-29'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'profiles','member'),{area:'관리자 수정 지역'}));
  });


  it('restricts explicit SMS master and automatic-confirm settings to typed admin flags',async()=>{
    const settings={name:'알림 설정',description:'',smsEnabled:false,smsAutoOnConfirm:false};
    await assertSucceeds(setDoc(doc(client('leader'),'settings','club'),settings));
    await assertFails(updateDoc(doc(client('member'),'settings','club'),{smsEnabled:true}));
    await assertFails(updateDoc(doc(client('treasurer'),'settings','club'),{smsAutoOnConfirm:true}));
    await assertFails(updateDoc(doc(client('leader'),'settings','club'),{smsEnabled:'true'}));
    await assertSucceeds(updateDoc(doc(client('leader'),'settings','club'),{smsEnabled:true,smsAutoOnConfirm:true}));
  });


  it('lets pending accounts read group content and active directory without reading other private profiles',async()=>{
    const db=client('pending');
    for(const name of ['posts','comments','polls','votes','events','rsvps','ballots','ballotResponses','mvpVotes','ledger','receipts','photos','settings','places'])await assertSucceeds(getDocs(collection(db,name)));
    await assertSucceeds(getDocs(query(collection(db,'members'),where('status','==','active'))));
    await assertSucceeds(getDoc(doc(db,'members','member')));await assertSucceeds(getDoc(doc(db,'profiles','pending')));
    await assertFails(getDoc(doc(db,'profiles','member')));await assertFails(getDocs(collection(db,'profiles')));
    await assertFails(getDocs(collection(db,'members')));await assertFails(getDoc(doc(db,'members','rejected')));
  });
  it('keeps pending accounts unable to participate or write content while allowing their own profile and preferences',async()=>{
    const db=client('pending');await assertSucceeds(updateDoc(doc(db,'members','pending'),{name:'가입 대기자',birthday:'03-15'}));await assertSucceeds(updateDoc(doc(db,'profiles','pending'),{phone:'010-0000-0000',area:'테스트 지역',birthday:'03-15',language:'en',theme:'dark'}));
    await assertFails(updateDoc(doc(db,'members','pending'),{status:'active'}));
    await assertFails(setDoc(doc(db,'posts','pending-post'),post('pending-post','pending')));
    await assertFails(updateDoc(doc(db,'posts','p1'),{likedBy:['pending']}));
    await assertFails(setDoc(doc(db,'comments','pending-comment'),{id:'pending-comment',postId:'p1',authorId:'pending',body:'댓글',createdAt:now}));
    await assertFails(setDoc(doc(db,'votes','open_pending'),{id:'open_pending',pollId:'open',memberId:'pending',slotIds:['s1'],updatedAt:now}));
    await assertFails(setDoc(doc(db,'rsvps','e1_pending'),{id:'e1_pending',eventId:'e1',memberId:'pending',status:'going',updatedAt:now}));
    await assertFails(setDoc(doc(db,'ballotResponses','venue_pending'),{id:'venue_pending',ballotId:'venue',eventId:'e1',memberId:'pending',optionId:'o1',updatedAt:now}));
    await assertFails(setDoc(doc(db,'mvpVotes','mvp-open_pending'),{id:'mvp-open_pending',eventId:'mvp-open',memberId:'pending',candidateId:'member',updatedAt:now}));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{amount:20000}));
    await assertFails(setDoc(doc(db,'photos','pending-photo'),{id:'pending-photo',imageURL:'data:image/png;base64,aGVsbG8=',uploadedBy:'pending',createdAt:now}));
    await assertFails(updateDoc(doc(db,'settings','club'),{name:'무단 수정'}));
  });

  it('lets treasurers manage positive integer accounting entries without gaining member management',async()=>{
    const db=client('treasurer');
    await assertSucceeds(setDoc(doc(db,'ledger','l2'),ledger('l2')));
    await assertSucceeds(updateDoc(doc(db,'ledger','l1'),{amount:20000}));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{amount:-1}));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{amount:0.5}));
    await assertFails(updateDoc(doc(db,'ledger','l1'),{creatorId:'leader'}));
    await assertFails(setDoc(doc(client('member'),'ledger','l3'),ledger('l3','member')));
    await assertSucceeds(getDoc(doc(client('member'),'ledger','l1')));
    await assertFails(updateDoc(doc(db,'members','pending'),{status:'active'}));
  });

  it('imports a large receipt-free bank batch atomically while blocking unauthorized or inconsistent receipts',async()=>{
    const db=client('treasurer'),batch=writeBatch(db);
    for(let i=0;i<110;i++){const id=`banktx-${i.toString(16).padStart(64,'0')}`;batch.set(doc(db,'ledger',id),ledger(id));}
    await assertSucceeds(batch.commit());
    const id=`banktx-${'f'.repeat(64)}`,invalid=writeBatch(db);
    invalid.set(doc(db,'ledger',id),ledger(id));
    invalid.set(doc(db,'receipts',id),{entryId:id,fileName:'receipt.jpg',imageURL:'data:image/jpeg;base64,aGVsbG8=',uploadedBy:'treasurer',updatedAt:now});
    await assertFails(invalid.commit());
    await assertFails(setDoc(doc(client('member'),'ledger',id),ledger(id,'member')));
  });

  it('supports optional bounded ledger notes with unchanged author and receipt protections',async()=>{
    const db=client('treasurer');const entry=doc(db,'ledger','l1');
    await assertSucceeds(setDoc(doc(db,'ledger','notes'),{...ledger('notes'),memo:'대관료, "현장 결제"\n다음 달 정산'}));
    await assertSucceeds(updateDoc(entry,{memo:'m'.repeat(2000)}));
    await assertSucceeds(getDoc(doc(client('pending'),'ledger','l1')));
    await assertFails(updateDoc(entry,{memo:'m'.repeat(2001)}));
    await assertFails(setDoc(doc(db,'ledger','long-notes'),{...ledger('long-notes'),memo:'m'.repeat(2001)}));
    await assertFails(updateDoc(entry,{memo:42}));
    await assertFails(updateDoc(entry,{memo:null}));
    await assertFails(updateDoc(doc(client('pending'),'ledger','l1'),{memo:'무단 수정'}));
    await assertFails(updateDoc(doc(client('member'),'ledger','l1'),{memo:'무단 수정'}));
    await assertFails(updateDoc(entry,{memo:'수정',creatorId:'leader'}));
    const receipt={entryId:'l1',fileName:'receipt.jpg',imageURL:'data:image/jpeg;base64,aGVsbG8=',uploadedBy:'treasurer',updatedAt:now};
    const attach=writeBatch(db);attach.set(doc(db,'receipts','l1'),receipt);attach.update(entry,{hasReceipt:true});await assertSucceeds(attach.commit());
    await assertSucceeds(updateDoc(entry,{memo:'영수증 첨부 후 수정'}));
    await assertFails(updateDoc(entry,{memo:'m'.repeat(2001),hasReceipt:true}));
    await assertFails(updateDoc(entry,{memo:'첨부 무단 해제',hasReceipt:false}));
    await assertSucceeds(updateDoc(entry,{memo:''}));
    await assertSucceeds(updateDoc(entry,{memo:deleteField()}));
    const remove=writeBatch(db);remove.delete(doc(db,'receipts','l1'));remove.update(entry,{hasReceipt:false});await assertSucceeds(remove.commit());
  });

  it('keeps staged files private and exposes only linked files to active and pending readers',async()=>{
    const db=client('member'),file=fileRecord('draft-file','draft-post');
    await assertSucceeds(stageFile(db,file));
    for(const reader of ['member','creator','pending']){
      await assertFails(getDoc(doc(client(reader),'postFiles',file.id)));
      await assertFails(getDoc(doc(client(reader),'postFiles',file.id,'chunks','0')));
    }
    await assertSucceeds(setDoc(doc(db,'posts','draft-post'),{...post('draft-post'),attachments:[fileReference(file)]}));
    for(const reader of ['member','creator','pending']){
      await assertSucceeds(getDoc(doc(client(reader),'postFiles',file.id)));
      await assertSucceeds(getDoc(doc(client(reader),'postFiles',file.id,'chunks','0')));
    }
    await assertFails(getDoc(doc(client('rejected'),'postFiles',file.id)));
    await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(),'postFiles',file.id,'chunks','0')));
    await assertFails(updateDoc(doc(db,'postFiles',file.id),{name:'이름 바꾸기.bin'}));
    await assertFails(updateDoc(doc(db,'postFiles',file.id,'chunks','0'),{bytes:Bytes.fromUint8Array(new Uint8Array(3))}));
    await assertFails(removeFile(db,file.id));
  });

  it('validates complete five MiB manifests within rule access limits and bounds post references',async()=>{
    const db=client('member'),large=fileRecord('large-file','p1','member','member',5*1024*1024);
    // Node gRPC's emulator transport caps one request at 4MiB. Browser SDK integration
    // covers the atomic 5MiB upload; here seed each immutable chunk to test all seven lookups.
    await environment.withSecurityRulesDisabled(async context=>{
      for(let index=0;index<large.chunkCount;index++)await setDoc(doc(context.firestore(),'postFiles',large.id,'chunks',String(index)),{index,bytes:Bytes.fromUint8Array(new Uint8Array(Math.min(786432,large.size-index*786432)))});
    });
    await assertSucceeds(setDoc(doc(db,'postFiles',large.id),large));
    const second=fileRecord('second-file'),third=fileRecord('third-file');
    await assertSucceeds(stageFile(db,second));await assertSucceeds(stageFile(db,third));
    const attachments=[large,second,third].map(fileReference);
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{attachments}));
    await assertSucceeds(updateDoc(doc(client('creator'),'posts','p1'),{likedBy:['creator']}));
    await assertFails(updateDoc(doc(db,'posts','p1'),{attachments:[...attachments,attachments[0]]}));
    await assertFails(updateDoc(doc(db,'posts','p1'),{attachments:[attachments[0],attachments[0]]}));
    for(const change of [{name:'forged.bin'},{size:1},{mimeType:'text/plain'},{id:'missing-file'},{id:'../p1'},{unexpected:true}])await assertFails(updateDoc(doc(db,'posts','p1'),{attachments:[{...attachments[0],...change}]}));
    await assertFails(setDoc(doc(db,'posts','different-post'),{...post('different-post'),attachments:[attachments[0]]}));
    await assertFails(updateDoc(doc(client('pending'),'posts','p1'),{attachments:[]}));
    await assertFails(updateDoc(doc(client('creator'),'posts','p1'),{attachments:[]}));
  });

  it('rejects partial, forged, oversized, unapproved and unauthorized file staging',async()=>{
    const db=client('member');
    await assertFails(stageFile(db,fileRecord('partial','p1','member','member',786433),1));
    await assertFails(setDoc(doc(db,'postFiles','no-chunks'),fileRecord('no-chunks')));
    await assertFails(setDoc(doc(db,'postFiles','missing-parent','chunks','0'),{index:0,bytes:Bytes.fromUint8Array(new Uint8Array(3))}));
    await assertFails(setDoc(doc(db,'postFiles','too-large'),{...fileRecord('too-large'),size:5242881,chunkCount:7}));
    await assertFails(stageFile(db,{...fileRecord('forged-uploader'),uploadedBy:'leader'}));
    await assertFails(stageFile(db,{...fileRecord('forged-owner'),ownerId:'creator'}));
    await assertFails(stageFile(client('creator'),fileRecord('other-author','p1','member','creator')));
    await assertFails(stageFile(client('pending'),fileRecord('pending-file','p1','member','pending')));
    await assertFails(stageFile(db,fileRecord('notice-file','notice','leader','member')));
    await assertSucceeds(stageFile(client('leader'),fileRecord('notice-file','notice','leader','leader')));
    await assertFails(stageFile(db,{...fileRecord('long-name'),name:'a'.repeat(201)}));
    await assertFails(stageFile(db,{...fileRecord('extra-field'),unexpected:true} as ReturnType<typeof fileRecord>));
  });

  it('unlinks before cleanup and deletes the manifest and every chunk together',async()=>{
    const db=client('member'),file=fileRecord('cleanup-file','p1','member','leader');
    await assertSucceeds(stageFile(client('leader'),file));
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{attachments:[fileReference(file)]}));
    await assertFails(deleteDoc(doc(db,'postFiles',file.id,'chunks','0')));
    await assertFails(deleteDoc(doc(db,'postFiles',file.id)));
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{attachments:[]}));
    await assertFails(getDoc(doc(client('pending'),'postFiles',file.id)));
    await assertFails(getDoc(doc(client('pending'),'postFiles',file.id,'chunks','0')));
    await assertFails(deleteDoc(doc(db,'postFiles',file.id,'chunks','0')));
    await assertFails(deleteDoc(doc(db,'postFiles',file.id)));
    await assertFails(removeFile(client('creator'),file.id));
    await assertSucceeds(removeFile(db,file.id));
    await environment.withSecurityRulesDisabled(async context=>{
      expect((await getDoc(doc(context.firestore(),'postFiles',file.id))).exists()).toBe(false);
      expect((await getDocs(collection(context.firestore(),'postFiles',file.id,'chunks'))).empty).toBe(true);
    });
    const removedPostFile=fileRecord('deleted-post-file');
    await assertSucceeds(stageFile(db,removedPostFile));
    await assertSucceeds(updateDoc(doc(db,'posts','p1'),{attachments:[fileReference(removedPostFile)]}));
    await assertSucceeds(deleteDoc(doc(db,'posts','p1')));
    await assertFails(getDoc(doc(db,'postFiles',removedPostFile.id)));
    await assertSucceeds(removeFile(db,removedPostFile.id));
  });
  it('atomically queues an admin event create, edit or deletion without exposing private sync state',async()=>{
    const db=client('leader');const request=(id:string)=>({id:`${id}_leader`,eventId:id,requestedBy:'leader',status:'pending',requestedAt:serverTimestamp()});
    let batch=writeBatch(db);batch.set(doc(db,'events','queued'),event('queued'));batch.set(doc(db,'calendarSyncRequests','queued_leader'),request('queued'));await assertSucceeds(batch.commit());
    batch=writeBatch(db);batch.update(doc(db,'events','queued'),{location:'변경 주소'});batch.set(doc(db,'calendarSyncRequests','queued_leader'),request('queued'));await assertSucceeds(batch.commit());
    batch=writeBatch(db);batch.delete(doc(db,'events','queued'));batch.set(doc(db,'calendarSyncRequests','queued_leader'),request('queued'));await assertSucceeds(batch.commit());
    for(const path of ['calendarSyncRequests/queued_leader','authCalendarSettings/leader','authCalendarJobs/queued_leader'])await assertFails(getDoc(doc(db,path)));
    await assertFails(setDoc(doc(db,'authCalendarSettings','leader'),{enabled:true}));
  });
  it('queues only an active member own attendance change with a trusted timestamp',async()=>{
    for(const [uid,allowed] of [['member',true],['pending',false]] as const){const db=client(uid),id=`e1_${uid}`,batch=writeBatch(db);batch.set(doc(db,'rsvps',id),{id,eventId:'e1',memberId:uid,status:'notGoing',updatedAt:now});batch.set(doc(db,'calendarSyncRequests',id),{id,eventId:'e1',requestedBy:uid,status:'pending',requestedAt:serverTimestamp()});await (allowed?assertSucceeds(batch.commit()):assertFails(batch.commit()));}
    const db=client('member'),valid={id:'e1_member',eventId:'e1',requestedBy:'member',status:'pending',requestedAt:serverTimestamp()};
    await assertFails(setDoc(doc(db,'calendarSyncRequests','e1_member'),{...valid,requestedAt:Timestamp.now()}));
    await assertFails(setDoc(doc(db,'calendarSyncRequests','e1_leader'),{...valid,id:'e1_leader',requestedBy:'leader'}));
    await assertFails(setDoc(doc(db,'calendarSyncRequests','e1_member'),{...valid,recipients:['leader']}));
    await assertFails(setDoc(doc(client('creator'),'calendarSyncRequests','e1_creator'),{...valid,id:'e1_creator',requestedBy:'creator'}));
  });

  it('only an administrator can remove another member with atomic contact clearing',async()=>{
    const removed={...member('member'),role:'member',status:'rejected',canCreatePoll:false,removedAt:now,removedBy:'leader'};
    await assertFails(setDoc(doc(client('member'),'members','member'),removed));
    const selfDb=client('leader'),selfBatch=writeBatch(selfDb);selfBatch.set(doc(selfDb,'members','leader'),{...member('leader','leader'),role:'member',status:'rejected',removedAt:now,removedBy:'leader'});selfBatch.set(doc(selfDb,'profiles','leader'),{id:'leader',phone:'',area:''});await assertFails(selfBatch.commit());
    await assertFails(setDoc(doc(client('leader'),'members','member'),removed));
    const db=client('leader'),batch=writeBatch(db);batch.set(doc(db,'members','member'),removed);batch.set(doc(db,'profiles','member'),{id:'member',phone:'',area:''});await assertSucceeds(batch.commit());
    await assertFails(getDoc(doc(client('member'),'posts','p1')));
    await assertFails(updateDoc(doc(client('member'),'members','member'),{name:'복귀'}));
    await assertFails(updateDoc(doc(client('member'),'profiles','member'),{phone:'010-0000-0000'}));
    await assertFails(updateDoc(doc(db,'members','member'),{status:'active'}));
    await assertFails(setDoc(doc(db,'members','member'),member('member')));
    await assertSucceeds(getDoc(doc(db,'posts','p1')));
  });

});
