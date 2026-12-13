import { useEffect, useState } from 'react';
import { GoogleAuthProvider, linkWithCredential, linkWithPopup, signInWithCustomToken, signOut } from 'firebase/auth';
import { auth } from './firebase-auth';
import { getAuthAPIURL } from './api-url';
import { reportError } from './telemetry';
import { getServiceConfig } from './service-config';
import { withAuthenticatedRequest } from './authenticated-request';
import { sharedDestination, validSharedDestination } from './share-target';
import { clientOrigin, isNativeApp, openNativeBrowser } from '../native/platform';
export { getAuthAPIURL } from './api-url';

export type SocialProvider='kakao'|'naver';
export type SocialIntent='signin'|'link';
export interface AuthProviderConfig {providers:{kakao:boolean;naver:boolean};calendar:{kakao:boolean}}
export interface AccountProviders {google:boolean;kakao:boolean;naver:boolean;calendar:{kakao:boolean;available?:boolean;automatic?:boolean}}
export interface SocialAuthResult {uid:string;provider:SocialProvider;intent:SocialIntent;calendarEventId?:string;returnTo?:string}
interface Attempt {version:1;provider:SocialProvider;intent:SocialIntent;verifier:string;createdAt:number;origin:string;apiURL:string;uid?:string;calendarEventId?:string;automatic?:boolean;returnTo?:string}
export const SOCIAL_ATTEMPT_KEY='moim-social-auth:v1';
const ATTEMPT_MAX_AGE=10*60*1000;
const emptyConfig=():AuthProviderConfig=>({providers:{kakao:false,naver:false},calendar:{kakao:false}});
const isProvider=(value:unknown):value is SocialProvider=>value==='kakao'||value==='naver';
const isIntent=(value:unknown):value is SocialIntent=>value==='signin'||value==='link';
const validUID=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=128&&!/[\s\u0000-\u001f]/.test(value);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

function requestError(status:number,code?:string,calendar=false){if(code==='calendar_sync_in_progress')return new Error('톡캘린더에 반영 중이에요. 잠시 후 다시 확인해 주세요.');if(code==='calendar_sync_needs_reconciliation')return new Error('이전 요청의 반영 여부를 확인할 수 없어요. 톡캘린더에서 일정을 확인해 주세요.');if(calendar&&code==='not_found')return new Error('반영 상태를 확인할 수 없어요. 아래 버튼으로 이 일정을 추가할 수 있어요.');if(code==='calendar_event_not_found')return new Error('모임 일정을 찾을 수 없어요.');if(code==='kakao_calendar_not_available')return new Error('톡캘린더는 현재 연결 테스트 중이에요.');if(code==='kakao_calendar_consent_required'||code==='calendar_consent_required')return new Error('카카오 계정을 연결하고 캘린더 사용에 동의해 주세요.');if(code==='kakao_reconnect_required'||code==='reconnect_required')return new Error('카카오 계정을 다시 연결해 주세요.');if(code==='event_attendance_required')return new Error('참여 예정으로 등록한 뒤 캘린더에 추가해 주세요.');if(code==='active_membership_required')return new Error('승인된 멤버만 캘린더에 추가할 수 있어요.');if(code==='kakao_time_requires_five_minutes')return new Error('모임 시간을 5분 단위로 맞춘 뒤 다시 시도해 주세요.');if(code==='kakao_calendar_not_configured')return new Error('지금은 카카오 캘린더를 사용할 수 없어요.');if(status===409&&!calendar)return new Error('이미 다른 계정에 연결된 로그인 계정이에요. 기존 계정으로 로그인해 주세요.');if(status===401||status===403)return new Error('로그인 계정을 다시 확인해 주세요.');if(status===410)return new Error('로그인 요청이 만료됐어요. 다시 시작해 주세요.');return new Error(calendar?'캘린더에 일정을 추가하지 못했어요. 잠시 후 다시 시도해 주세요.':'로그인을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.');}
async function requestJSON(path:string,init:RequestInit={},apiURL=getAuthAPIURL(),calendar=false):Promise<unknown>{
  if(!apiURL)throw new Error('지금은 이 로그인 방식을 사용할 수 없어요.');
  const controller = new AbortController();
  const signal = init.signal;
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 10000);
  try {
    const url = new URL(path.replace(/^\//, ''), apiURL);
    const options: RequestInit = { ...init, signal: controller.signal, credentials: 'omit', cache: 'no-store' };
    const initial = await fetch(url, options);
    controller.signal.throwIfAborted();
    const transient = [502, 503, 504].includes(initial.status);
    const response = !init.method && transient ? await fetch(url, options) : initial;
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      const providerCode = object(failure) ? typeof failure.error === 'string' ? failure.error
        : object(failure.error) && typeof failure.error.code === 'string' ? failure.error.code : undefined : undefined;
      const { status } = response;
      const code = status >= 500 ? 'unavailable' : status === 401 ? 'unauthenticated' : status === 403 && !providerCode ? 'permission-denied'
        : status === 404 ? 'not-found' : status === 429 ? 'resource-exhausted' : 'failed-precondition';
      throw Object.assign(requestError(status, providerCode, calendar), { code });
    }
    try { return await response.json(); }
    catch { throw new Error(calendar ? '캘린더 반영 상태를 확인하지 못했어요.' : '로그인 응답을 확인하지 못했어요. 다시 시도해 주세요.'); }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (error instanceof Error && error.name !== 'AbortError' && error.name !== 'TypeError') throw error;
    throw Object.assign(new Error('연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요.'), { code: 'network-error' });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function fetchAuthProviderConfig(signal?:AbortSignal):Promise<AuthProviderConfig|null>{
  const data=await getServiceConfig(signal);
  return data ? {providers:data.providers,calendar:data.calendar} : null;
}
export function useAuthProviderConfig(){
  const apiURL=getAuthAPIURL();const [state,setState]=useState<AuthProviderConfig&{enabled:boolean;loading:boolean}>({...emptyConfig(),enabled:false,loading:!!apiURL});
  useEffect(()=>{if(!apiURL){setState({...emptyConfig(),enabled:false,loading:false});return;}const controller=new AbortController();let active=true;setState({...emptyConfig(),enabled:false,loading:true});void fetchAuthProviderConfig(controller.signal).then(config=>{if(active)setState({...config??emptyConfig(),enabled:!!config,loading:false});}).catch(()=>{if(active)setState({...emptyConfig(),enabled:false,loading:false});});return()=>{active=false;controller.abort();};},[apiURL]);
  return state;
}

function base64url(bytes:Uint8Array){let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
export async function createSocialProof(){if(!globalThis.crypto?.getRandomValues||!globalThis.crypto?.subtle)throw new Error('이 브라우저에서 로그인을 시작하지 못했어요. 다른 브라우저로 다시 시도해 주세요.');const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);const verifier=base64url(bytes);const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));return {verifier,challenge:base64url(new Uint8Array(digest))};}
function removeAttempt(verifier?:string){try{const stored=window.sessionStorage.getItem(SOCIAL_ATTEMPT_KEY);if(!verifier||(stored&&JSON.parse(stored).verifier===verifier)){window.sessionStorage.removeItem(SOCIAL_ATTEMPT_KEY);if(isNativeApp)void import('../native/auth-state').then(module=>module.clearNativeAttempt(verifier)).catch(()=>{});}}catch{/* No session state remains usable after an invalid attempt. */}}
function authorizationURL(value:unknown,provider:SocialProvider){if(typeof value!=='string')throw new Error('로그인 주소를 확인하지 못했어요.');const url=new URL(value);const host=provider==='kakao'?'kauth.kakao.com':'nid.naver.com';if(url.protocol!=='https:'||url.hostname!==host||url.username||url.password||url.port)throw new Error('로그인 주소를 확인하지 못했어요.');return url.href;}

export async function startSocialAuth(provider:SocialProvider,intent:SocialIntent='signin',options:{calendar?:boolean;eventId?:string;automatic?:boolean}={}):Promise<void>{
  if(!isProvider(provider)||!isIntent(intent))throw new Error('로그인 방식을 확인해 주세요.');
  if((options.calendar&&(provider!=='kakao'||intent!=='link'))||(options.automatic&&!options.calendar))throw new Error('로그인 후 카카오 캘린더를 연결해 주세요.');
  if(options.eventId!==undefined&&(!options.calendar||!/^[A-Za-z0-9:_-]{1,128}$/.test(options.eventId)))throw new Error('모임 일정을 확인해 주세요.');
  const apiURL=getAuthAPIURL();const config=await fetchAuthProviderConfig();if(!apiURL||!config?.providers[provider]||!auth)throw new Error('지금은 이 로그인 방식을 사용할 수 없어요.');
  if(options.calendar&&!config.calendar.kakao)throw new Error('지금은 카카오 캘린더를 사용할 수 없어요.');
  if(intent==='link')await auth.authStateReady();const user=auth.currentUser;if(intent==='link'&&!user)throw new Error('먼저 기존 계정으로 로그인해 주세요.');
  const returnTo=intent==='signin'?sharedDestination(window.location.pathname,window.location.search):undefined;
  const proof=await createSocialProof();const attempt:Attempt={version:1,provider,intent,verifier:proof.verifier,createdAt:Date.now(),origin:clientOrigin(),apiURL,...(returnTo?{returnTo}:{}),...(intent==='link'&&user?{uid:user.uid}:{}),...(options.calendar&&options.eventId?{calendarEventId:options.eventId}:{}),...(options.automatic?{automatic:true}:{})};
  try{window.sessionStorage.setItem(SOCIAL_ATTEMPT_KEY,JSON.stringify(attempt));}catch{throw new Error('이 브라우저에서 로그인 요청을 저장하지 못했어요. 브라우저 설정을 확인해 주세요.');}
  try{
    if(isNativeApp)await (await import('../native/auth-state')).persistNativeAttempt(JSON.stringify(attempt));
    if(intent==='signin'){const url=new URL(`oauth/${provider}/start`,apiURL);url.searchParams.set('challenge',proof.challenge);url.searchParams.set('returnOrigin',attempt.origin);url.searchParams.set('intent','signin');if(isNativeApp)await openNativeBrowser(url.href);else window.location.assign(url.href);return;}
    if(auth.currentUser?.uid!==user!.uid)throw new Error('로그인 계정이 변경됐어요. 다시 연결해 주세요.');
    const token=await user!.getIdToken();const response=await requestJSON(`/oauth/${provider}/link/start`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({challenge:proof.challenge,returnOrigin:attempt.origin,...(options.calendar?{calendar:true}:{}),...(options.automatic?{automatic:true,...(options.eventId?{eventId:options.eventId}:{})}:{})})},apiURL);
    if(!object(response))throw new Error('로그인 주소를 확인하지 못했어요.');const destination=authorizationURL(response.authorizationUrl,provider);if(isNativeApp)await openNativeBrowser(destination);else window.location.assign(destination);
  }catch(error){removeAttempt(proof.verifier);throw error;}
}

function takeAttempt(params:URLSearchParams):Attempt{
  let raw:string|null;try{raw=window.sessionStorage.getItem(SOCIAL_ATTEMPT_KEY);}catch{throw Object.assign(new Error('이 브라우저의 로그인 요청을 확인하지 못했어요. 다시 시작해 주세요.'),{code:'auth/missing-initial-state'});}removeAttempt();
  if(!raw)throw Object.assign(new Error('이 브라우저에서 시작한 로그인 요청이 없어요. 다시 시작해 주세요.'),{code:'auth/missing-initial-state'});
  let attempt:unknown;try{attempt=JSON.parse(raw);}catch{throw new Error('로그인 요청을 확인하지 못했어요. 다시 시작해 주세요.');}
  const provider=params.get('provider'),intent=params.get('intent');
  if(!object(attempt)||attempt.version!==1||!isProvider(attempt.provider)||!isIntent(attempt.intent)||typeof attempt.verifier!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(attempt.verifier)||typeof attempt.createdAt!=='number'||attempt.origin!==clientOrigin()||attempt.apiURL!==getAuthAPIURL()||(attempt.returnTo!==undefined&&(attempt.intent!=='signin'||!validSharedDestination(attempt.returnTo)))||provider!==attempt.provider||intent!==attempt.intent||params.getAll('provider').length!==1||params.getAll('intent').length!==1||(attempt.intent==='link'&&!validUID(attempt.uid))||(attempt.automatic!==undefined&&(attempt.automatic!==true||attempt.provider!=='kakao'||attempt.intent!=='link'))||(attempt.calendarEventId!==undefined&&(attempt.provider!=='kakao'||attempt.intent!=='link'||typeof attempt.calendarEventId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(attempt.calendarEventId))))throw new Error('로그인 요청이 일치하지 않아요. 다시 시작해 주세요.');
  if(Date.now()-attempt.createdAt>ATTEMPT_MAX_AGE||attempt.createdAt>Date.now()+60000)throw new Error('로그인 요청이 만료됐어요. 다시 시작해 주세요.');
  return attempt as unknown as Attempt;
}

export async function exchangeSocialCallback(params:URLSearchParams):Promise<SocialAuthResult>{
  const attempt=takeAttempt(params);if(params.has('error'))throw new Error('로그인이 취소됐거나 완료되지 않았어요. 다시 시작해 주세요.');
  const code=params.get('code');if(!code||!/^[A-Za-z0-9_-]{16,1024}$/.test(code)||params.getAll('code').length!==1)throw new Error('로그인 응답을 확인하지 못했어요. 다시 시작해 주세요.');
  if(!auth)throw new Error('로그인을 준비하지 못했어요. 다시 시작해 주세요.');await auth.authStateReady();
  const headers:Record<string,string>={'Content-Type':'application/json'};
  if(attempt.intent==='link'){const user=auth.currentUser;if(!user||user.uid!==attempt.uid)throw new Error('연결을 시작한 계정으로 다시 로그인해 주세요.');headers.Authorization=`Bearer ${await user.getIdToken()}`;}
  const data=await requestJSON('/oauth/exchange',{method:'POST',headers,body:JSON.stringify({code,verifier:attempt.verifier})},attempt.apiURL);
  if(!object(data)||data.provider!==attempt.provider||data.intent!==attempt.intent||!validUID(data.uid))throw new Error('로그인 계정을 확인하지 못했어요. 다시 시작해 주세요.');
  if(attempt.intent==='link'){if(data.linked!==true||data.uid!==attempt.uid||auth.currentUser?.uid!==attempt.uid)throw new Error('연결할 계정이 일치하지 않아요. 기존 계정으로 다시 로그인해 주세요.');if(attempt.automatic&&attempt.calendarEventId)kickKakaoCalendarSync(attempt.calendarEventId);return {uid:data.uid,provider:attempt.provider,intent:'link',...(attempt.calendarEventId?{calendarEventId:attempt.calendarEventId}:{})};}
  if(typeof data.firebaseCustomToken!=='string'||!data.firebaseCustomToken||data.firebaseCustomToken.length>16384)throw new Error('로그인 응답을 확인하지 못했어요. 다시 시작해 주세요.');
  const credential=await signInWithCustomToken(auth,data.firebaseCustomToken);if(credential.user.uid!==data.uid){await signOut(auth);throw new Error('로그인 계정이 일치하지 않아요. 다시 시작해 주세요.');}
  void import('./login-activity').then(({recordSuccessfulLogin})=>recordSuccessfulLogin(credential.user,attempt.provider)).catch(()=>{});
  return {uid:data.uid,provider:attempt.provider,intent:'signin',...(attempt.returnTo?{returnTo:attempt.returnTo}:{})};
}

export async function getAccountProviders(signal?: AbortSignal):Promise<AccountProviders>{
  const data=await withAuthenticatedRequest((token,requestSignal)=>requestJSON('/account/providers',{signal:requestSignal,headers:{Authorization:`Bearer ${token}`}}),signal);if(!object(data)||!object(data.calendar))throw new Error('계정 연결 상태를 확인하지 못했어요.');return {google:data.google===true,kakao:data.kakao===true,naver:data.naver===true,calendar:{kakao:data.calendar.kakao===true,...(typeof data.calendar.available==='boolean'?{available:data.calendar.available}:{}),automatic:data.calendar.automatic===true}};
}
export async function linkGoogleAccount(expectedUID:string):Promise<void>{
  if(!auth)throw new Error('먼저 기존 계정으로 로그인해 주세요.');await auth.authStateReady();const user=auth.currentUser;if(!user||user.uid!==expectedUID)throw new Error('먼저 기존 계정으로 로그인해 주세요.');const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
  try{let result;if(isNativeApp){const tokens=await (await import('../native/google')).nativeGoogleTokens();if(auth.currentUser?.uid!==expectedUID)throw new Error('연결할 계정이 일치하지 않아요.');result=await linkWithCredential(user,GoogleAuthProvider.credential(tokens.idToken,tokens.accessToken));}else result=await linkWithPopup(user,provider);if(result.user.uid!==expectedUID||auth.currentUser?.uid!==expectedUID)throw new Error('연결할 계정이 일치하지 않아요.');}
  catch(error){const code=object(error)?error.code:undefined;if(code==='auth/credential-already-in-use'||code==='auth/email-already-in-use'||code==='auth/account-exists-with-different-credential')throw new Error('이미 다른 계정에 연결된 Google 계정이에요. 기존 계정으로 로그인해 주세요.');if(code==='auth/requires-recent-login')throw new Error('다시 로그인한 뒤 Google 계정을 연결해 주세요.');if(code==='auth/popup-closed-by-user')throw new Error('연결 창이 닫혔어요. 다시 시도해 주세요.');throw error;}
}


export interface KakaoCalendarAddResult {added:true;alreadySynced:boolean;eventId:string;kakaoEventId:string}
export async function addToKakaoCalendar(eventId:string):Promise<KakaoCalendarAddResult>{
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId))throw new Error('모임 일정을 확인해 주세요.');
  if(!getAuthAPIURL()||!auth)throw new Error('지금은 카카오 캘린더를 사용할 수 없어요.');
  const data=await withAuthenticatedRequest((token,signal)=>requestJSON(`/calendar/kakao/events/${encodeURIComponent(eventId)}/add`,{signal,method:'POST',headers:{Authorization:`Bearer ${token}`}},getAuthAPIURL(),true));
  if(!object(data)||data.added!==true||typeof data.alreadySynced!=='boolean'||data.eventId!==eventId||typeof data.kakaoEventId!=='string'||!data.kakaoEventId||data.kakaoEventId.length>200)throw new Error('캘린더 추가 결과를 확인하지 못했어요. 다시 확인해 주세요.');
  return {added:true,alreadySynced:data.alreadySynced,eventId,kakaoEventId:data.kakaoEventId};
}

const calendarStates = ['not_attending', 'not_added', 'pending', 'synced', 'changed', 'reconnect', 'invalid_time', 'failed', 'attention'] as const;
export type KakaoCalendarState = typeof calendarStates[number];

export async function getKakaoCalendarEventStatus(eventId: string, signal?: AbortSignal): Promise<KakaoCalendarState> {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId)) throw new Error('모임 일정을 확인해 주세요.');
  const data = await withAuthenticatedRequest((token, requestSignal) =>
    requestJSON(`/calendar/kakao/events/${encodeURIComponent(eventId)}/status`, {
      signal: requestSignal, headers: { Authorization: `Bearer ${token}` },
    }, getAuthAPIURL(), true), signal);
  const state = object(data) ? calendarStates.find(value => value === data.state) : undefined;
  if (!state) throw new Error('캘린더 반영 상태를 확인하지 못했어요.');
  return state;
}

export interface KakaoSyncProgress {pending:boolean;busy:boolean;synced:number;skipped:number;failed:number}
async function calendarRequest(path:string,value?:unknown):Promise<unknown>{
  if(!auth||!getAuthAPIURL())throw new Error('지금은 카카오 캘린더를 사용할 수 없어요.');
  return withAuthenticatedRequest((token,signal)=>requestJSON(path,{signal,method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(value!==undefined?{body:JSON.stringify(value)}:{})},getAuthAPIURL(),true));
}
export async function flushKakaoCalendar(eventId:string):Promise<KakaoSyncProgress>{
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId))throw new Error('모임 일정을 확인해 주세요.');
  let result:KakaoSyncProgress={pending:false,busy:false,synced:0,skipped:0,failed:0};
  for(let attempt=0;attempt<8;attempt++){
    const data=await calendarRequest(`/calendar/kakao/events/${encodeURIComponent(eventId)}/sync`);
    if(!object(data)||typeof data.pending!=='boolean'||typeof data.busy!=='boolean'||!['synced','skipped','failed'].every(key=>typeof data[key]==='number'&&Number.isFinite(data[key])))throw new Error('캘린더 반영 상태를 확인하지 못했어요.');
    result=data as unknown as KakaoSyncProgress;if(!result.pending||result.busy)break;
  }
  return result;
}
export function kickKakaoCalendarSync(eventId:string):void{
  if(!getAuthAPIURL())return;
  void flushKakaoCalendar(eventId).then(result=>{if(result.failed)reportError(new Error('calendar_automatic_partial_failure'));}).catch(()=>reportError(new Error('calendar_automatic_retry_pending')));
}
export async function setKakaoCalendarAutomatic(enabled:boolean,eventId?:string):Promise<void>{
  if(eventId!==undefined&&!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId))throw new Error('모임 일정을 확인해 주세요.');
  const result=await calendarRequest('/account/calendar/automatic',{enabled,...(eventId?{eventId}:{})});
  if(!object(result)||result.enabled!==enabled)throw new Error('캘린더 연결 설정을 저장하지 못했어요.');
  if(enabled&&eventId)kickKakaoCalendarSync(eventId);
}
