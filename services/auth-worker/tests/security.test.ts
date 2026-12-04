import {beforeEach,describe,expect,it,vi} from 'vitest';
import {createApp} from '../src/app';
import {base64url,bytes,decrypt,sha256} from '../src/crypto';
import {customToken,verifyFirebaseToken} from '../src/google';
import {ConflictError,HttpError} from '../src/types';
import type {Dependencies,Env,FirebaseIdentity,Mutation,ProviderIdentity,Store,StoredDocument} from '../src/types';
class MemoryStore implements Store {
 values=new Map<string,StoredDocument<Record<string,unknown>>>();sequence=0;
 async get<T=Record<string,unknown>>(path:string){return structuredClone(this.values.get(path) ?? null) as StoredDocument<T>|null;}
 async commit(writes:Mutation[]){for(const w of writes){const old=this.values.get(w.path);if(w.createOnly&&old || w.version&&old?.version!==w.version)throw new ConflictError();}for(const w of writes){if(w.verify)continue;if(w.remove)this.values.delete(w.path);else this.values.set(w.path,{data:structuredClone(w.data ?? {}),version:String(++this.sequence)});}}
 async seed(path:string,data:Record<string,unknown>){await this.commit([{path,data}]);}
}
const origin='https://app.test',verifier='v'.repeat(43);
const env:Env={FIREBASE_PROJECT_ID:'demo-moim',FIREBASE_CLIENT_EMAIL:'worker@example.com',FIREBASE_PRIVATE_KEY:'test-key',STATE_SECRET:'A'.repeat(43),TOKEN_ENCRYPTION_KEY:'B'.repeat(43),ALLOWED_ORIGINS:origin,AUTH_BASE_URL:'https://auth.test',KAKAO_REST_API_KEY:'kakao-id',KAKAO_CLIENT_SECRET:'kakao-secret',NAVER_CLIENT_ID:'naver-id',NAVER_CLIENT_SECRET:'naver-secret',KAKAO_CALENDAR_ENABLED:'true'};
let store:MemoryStore,now:number,identity:ProviderIdentity,users:Map<string,FirebaseIdentity>,deps:Dependencies,app:ReturnType<typeof createApp>;
let fixtureIp=0;const req=(path:string,options:RequestInit={})=>new Request(`https://auth.test${path}`,{...options,headers:{'CF-Connecting-IP':`192.0.2.${fixtureIp}`,...Object.fromEntries(new Headers(options.headers).entries())}});
const post=(path:string,value:unknown,token?:string)=>req(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(value)});
async function begin(intent='signin',token='valid'){const challenge=await sha256(verifier);const r=intent==='link'?await app.fetch(post('/oauth/kakao/link/start',{challenge,returnOrigin:origin},token)):await app.fetch(req(`/oauth/kakao/start?challenge=${challenge}&returnOrigin=${encodeURIComponent(origin)}`));const location=intent==='link'?(await r.json() as any).authorizationUrl:r.headers.get('Location')!;return {state:new URL(location).searchParams.get('state')!,location};}
async function callback(state:string){const response=await app.fetch(req(`/oauth/kakao/callback?state=${state}&code=provider-code`));return {response,url:new URL(response.headers.get('Location')!)};}
async function code(intent='signin'){return (await callback((await begin(intent)).state)).url.searchParams.get('code')!;}
beforeEach(async()=>{fixtureIp++;store=new MemoryStore();now=Date.now();identity={subject:'subject-1',name:'같은 이름',email:'same@example.com',accessToken:'sensitive-access',refreshToken:'sensitive-refresh',expiresAt:now+3600000,scopes:['talk_calendar']};users=new Map([['google-user',{uid:'google-user',email:'same@example.com',providers:['google.com']}],['other-user',{uid:'other-user'}]]);deps={store,now:()=>now,verifyIdToken:async token=>{if(token==='valid')return users.get('google-user')!;if(token==='other')return users.get('other-user')!;throw new HttpError(401,'invalid_firebase_token');},lookupUser:async uid=>users.get(uid) ?? null,createUser:async(uid,name)=>{users.set(uid,{uid,name});},customToken:async uid=>`sensitive-custom-${uid}`,providerExchange:async()=>({...identity}),calendarCall:vi.fn(async()=> 'external-1'),refreshKakao:vi.fn(async()=>({accessToken:'new-access',expiresAt:now+3600000}))};app=createApp(env,deps);await store.seed('members/google-user',{id:'google-user',name:'기존 이름',role:'leader',status:'active',canCreatePoll:true});await store.seed('profiles/google-user',{id:'google-user',phone:'private-phone',area:'private-area'});});
describe('OAuth security boundaries',()=>{
 it('prefills provided private details and preserves saved information on repeat login',async()=>{
  identity={...identity,phone:'+82 10-1234-5678',birthday:'02-20'};
  const first=await (await app.fetch(post('/oauth/exchange',{code:await code(),verifier}))).json() as any;
  const profilePath=`profiles/${first.uid}`,memberPath=`members/${first.uid}`;
  expect((await store.get(profilePath))!.data).toEqual({id:first.uid,phone:'010-1234-5678',area:'',birthday:'02-20'});
  expect((await store.get(memberPath))!.data.birthday).toBeUndefined();
  await store.seed(profilePath,{id:first.uid,phone:'010-5555-5555',area:'서울 중랑구',birthday:'03-04',theme:'dark'});
  await store.seed(memberPath,{...(await store.get(memberPath))!.data,name:'직접 입력한 이름',status:'active',role:'treasurer'});
  await app.fetch(post('/oauth/exchange',{code:await code(),verifier}));
  expect((await store.get(profilePath))!.data).toEqual({id:first.uid,phone:'010-5555-5555',area:'서울 중랑구',birthday:'03-04',theme:'dark'});
  expect((await store.get(memberPath))!.data).toMatchObject({name:'직접 입력한 이름',status:'active',role:'treasurer'});
 });
 it('fills blanks when a returning member grants additional details without changing their saved birthday',async()=>{
  const first=await (await app.fetch(post('/oauth/exchange',{code:await code(),verifier}))).json() as any;
  const memberPath=`members/${first.uid}`,profilePath=`profiles/${first.uid}`;
  await store.seed(memberPath,{...(await store.get(memberPath))!.data,birthday:'03-04'});
  await store.seed(profilePath,{id:first.uid,phone:'',area:'',language:'en'});
  identity={...identity,phone:'010-1234-5678',birthday:'02-20'};
  await app.fetch(post('/oauth/exchange',{code:await code(),verifier}));
  expect((await store.get(profilePath))!.data).toEqual({id:first.uid,phone:'010-1234-5678',area:'',language:'en',birthday:'03-04'});
 });
 it('returns only public config booleans and disables missing provider secrets',async()=>{expect(await (await app.fetch(req('/config'))).json()).toEqual({providers:{kakao:true,naver:true},calendar:{kakao:true},notifications:{sms:false},places:{naver:false}});const off=createApp({...env,NAVER_CLIENT_SECRET:''},deps);expect((await (await off.fetch(req('/config'))).json() as any).providers.naver).toBe(false);});
 it('rejects foreign origins and arbitrary return destinations',async()=>{expect((await app.fetch(req(`/oauth/kakao/start?challenge=${await sha256(verifier)}&returnOrigin=https://evil.test`))).status).toBe(403);expect((await app.fetch(req('/config',{headers:{Origin:'https://evil.test'}}))).status).toBe(403);expect(store.values.size).toBe(2);expect((await app.fetch(post('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:origin+'/path'},'valid'))).status).toBe(403);});
 it('consumes state once and redirects an opaque code without any identity tokens',async()=>{const start=await begin();expect(start.location).not.toContain('kakao-secret');const result=await callback(start.state);expect(result.url.origin).toBe(origin);expect(result.url.pathname).toBe('/auth/callback');expect(result.url.searchParams.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/);expect(result.url.href).not.toMatch(/sensitive|firebaseCustomToken|access_token/);expect((await app.fetch(req(`/oauth/kakao/callback?state=${start.state}&code=replay`))).status).toBe(400);expect(users.size).toBe(2);});
 it('expires state after ten minutes and exchange after sixty seconds',async()=>{const start=await begin();now+=600001;expect((await app.fetch(req(`/oauth/kakao/callback?state=${start.state}&code=unused`))).status).toBe(400);now=Date.now();const value=await code();now+=60001;expect((await app.fetch(post('/oauth/exchange',{code:value,verifier}))).status).toBe(400);});
 it('checks the verifier before consuming the code',async()=>{const value=await code();expect((await app.fetch(post('/oauth/exchange',{code:value,verifier:'w'.repeat(43)}))).status).toBe(400);expect((await app.fetch(post('/oauth/exchange',{code:value,verifier}))).status).toBe(200);});
 it('allows only one concurrent exchange and never merges matching names or emails',async()=>{const value=await code();const responses=await Promise.all([app.fetch(post('/oauth/exchange',{code:value,verifier})),app.fetch(post('/oauth/exchange',{code:value,verifier}))]);expect(responses.map(r=>r.status).sort()).toEqual([200,409]);const data=await responses.find(r=>r.status===200)!.json() as any;expect(data.uid).not.toBe('google-user');expect(data.provider).toBe('kakao');expect(data.firebaseCustomToken).toContain(data.uid);expect((await store.get(`members/${data.uid}`))!.data).toMatchObject({status:'pending',role:'member',canCreatePoll:false});expect((await store.get(`profiles/${data.uid}`))!.data).toEqual({id:data.uid,phone:'',area:''});});
 it('repairs a missing provider name after a later sign-in without changing membership or saved profiles',async()=>{
  identity.name='새 멤버';const first=await (await app.fetch(post('/oauth/exchange',{code:await code(),verifier}))).json() as any;
  const path=`members/${first.uid}`,profilePath=`profiles/${first.uid}`;
  await store.seed(path,{...(await store.get(path))!.data,status:'active',role:'treasurer',name:'새 멤버'});
  await store.seed(profilePath,{id:first.uid,phone:'private-phone',area:'private-area'});
  identity.name='박성진';expect((await app.fetch(post('/oauth/exchange',{code:await code(),verifier}))).status).toBe(200);
  expect((await store.get(path))!.data).toMatchObject({name:'박성진',role:'treasurer',status:'active'});
  expect((await store.get(profilePath))!.data).toEqual({id:first.uid,phone:'private-phone',area:'private-area'});
  identity.name='나중 별명';await app.fetch(post('/oauth/exchange',{code:await code(),verifier}));
  expect((await store.get(path))!.data.name).toBe('박성진');
 });
 it('requires the same verified Firebase UID to finish an explicit link',async()=>{const value=await code('link');expect((await app.fetch(post('/oauth/exchange',{code:value,verifier}))).status).toBe(401);expect((await app.fetch(post('/oauth/exchange',{code:value,verifier},'other'))).status).toBe(403);expect(await (await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'))).json()).toEqual({uid:'google-user',intent:'link',provider:'kakao',linked:true});expect((await store.get('members/google-user'))!.data).toMatchObject({role:'leader',name:'기존 이름',canCreatePoll:true});expect((await store.get('profiles/google-user'))!.data.phone).toBe('private-phone');expect(await (await app.fetch(req('/account/providers',{headers:{Authorization:'Bearer valid'}}))).json()).toEqual({google:true,kakao:true,naver:false,calendar:{kakao:true,available:true,automatic:false}});});
 it('refuses provider-subject ownership conflicts instead of silently merging accounts',async()=>{const first=await code();await app.fetch(post('/oauth/exchange',{code:first,verifier}));const linked=await code('link');const response=await app.fetch(post('/oauth/exchange',{code:linked,verifier},'valid'));expect(response.status).toBe(409);expect(await response.json()).toEqual({error:'provider_already_linked'});expect(await store.get('authAccounts/google-user')).toBeNull();});
 it('does not recreate a deleted linked Firebase account or restore its old authority',async()=>{const value=await code('link');await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'));users.delete('google-user');const signin=await code();const response=await app.fetch(post('/oauth/exchange',{code:signin,verifier}));expect(response.status).toBe(403);expect(await response.json()).toEqual({error:'firebase_account_deleted'});expect(users.has('google-user')).toBe(false);expect((await store.get('members/google-user'))!.data.role).toBe('leader');});
 it('throttles public starts before database writes with a bounded per-isolate counter',async()=>{for(let i=0;i<30;i++)expect((await app.fetch(req(`/oauth/kakao/start?challenge=${await sha256(verifier)}&returnOrigin=${encodeURIComponent(origin)}`))).status).toBe(302);const before=store.values.size;expect((await app.fetch(req(`/oauth/kakao/start?challenge=${await sha256(verifier)}&returnOrigin=${encodeURIComponent(origin)}`))).status).toBe(429);expect(store.values.size).toBe(before);now+=60001;expect((await app.fetch(req(`/oauth/kakao/start?challenge=${await sha256(verifier)}&returnOrigin=${encodeURIComponent(origin)}`))).status).toBe(302);});
 it('encrypts provider secrets and authenticates the user-bound encryption context',async()=>{const value=await code('link');await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'));const serialized=JSON.stringify([...store.values]);expect(serialized).not.toMatch(/sensitive-access|sensitive-refresh|sensitive-custom/);const record=(await store.get<any>('authProviderTokens/google-user-kakao'))!.data;expect(await decrypt(record.encrypted,env.TOKEN_ENCRYPTION_KEY!,'authProviderTokens/google-user-kakao')).toMatchObject({accessToken:'sensitive-access'});await expect(decrypt(record.encrypted,env.TOKEN_ENCRYPTION_KEY!,'other-user')).rejects.toThrow('token_decryption_failed');});
 it('blocks forged or disabled Firebase principals before linking',async()=>{expect((await app.fetch(post('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:origin},'forged'))).status).toBe(401);users.set('google-user',{uid:'google-user',disabled:true});expect((await app.fetch(post('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:origin},'valid'))).status).toBe(401);});
});
describe('explicit calendar consent',()=>{
 it('keeps ordinary sign-in and account linking free of calendar scope',async()=>{
  for(const intent of ['signin','link'])expect(new URL((await begin(intent)).location).searchParams.has('scope')).toBe(false);
  const response=await app.fetch(post('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:origin,calendar:true},'valid'));
  expect(response.status).toBe(200);expect(new URL((await response.json() as any).authorizationUrl).searchParams.get('scope')).toBe('talk_calendar');
 });
 it('persists automatic consent only after the matching authenticated OAuth exchange',async()=>{
  const response=await app.fetch(post('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:origin,calendar:true,automatic:true,eventId:'e1'},'valid'));
  const state=new URL((await response.json() as any).authorizationUrl).searchParams.get('state')!;
  expect(await store.get('authCalendarSettings/google-user')).toBeNull();
  const result=await callback(state);const code=result.url.searchParams.get('code');
  expect((await app.fetch(post('/oauth/exchange',{code,verifier},'valid'))).status).toBe(200);
  expect((await store.get('authCalendarSettings/google-user'))?.data.enabled).toBe(true);
  expect((await store.get('calendarSyncRequests/e1_google-user'))?.data).toMatchObject({eventId:'e1',requestedBy:'google-user',status:'pending'});
  expect(deps.calendarCall).not.toHaveBeenCalled();
 });
 it('rejects disabled, unapproved and malformed calendar consent requests before storing a state',async()=>{
  const value={challenge:await sha256(verifier),returnOrigin:origin,calendar:true};const before=store.values.size;
  expect((await app.fetch(post('/oauth/naver/link/start',value,'valid'))).status).toBe(400);
  expect((await app.fetch(post('/oauth/kakao/link/start',{...value,calendar:'true'},'valid'))).status).toBe(400);
  expect((await createApp({...env,KAKAO_CALENDAR_ENABLED:'false'},deps).fetch(post('/oauth/kakao/link/start',value,'valid'))).status).toBe(503);
  await store.seed('members/google-user',{status:'pending'});
  expect((await app.fetch(post('/oauth/kakao/link/start',value,'valid'))).status).toBe(403);expect(store.values.size).toBe(before);
 });
 it('limits calendar testing to configured users without restricting normal login or leaking the test list',async()=>{
  app=createApp({...env,KAKAO_CALENDAR_TEST_UIDS:'google-user'},deps);
  const owner=await (await app.fetch(req('/account/providers',{headers:{Authorization:'Bearer valid'}}))).json() as any;
  const other=await (await app.fetch(req('/account/providers',{headers:{Authorization:'Bearer other'}}))).json() as any;
  expect(owner.calendar.available).toBe(true);expect(other.calendar.available).toBe(false);expect(JSON.stringify(other)).not.toContain('google-user');
  const value={challenge:await sha256(verifier),returnOrigin:origin,calendar:true};
  expect((await app.fetch(post('/oauth/kakao/link/start',value,'other'))).status).toBe(403);
  const add=await app.fetch(post('/calendar/kakao/events/e1/add',{},'other'));expect(add.status).toBe(403);expect(await add.json()).toEqual({error:'kakao_calendar_not_available'});expect(deps.calendarCall).not.toHaveBeenCalled();
  expect((await app.fetch(post('/oauth/kakao/link/start',{challenge:value.challenge,returnOrigin:origin},'other'))).status).toBe(200);
  const missing=createApp({...env,KAKAO_CALENDAR_TEST_ONLY:'true'},deps);expect((await (await missing.fetch(req('/account/providers',{headers:{Authorization:'Bearer valid'}}))).json() as any).calendar.available).toBe(false);
  const closed=createApp({...env,KAKAO_CALENDAR_TEST_UIDS:''},deps);expect((await (await closed.fetch(req('/account/providers',{headers:{Authorization:'Bearer valid'}}))).json() as any).calendar.available).toBe(false);
 });
});
describe('current-attendee calendar operations',()=>{
 it('requires attendance, adds only the caller event, suppresses repeats and updates its existing external ID',async()=>{const value=await code('link');await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'));await store.seed('events/e1',{title:'모임',date:'2026-11-01',start:'14:00',end:'16:00',location:'서울'});expect((await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'))).status).toBe(403);await store.seed('rsvps/e1_google-user',{status:'going'});expect((await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'))).status).toBe(200);const repeated=await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'));expect((await repeated.json() as any).alreadySynced).toBe(true);expect(deps.calendarCall).toHaveBeenCalledTimes(1);await store.seed('events/e1',{title:'모임 수정',date:'2026-11-01',start:'14:00',end:'16:00',location:'서울'});expect((await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'))).status).toBe(200);expect(deps.calendarCall).toHaveBeenLastCalledWith('sensitive-access','external-1',expect.not.objectContaining({attendees:expect.anything()}));});
 it('requires talk_calendar consent and never sends invitees',async()=>{identity.scopes=[];const value=await code('link');await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'));await store.seed('events/e1',{title:'모임'});await store.seed('rsvps/e1_google-user',{status:'going'});expect((await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'))).status).toBe(409);expect(deps.calendarCall).not.toHaveBeenCalled();});
});
it('verifies Firebase JWT signature, issuer and audience rather than trusting its decoded payload',async()=>{const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);const pub=await crypto.subtle.exportKey('jwk',pair.publicKey);const head=base64url(bytes(JSON.stringify({alg:'RS256',kid:'test-key'})));const time=Math.floor(Date.now()/1000);const claims={aud:'demo-moim',iss:'https://securetoken.google.com/demo-moim',sub:'verified-user',iat:time,auth_time:time,exp:time+3600};const payload=base64url(bytes(JSON.stringify(claims)));const text=`${head}.${payload}`;const signature=base64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,bytes(text)));const mock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({keys:[{...pub,kid:'test-key'}]})));try{expect((await verifyFirebaseToken(`${text}.${signature}`,env)).uid).toBe('verified-user');const bad=base64url(bytes(JSON.stringify({...claims,aud:'another-project'})));await expect(verifyFirebaseToken(`${head}.${bad}.${signature}`,env)).rejects.toThrow('invalid_firebase_token');await expect(verifyFirebaseToken(`${text}.`+'A'.repeat(342),env)).rejects.toThrow('invalid_firebase_token');}finally{mock.mockRestore();}});

it('rejects malformed JWT objects, claim types and signature encoding as authentication errors before key lookup',async()=>{
 const time=Math.floor(Date.now()/1000),header={alg:'RS256',kid:'malformed-claims-key'};
 const claims={aud:env.FIREBASE_PROJECT_ID,iss:`https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,sub:'valid-user',iat:time,auth_time:time,exp:time+3600};
 const encode=(value:unknown)=>base64url(bytes(JSON.stringify(value)));
 const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Must reject before network access'));
 try {
  const tokens=[`${encode(null)}.${encode(claims)}.AA`,`${encode([])}.${encode(claims)}.AA`,`${encode(header)}.${encode(null)}.AA`,`${encode(header)}.${encode([])}.AA`,`${encode(header)}.${encode({...claims,sub:123})}.AA`,`${encode({...header,kid:{}})}.${encode(claims)}.AA`,`${encode(header)}.${encode(claims)}.$`];
  const infinite=JSON.stringify(claims).replace(`"exp":${claims.exp}`,'"exp":1e999');tokens.push(`${encode(header)}.${base64url(bytes(infinite))}.AA`);
  for(const token of tokens)await expect(verifyFirebaseToken(token,env)).rejects.toMatchObject({status:401,code:'invalid_firebase_token'});
  expect(fetch).not.toHaveBeenCalled();
 }finally{fetch.mockRestore();}
});

it('does not run concurrent calendar updates even when an external event ID is known',async()=>{
 const value=await code('link');await app.fetch(post('/oauth/exchange',{code:value,verifier},'valid'));await store.seed('events/e1',{title:'처음',date:'2026-11-01',start:'14:00',end:'16:00',location:'서울'});await store.seed('rsvps/e1_google-user',{status:'going'});await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'));await store.seed('events/e1',{title:'수정',date:'2026-11-01',start:'14:00',end:'16:00',location:'서울'});
 let finish:(value:string)=>void=()=>{};deps.calendarCall=vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;}));const pending=app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'));for(let i=0;i<30&&!([...store.values].some(([key,value])=>key.startsWith('authCalendarLinks/')&&value.data.status==='processing'));i++)await new Promise(resolve=>setTimeout(resolve,0));const second=await app.fetch(post('/calendar/kakao/events/e1/add',{},'valid'));expect(second.status).toBe(409);expect(await second.json()).toEqual({error:'calendar_sync_in_progress'});finish('external-1');expect((await pending).status).toBe(200);
});
it('refreshes a rejected access token once and does not duplicate a verified Talk Calendar entry', async () => {
 const value = await code('link');
 await app.fetch(post('/oauth/exchange', { code: value, verifier }, 'valid'));
 await store.seed('events/e1', { title:'모임', date:'2026-12-13', start:'13:00', end:'15:00', location:'서울' });
 await store.seed('rsvps/e1_google-user', { status:'going' });
 const status = (token = 'valid') => app.fetch(req('/calendar/kakao/events/e1/status', { headers: { Authorization: `Bearer ${token}` } }));
 expect(await (await status()).json()).toEqual({ state:'not_added' });
 expect((await status('other')).status).toBe(403);
 deps.calendarCall = vi.fn().mockRejectedValueOnce(new HttpError(401, 'kakao_reconnect_required')).mockResolvedValue('external-1');
 expect((await app.fetch(post('/calendar/kakao/events/e1/add', {}, 'valid'))).status).toBe(200);
 expect(deps.refreshKakao).toHaveBeenCalledTimes(1);
 expect(deps.calendarCall).toHaveBeenLastCalledWith('new-access', null, expect.any(Object));
 expect(await (await status()).json()).toEqual({ state:'synced' });

 deps.calendarExists = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
 const repeated = await app.fetch(post('/calendar/kakao/events/e1/add', {}, 'valid'));
 expect(await repeated.json()).toMatchObject({ alreadySynced: true });
 expect(deps.calendarCall).toHaveBeenCalledTimes(2);
 expect((await app.fetch(post('/calendar/kakao/events/e1/add', {}, 'valid'))).status).toBe(200);
 expect(deps.calendarCall).toHaveBeenCalledTimes(3);
 expect(deps.calendarCall).toHaveBeenLastCalledWith('new-access', null, expect.any(Object));
});
it('ordinary Kakao sign-in preserves the existing calendar grant', async () => {
 const link = await code('link');
 await app.fetch(post('/oauth/exchange', { code: link, verifier }, 'valid'));
 identity = { ...identity, scopes: [], accessToken: 'new-login-without-calendar' };
 const signin = await code();
 expect((await app.fetch(post('/oauth/exchange', { code: signin, verifier }))).status).toBe(200);
 const response = await app.fetch(req('/account/providers', { headers: { Authorization:'Bearer valid' } }));
 expect(await response.json()).toMatchObject({ calendar:{ kakao:true } });
});

it('uses the Naver OAuth callback and returns a separate Firebase principal',async()=>{const challenge=await sha256(verifier);const start=await app.fetch(req(`/oauth/naver/start?challenge=${challenge}&returnOrigin=${encodeURIComponent(origin)}`));const location=new URL(start.headers.get('Location')!);expect(location.origin).toBe('https://nid.naver.com');const callback=await app.fetch(req(`/oauth/naver/callback?state=${location.searchParams.get('state')}&code=naver-code`));const value=new URL(callback.headers.get('Location')!).searchParams.get('code');const result=await app.fetch(post('/oauth/exchange',{code:value,verifier}));const payload=await result.json() as any;expect(payload.provider).toBe('naver');expect(payload.uid).toMatch(/^oauth_naver_/);expect((await store.get(`members/${payload.uid}`))!.data.status).toBe('pending');});
it('signs a Firebase custom JWT with RS256, the expected audience and one-hour lifetime',async()=>{const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);let binary='';for(const value of new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey)))binary+=String.fromCharCode(value);const pem=`-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;const jwt=await customToken({...env,FIREBASE_PRIVATE_KEY:pem},'custom-user');const [head,payload,signature]=jwt.split('.');const claims=JSON.parse(atob(payload.replace(/-/g,'+').replace(/_/g,'/')));expect(claims.uid).toBe('custom-user');expect(claims.aud).toBe('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit');expect(claims.exp-claims.iat).toBe(3600);expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pair.publicKey,Uint8Array.from(atob(signature.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)),bytes(`${head}.${payload}`))).toBe(true);});

describe('native iOS OAuth boundaries',()=>{
 const native='capacitor://localhost';
 const nativePost=(path:string,value:unknown,token?:string)=>req(path,{method:'POST',headers:{Origin:native,'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(value)});
 it('requires explicit native-origin permission and rejects alternative custom schemes or paths',async()=>{
  const challenge=await sha256(verifier);
  expect((await app.fetch(req(`/oauth/kakao/start?challenge=${challenge}&returnOrigin=${encodeURIComponent(native)}`))).status).toBe(403);
  app=createApp({...env,ALLOWED_ORIGINS:`${origin},${native}`},deps);
  for(const unsafe of ['capacitor://localhost/','capacitor://evil.test','moim://localhost','null'])expect([400,403]).toContain((await app.fetch(req(`/oauth/kakao/start?challenge=${challenge}&returnOrigin=${encodeURIComponent(unsafe)}`))).status);
  const options=await app.fetch(req('/account/providers',{method:'OPTIONS',headers:{Origin:native}}));expect(options.status).toBe(204);expect(options.headers.get('Access-Control-Allow-Origin')).toBe(native);
 });
 it('returns only a one-use exchange code to the fixed app callback and preserves PKCE and Origin binding',async()=>{
  app=createApp({...env,ALLOWED_ORIGINS:`${origin},${native}`},deps);
  const start=await app.fetch(req(`/oauth/kakao/start?challenge=${await sha256(verifier)}&returnOrigin=${encodeURIComponent(native)}`));expect(start.status).toBe(302);
  const state=new URL(start.headers.get('Location')!).searchParams.get('state')!;const result=await callback(state);expect(result.url.protocol).toBe('moim:');expect(result.url.hostname).toBe('auth');expect(result.url.pathname).toBe('/callback');expect(result.url.searchParams.has('firebaseCustomToken')).toBe(false);expect(result.url.searchParams.has('access_token')).toBe(false);
  const value=result.url.searchParams.get('code')!;
  expect((await app.fetch(post('/oauth/exchange',{code:value,verifier}))).status).toBe(403);
  const wrongProof=await app.fetch(nativePost('/oauth/exchange',{code:value,verifier:'x'.repeat(43)}));expect(wrongProof.status).toBe(400);
  const response=await app.fetch(nativePost('/oauth/exchange',{code:value,verifier}));expect(response.status).toBe(200);expect(response.headers.get('Access-Control-Allow-Origin')).toBe(native);
  expect(await response.json()).toMatchObject({provider:'kakao',intent:'signin'});const reused=await app.fetch(nativePost('/oauth/exchange',{code:value,verifier}));expect(reused.status).toBe(400);expect(await reused.json()).toEqual({error:'expired_exchange'});
 });
 it('links the native provider only after checking the original Firebase account',async()=>{
  app=createApp({...env,ALLOWED_ORIGINS:`${origin},${native}`},deps);
  const start=await app.fetch(nativePost('/oauth/kakao/link/start',{challenge:await sha256(verifier),returnOrigin:native},'valid'));expect(start.status).toBe(200);const data=await start.json() as {authorizationUrl:string};
  const state=new URL(data.authorizationUrl).searchParams.get('state')!;const value=(await callback(state)).url.searchParams.get('code')!;
  expect((await app.fetch(nativePost('/oauth/exchange',{code:value,verifier},'other'))).status).toBe(403);
  const response=await app.fetch(nativePost('/oauth/exchange',{code:value,verifier},'valid'));expect(await response.json()).toEqual({uid:'google-user',provider:'kakao',intent:'link',linked:true});
  expect((await store.get('members/google-user'))?.data.name).toBe('기존 이름');
 });
});
