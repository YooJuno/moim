import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

const sdk=vi.hoisted(()=>({auth:{currentUser:null as null|{uid:string;getIdToken:ReturnType<typeof vi.fn>},authStateReady:vi.fn()},signin:vi.fn(),signout:vi.fn(),link:vi.fn()}));
vi.mock('../src/lib/firebase-auth',()=>({auth:sdk.auth}));
vi.mock('firebase/auth',()=>({GoogleAuthProvider:class{setCustomParameters(){}},linkWithPopup:sdk.link,signInWithCustomToken:sdk.signin,signOut:sdk.signout}));
import { addToKakaoCalendar, createSocialProof, exchangeSocialCallback, fetchAuthProviderConfig, getAccountProviders, flushKakaoCalendar, setKakaoCalendarAutomatic, getAuthAPIURL, linkGoogleAccount, SOCIAL_ATTEMPT_KEY, startSocialAuth } from '../src/lib/social-auth';

import { clearServiceConfigCache } from '../src/lib/service-config';

class MemoryStorage implements Storage {
  private values=new Map<string,string>();get length(){return this.values.size;}clear(){this.values.clear();}getItem(key:string){return this.values.get(key)??null;}key(index:number){return [...this.values.keys()][index]??null;}removeItem(key:string){this.values.delete(key);}setItem(key:string,value:string){this.values.set(key,String(value));}
}
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const config={providers:{kakao:true,naver:true},calendar:{kakao:false}};
const origin='https://moim.example.test';
const base='https://auth.example.test/';
const code='opaque_callback_code_0123456789';
let storage:MemoryStorage;let assign:ReturnType<typeof vi.fn>;let fetcher:ReturnType<typeof vi.fn>;
function callback(provider='kakao',intent='signin'){return new URLSearchParams({provider,intent,code});}
function attempt(intent='signin',extras:Record<string,unknown>={}){const value={version:1,provider:'kakao',intent,verifier:'v'.repeat(43),createdAt:Date.now(),origin,apiURL:base,...(intent==='link'?{uid:'existing-uid'}:{}),...extras};storage.setItem(SOCIAL_ATTEMPT_KEY,JSON.stringify(value));return value;}
function signedIn(uid='existing-uid'){const user={uid,getIdToken:vi.fn().mockResolvedValue('firebase-id-token')};sdk.auth.currentUser=user;return user;}

beforeEach(()=>{clearServiceConfigCache();storage=new MemoryStorage();assign=vi.fn();fetcher=vi.fn();vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('window',{sessionStorage:storage,location:{origin,assign}});vi.stubGlobal('fetch',fetcher);vi.stubEnv('VITE_AUTH_API_URL',base);sdk.auth.currentUser=null;sdk.auth.authStateReady.mockReset().mockResolvedValue(undefined);sdk.signin.mockReset();sdk.signout.mockReset().mockResolvedValue(undefined);sdk.link.mockReset();});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});

describe('social login configuration and proof',()=>{
  it('accepts HTTPS APIs and loopback development URLs, rejecting unsafe addresses',()=>{expect(getAuthAPIURL('https://auth.example.test/api')).toBe('https://auth.example.test/api/');expect(getAuthAPIURL('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787/');for(const value of ['http://auth.example.test','javascript:alert(1)','https://user:secret@auth.example.test','https://auth.example.test/?token=x'])expect(getAuthAPIURL(value)).toBeNull();});
  it('does not enable an absent backend and only trusts reachable boolean provider config',async()=>{vi.stubEnv('VITE_AUTH_API_URL','');expect(await fetchAuthProviderConfig()).toBeNull();expect(fetcher).not.toHaveBeenCalled();vi.stubEnv('VITE_AUTH_API_URL',base);fetcher.mockResolvedValueOnce(json({providers:{kakao:true,naver:'true'},calendar:{kakao:true}}));expect(await fetchAuthProviderConfig()).toEqual({providers:{kakao:true,naver:false},calendar:{kakao:true}});clearServiceConfigCache();fetcher.mockResolvedValueOnce(json({},503));await expect(fetchAuthProviderConfig()).rejects.toThrow();});
  it('uses a fresh 256-bit verifier and SHA256 base64url challenge',async()=>{const proof=await createSocialProof();expect(proof.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);const digest=await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(proof.verifier));expect(proof.challenge).toBe(Buffer.from(digest).toString('base64url'));expect((await createSocialProof()).verifier).not.toBe(proof.verifier);});
});

describe('shared link after social login',()=>{
  it('stores a clean poll destination with the one-use login attempt',async()=>{
    Object.assign(window.location,{pathname:'/polls',search:'?poll=poll-weekend&token=private'});
    fetcher.mockResolvedValueOnce(json(config));await startSocialAuth('kakao');
    expect(JSON.parse(storage.getItem(SOCIAL_ATTEMPT_KEY)!).returnTo).toBe('/polls?poll=poll-weekend');
  });
  it('returns the selected poll after successful authentication',async()=>{
    attempt('signin',{returnTo:'/polls?poll=poll-weekend'});
    fetcher.mockResolvedValueOnce(json({uid:'new-uid',provider:'kakao',intent:'signin',firebaseCustomToken:'test-token'}));
    sdk.signin.mockResolvedValueOnce({user:{uid:'new-uid'}});
    const result=await exchangeSocialCallback(callback());expect(result.returnTo).toBe('/polls?poll=poll-weekend');
  });
  it.each(['https://evil.test/','//evil.test/','/profile','/polls?poll=x&token=secret'])('rejects unsafe saved destination %s',async returnTo=>{
    attempt('signin',{returnTo});await expect(exchangeSocialCallback(callback())).rejects.toThrow('로그인 요청이 일치하지');expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('starting authorization',()=>{
  it('persists proof before signin navigation without exposing the verifier in the URL',async()=>{fetcher.mockResolvedValueOnce(json(config));assign.mockImplementation(()=>{expect(storage.getItem(SOCIAL_ATTEMPT_KEY)).not.toBeNull();});await startSocialAuth('kakao');const destination=new URL(assign.mock.calls[0][0]);const stored=JSON.parse(storage.getItem(SOCIAL_ATTEMPT_KEY)!);expect(destination.origin).toBe('https://auth.example.test');expect(destination.pathname).toBe('/oauth/kakao/start');expect(destination.searchParams.get('challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);expect(destination.searchParams.get('returnOrigin')).toBe(origin);expect(destination.searchParams.has('verifier')).toBe(false);expect(stored).toMatchObject({provider:'kakao',intent:'signin',origin});expect(stored.uid).toBeUndefined();});
  it('authenticates link start and binds it to the current Firebase UID',async()=>{signedIn();fetcher.mockResolvedValueOnce(json(config)).mockResolvedValueOnce(json({authorizationUrl:'https://kauth.kakao.com/oauth/authorize?state=opaque'}));await startSocialAuth('kakao','link');const [url,request]=fetcher.mock.calls[1];expect(String(url)).toBe(`${base}oauth/kakao/link/start`);expect(request.headers.Authorization).toBe('Bearer firebase-id-token');expect(JSON.parse(request.body)).toMatchObject({returnOrigin:origin});expect(JSON.parse(request.body).verifier).toBeUndefined();expect(JSON.parse(storage.getItem(SOCIAL_ATTEMPT_KEY)!)).toMatchObject({intent:'link',uid:'existing-uid'});expect(assign).toHaveBeenCalledWith('https://kauth.kakao.com/oauth/authorize?state=opaque');});
  it('rejects a returned authorization URL on an unrelated host and clears the attempt',async()=>{signedIn();fetcher.mockResolvedValueOnce(json(config)).mockResolvedValueOnce(json({authorizationUrl:'https://unrelated.example.test/oauth'}));await expect(startSocialAuth('kakao','link')).rejects.toThrow('로그인 주소');expect(assign).not.toHaveBeenCalled();expect(storage.getItem(SOCIAL_ATTEMPT_KEY)).toBeNull();});
  it('does not show a disabled provider as available to the starter',async()=>{fetcher.mockResolvedValueOnce(json({...config,providers:{kakao:false,naver:false}}));await expect(startSocialAuth('naver')).rejects.toThrow('사용할 수 없어요');expect(assign).not.toHaveBeenCalled();expect(storage.length).toBe(0);});
});

describe('explicit calendar connection context',()=>{
 it('requests calendar consent only from explicit signed-in Kakao connection and retains the event locally',async()=>{
  signedIn();fetcher.mockResolvedValueOnce(json({...config,calendar:{kakao:true}})).mockResolvedValueOnce(json({authorizationUrl:'https://kauth.kakao.com/oauth/authorize?scope=talk_calendar'}));
  await startSocialAuth('kakao','link',{calendar:true,eventId:'event-one'});
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({calendar:true,returnOrigin:origin});
  expect(JSON.parse(storage.getItem(SOCIAL_ATTEMPT_KEY)!)).toMatchObject({intent:'link',uid:'existing-uid',calendarEventId:'event-one'});
  expect(JSON.parse(fetcher.mock.calls[1][1].body).eventId).toBeUndefined();
 });
 it('rejects calendar scope on ordinary sign-in, other providers or disabled configuration',async()=>{
  await expect(startSocialAuth('kakao','signin',{calendar:true})).rejects.toThrow('로그인 후');
  await expect(startSocialAuth('naver','link',{calendar:true})).rejects.toThrow('로그인 후');expect(fetcher).not.toHaveBeenCalled();
  signedIn();fetcher.mockResolvedValueOnce(json(config));await expect(startSocialAuth('kakao','link',{calendar:true})).rejects.toThrow('캘린더를 사용할 수');
  expect(assign).not.toHaveBeenCalled();expect(storage.length).toBe(0);
 });
 it('returns to the same event only from a verified saved link attempt',async()=>{
  attempt('link',{calendarEventId:'event-one'});signedIn();fetcher.mockResolvedValueOnce(json({linked:true,uid:'existing-uid',provider:'kakao',intent:'link'}));
  expect(await exchangeSocialCallback(callback('kakao','link'))).toMatchObject({uid:'existing-uid',calendarEventId:'event-one'});expect(sdk.signin).not.toHaveBeenCalled();
  attempt('link',{calendarEventId:'//foreign.test/path'});await expect(exchangeSocialCallback(callback('kakao','link'))).rejects.toThrow('일치하지');expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('retains the authenticated calendar availability response',async()=>{
  signedIn();fetcher.mockResolvedValueOnce(json({google:true,kakao:false,naver:false,calendar:{kakao:false,available:false}}));
  expect((await getAccountProviders()).calendar).toEqual({kakao:false,available:false,automatic:false});
 });
});
describe('one-use callback exchange',()=>{
  it('exchanges the stored verifier exactly once and signs in with the returned custom token',async()=>{const stored=attempt();fetcher.mockResolvedValueOnce(json({uid:'social-uid',provider:'kakao',intent:'signin',firebaseCustomToken:'one-use-firebase-custom-token'}));sdk.signin.mockResolvedValue({user:{uid:'social-uid'}});expect(await exchangeSocialCallback(callback())).toEqual({uid:'social-uid',provider:'kakao',intent:'signin'});expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({code,verifier:stored.verifier});expect(sdk.signin).toHaveBeenCalledWith(sdk.auth,'one-use-firebase-custom-token');expect(storage.getItem(SOCIAL_ATTEMPT_KEY)).toBeNull();await expect(exchangeSocialCallback(callback())).rejects.toThrow('요청이 없어요');expect(fetcher).toHaveBeenCalledTimes(1);expect(sdk.signin).toHaveBeenCalledTimes(1);});
  it.each([{provider:'naver',intent:'signin'},{provider:'kakao',intent:'link'}])('rejects callback provider or intent mismatch before exchange: %j',async value=>{attempt();await expect(exchangeSocialCallback(callback(value.provider,value.intent))).rejects.toThrow('일치하지');expect(fetcher).not.toHaveBeenCalled();expect(sdk.signin).not.toHaveBeenCalled();});
  it('rejects old or origin-mismatched state without exchanging a code',async()=>{attempt('signin',{createdAt:Date.now()-600001});await expect(exchangeSocialCallback(callback())).rejects.toThrow('만료');attempt('signin',{origin:'https://different.example.test'});await expect(exchangeSocialCallback(callback())).rejects.toThrow('일치하지');expect(fetcher).not.toHaveBeenCalled();});
  it('rejects linking when the current login UID changed, preserving that current account',async()=>{attempt('link');signedIn('another-uid');await expect(exchangeSocialCallback(callback('kakao','link'))).rejects.toThrow('시작한 계정');expect(fetcher).not.toHaveBeenCalled();expect(sdk.auth.currentUser?.uid).toBe('another-uid');expect(sdk.signin).not.toHaveBeenCalled();expect(sdk.signout).not.toHaveBeenCalled();});
  it('requires matching link response UID and uses a Firebase Bearer without replacing the login',async()=>{attempt('link');signedIn();fetcher.mockResolvedValueOnce(json({linked:true,uid:'existing-uid',intent:'link',provider:'kakao'}));expect(await exchangeSocialCallback(callback('kakao','link'))).toMatchObject({uid:'existing-uid',intent:'link'});expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer firebase-id-token');expect(sdk.signin).not.toHaveBeenCalled();expect(sdk.auth.currentUser?.uid).toBe('existing-uid');attempt('link');fetcher.mockResolvedValueOnce(json({linked:true,uid:'wrong-uid',intent:'link',provider:'kakao'}));await expect(exchangeSocialCallback(callback('kakao','link'))).rejects.toThrow('일치하지');expect(sdk.auth.currentUser?.uid).toBe('existing-uid');});
  it('rejects a response from another provider before applying its token',async()=>{attempt();fetcher.mockResolvedValueOnce(json({uid:'social-uid',provider:'naver',intent:'signin',firebaseCustomToken:'token'}));await expect(exchangeSocialCallback(callback())).rejects.toThrow('확인하지');expect(sdk.signin).not.toHaveBeenCalled();});
  it('clears a mismatched Firebase session if the signed-in token UID differs from the response',async()=>{attempt();fetcher.mockResolvedValueOnce(json({uid:'social-uid',provider:'kakao',intent:'signin',firebaseCustomToken:'token'}));sdk.signin.mockResolvedValue({user:{uid:'wrong-uid'}});await expect(exchangeSocialCallback(callback())).rejects.toThrow('일치하지');expect(sdk.signout).toHaveBeenCalledWith(sdk.auth);});
});

describe('account connections',()=>{
  it('loads connected providers with the current Firebase token',async()=>{signedIn();fetcher.mockResolvedValueOnce(json({google:true,kakao:true,naver:false,calendar:{kakao:false}}));expect(await getAccountProviders()).toEqual({google:true,kakao:true,naver:false,calendar:{kakao:false,automatic:false}});expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer firebase-id-token');});
  it('does not automatically merge a Google credential already used by another account',async()=>{signedIn();sdk.link.mockRejectedValue(Object.assign(new Error('conflict'),{code:'auth/credential-already-in-use'}));await expect(linkGoogleAccount('existing-uid')).rejects.toThrow('다른 계정');expect(sdk.auth.currentUser?.uid).toBe('existing-uid');expect(sdk.signin).not.toHaveBeenCalled();expect(sdk.signout).not.toHaveBeenCalled();});
});


describe('explicit Kakao calendar addition',()=>{
  it('posts only when called with the current Firebase token and rejects a changed UID before posting',async()=>{const user=signedIn();expect(fetcher).not.toHaveBeenCalled();fetcher.mockResolvedValueOnce(json({added:true,alreadySynced:false,eventId:'event-one',kakaoEventId:'kakao-one'}));expect(await addToKakaoCalendar('event-one')).toMatchObject({added:true,eventId:'event-one'});expect(fetcher).toHaveBeenCalledTimes(1);expect(String(fetcher.mock.calls[0][0])).toBe(`${base}calendar/kakao/events/event-one/add`);expect(fetcher.mock.calls[0][1]).toMatchObject({method:'POST',headers:{Authorization:'Bearer firebase-id-token'}});user.getIdToken.mockImplementationOnce(async()=>{sdk.auth.currentUser={uid:'other-uid',getIdToken:vi.fn()};return 'old-token';});await expect(addToKakaoCalendar('event-one')).rejects.toThrow('변경');expect(fetcher).toHaveBeenCalledTimes(1);});
  it('reports calendar consent errors without treating them as account merge conflicts',async()=>{signedIn();fetcher.mockResolvedValueOnce(json({error:'kakao_calendar_consent_required'},409));await expect(addToKakaoCalendar('event-one')).rejects.toThrow('캘린더 사용에 동의');});
});

describe('automatic calendar connection',()=>{
 it('sends an explicit one-time automatic choice and authenticated event context',async()=>{
  signedIn();fetcher.mockResolvedValueOnce(json({...config,calendar:{kakao:true}})).mockResolvedValueOnce(json({authorizationUrl:'https://kauth.kakao.com/oauth/authorize?state=synthetic'}));
  await startSocialAuth('kakao','link',{calendar:true,automatic:true,eventId:'event-one'});
  expect(JSON.parse(fetcher.mock.calls[1][1]!.body as string)).toMatchObject({calendar:true,automatic:true,eventId:'event-one'});
  expect(JSON.parse(storage.getItem(SOCIAL_ATTEMPT_KEY)!)).toMatchObject({automatic:true,uid:'existing-uid'});
 });
 it('enables future automatic sync only through the authenticated settings endpoint',async()=>{
  signedIn();fetcher.mockResolvedValueOnce(json({enabled:true}));await setKakaoCalendarAutomatic(true);
  expect(String(fetcher.mock.calls[0][0])).toBe(`${base}account/calendar/automatic`);
  expect(fetcher.mock.calls[0][1]).toMatchObject({method:'POST',headers:{Authorization:'Bearer firebase-id-token'},body:JSON.stringify({enabled:true})});
 });
 it('drains pending batches and stops when another worker owns the operation',async()=>{
  signedIn();fetcher.mockResolvedValueOnce(json({pending:true,busy:false,synced:6,skipped:0,failed:0})).mockResolvedValueOnce(json({pending:true,busy:true,synced:6,skipped:0,failed:0}));
  expect((await flushKakaoCalendar('event-one')).busy).toBe(true);expect(fetcher).toHaveBeenCalledTimes(2);
 });
});
