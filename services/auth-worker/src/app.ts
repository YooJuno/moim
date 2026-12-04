import {calendarPayload,createCalendarSyncService} from './calendar-sync';
import {memberDisplayName,needsMemberName} from '../../../shared/member-name';
import {missingRegistrationFields,registrationPrefill,validSignupBirthday} from '../../../shared/registration-fields';
import {calendarAllowed} from './calendar-access';
import {decrypt,encrypt,keyedId,randomToken,sha256} from './crypto';
import {authorizationUrl,providerEnabled} from './providers';
import {ConflictError,HttpError} from './types';
import {createSmsService,smsConfigured} from './sms';
import {naverSearchConfigured,searchNaverPlaces,validatePlaceQuery} from './naver-places';
import {createTelemetryService,telemetryRoute} from './telemetry';
import {parseTelemetryRequest} from './telemetry-schema';
import {parseJsonBody as body} from './json-body';
import type {Dependencies,Env,Intent,Mutation,Provider,ProviderIdentity,StoredDocument} from './types';

interface State {provider:Provider;intent:Intent;challenge:string;returnOrigin:string;uid?:string;expiresAt:number;calendarRequested?:boolean;calendarAutomatic?:boolean;calendarEventId?:string}
interface Exchange extends State {encrypted:Awaited<ReturnType<typeof encrypt>>}
interface Subject {uid:string;provider:Provider;subjectHash:string;createdAt:string;provisioning?:boolean}
interface Links {kakao?:string;naver?:string;updatedAt?:string}
interface TokenData {accessToken:string;refreshToken?:string;expiresAt:number;scopes:string[]}
interface TokenRecord {encrypted:Awaited<ReturnType<typeof encrypt>>;updatedAt:string}
interface CalendarLink {uid:string;eventId:string;kakaoEventId?:string;signature?:string;status:'processing'|'synced'|'failed'|'deleted';lastError?:string;operation?:string;updatedAt:string}
const throttleBuckets=new Map<string,{start:number;count:number}>();
function throttle(request:Request,category:string,now:number){const key=`${category}:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;const limit=category==='start'?30:60;const current=throttleBuckets.get(key);if(!current || now-current.start>=60000){if(throttleBuckets.size>=2000){for(const [id,bucket] of throttleBuckets)if(now-bucket.start>=60000)throttleBuckets.delete(id);if(throttleBuckets.size>=2000)throttleBuckets.delete(throttleBuckets.keys().next().value!);}throttleBuckets.set(key,{start:now,count:1});return;}if(current.count>=limit)throw new HttpError(429,'rate_limited');current.count++;}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
function origins(env:Env){return env.ALLOWED_ORIGINS.split(',').map(v=>v.trim()).filter(Boolean);}
function allowedOrigin(value:unknown,env:Env):string {if(typeof value!=='string')throw new HttpError(400,'invalid_return_origin');if(value==='capacitor://localhost' && origins(env).includes(value))return value;let url:URL;try{url=new URL(value);}catch{throw new HttpError(400,'invalid_return_origin');}if(value!==url.origin || !origins(env).includes(url.origin) || (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))))throw new HttpError(403,'origin_not_allowed');return url.origin;}
function ready(env:Env){if(!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY || !env.STATE_SECRET || !env.TOKEN_ENCRYPTION_KEY || !env.AUTH_BASE_URL)return false;try{allowedWorkerOrigin(env.AUTH_BASE_URL);return /^[A-Za-z0-9_-]{43}$/.test(env.STATE_SECRET) && /^[A-Za-z0-9_-]{43}$/.test(env.TOKEN_ENCRYPTION_KEY);}catch{return false;}}
function allowedWorkerOrigin(value:string){const url=new URL(value);if(value!==url.origin || (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))))throw new HttpError(503,'invalid_worker_origin');return url.origin;}
function providerFrom(value:string):Provider {if(value!=='kakao' && value!=='naver')throw new HttpError(404,'unknown_provider');return value;}
function challengeFrom(value:unknown){if(typeof value!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(value))throw new HttpError(400,'invalid_challenge');return value;}
function authToken(request:Request){const value=request.headers.get('Authorization');if(!value?.startsWith('Bearer ') || value.length>16400)throw new HttpError(401,'firebase_auth_required');return value.slice(7);}
function uidPath(uid:string){if(!/^[A-Za-z0-9:_-]{1,128}$/.test(uid))throw new HttpError(401,'invalid_firebase_uid');return uid;}
function updated<T extends object>(path:string,data:T,current:StoredDocument<unknown>|null):Mutation {return {path,data:data as Record<string,unknown>,...(current ? {version:current.version}:{createOnly:true})};}
async function consume<T>(path:string,current:StoredDocument<T>,deps:Dependencies){try{await deps.store.commit([{path,remove:true,version:current.version}]);}catch(error){if(error instanceof ConflictError)throw new HttpError(409,'already_consumed');throw error;}}
async function verified(request:Request,deps:Dependencies){const identity=await deps.verifyIdToken(authToken(request));uidPath(identity.uid);const current=await deps.lookupUser(identity.uid);if(!current || current.disabled || (current.validSince && identity.authTime!==undefined && identity.authTime<current.validSince))throw new HttpError(401,'firebase_account_unavailable');return identity;}
async function ensureMember(uid:string,identity:ProviderIdentity,deps:Dependencies){
 for(let attempt=0;attempt<3;attempt++){
  const member=await deps.store.get(`members/${uid}`),profile=await deps.store.get(`profiles/${uid}`);
  if(member?.data.removedAt)return;
  const now=new Date(deps.now()).toISOString(),writes:Mutation[]=[];
  if(!member)writes.push({path:`members/${uid}`,createOnly:true,data:{id:uid,name:memberDisplayName(identity.name),email:identity.email,role:'member',status:'pending',canCreatePoll:false,joinedAt:now}});
  else if(needsMemberName(member.data.name)&&!needsMemberName(identity.name))writes.push(updated(`members/${uid}`,{...member.data,name:memberDisplayName(identity.name)},member));
  const savedBirthday=typeof member?.data.birthday==='string'&&validSignupBirthday(member.data.birthday)?member.data.birthday:undefined;
  const prefill=registrationPrefill(identity.phone,savedBirthday??identity.birthday);
  if(!profile)writes.push({path:`profiles/${uid}`,createOnly:true,data:{id:uid,phone:'',area:'',...prefill}});
  else {
   const missing=missingRegistrationFields(profile.data,prefill);
   if(Object.keys(missing).length)writes.push(updated(`profiles/${uid}`,{...profile.data,...missing},profile));
  }
  if(!writes.length)return;
  try{await deps.store.commit(writes);return;}catch(error){if(!(error instanceof ConflictError)||attempt===2)throw error;}
 }
}
async function bindIdentity(provider:Provider,identity:ProviderIdentity,intent:Intent,targetUid:string|undefined,deps:Dependencies){
 const hash=await sha256(`${provider}\u0000${identity.subject}`);const mappingPath=`authProviderSubjects/${hash}`;
 for(let attempt=0;attempt<4;attempt++){
  const mapping=await deps.store.get<Subject>(mappingPath);const uid=uidPath(intent==='link' ? targetUid! : mapping?.data.uid ?? `oauth_${provider}_${hash.slice(0,48)}`);
  if(mapping && mapping.data.uid!==uid)throw new HttpError(409,'provider_already_linked');
  const account=await deps.store.get<Links>(`authAccounts/${uid}`);if(account?.data[provider] && account.data[provider]!==hash)throw new HttpError(409,'account_provider_conflict');
  const priorUser=intent==='signin' ? await deps.lookupUser(uid):null;
  if(intent==='signin' && mapping && !priorUser){const member=await deps.store.get(`members/${uid}`);if(!mapping.data.provisioning || !uid.startsWith(`oauth_${provider}_`) || (member && (member.data.status!=='pending' || member.data.role!=='member' || member.data.canCreatePoll!==false)))throw new HttpError(403,'firebase_account_deleted');}
  if(intent==='signin' && !mapping && priorUser)throw new HttpError(409,'identity_uid_conflict');
  if(priorUser?.disabled)throw new HttpError(403,'firebase_account_disabled');
  const writes:Mutation[]=[updated(`authAccounts/${uid}`,{...account?.data,[provider]:hash,updatedAt:new Date(deps.now()).toISOString()},account)];
  if(!mapping)writes.push({path:mappingPath,createOnly:true,data:{uid,provider,subjectHash:hash,createdAt:new Date(deps.now()).toISOString(),provisioning:intent==='signin'}});
  try{await deps.store.commit(writes);}catch(error){if(error instanceof ConflictError && attempt<3)continue;throw error;}
  if(intent==='signin'){
   const user=await deps.lookupUser(uid);if(user?.disabled)throw new HttpError(403,'firebase_account_disabled');if(!user)await deps.createUser(uid,identity.name);await ensureMember(uid,identity,deps);
   for(let finalize=0;finalize<3;finalize++){const current=await deps.store.get<Subject>(mappingPath);if(!current?.data.provisioning)break;try{await deps.store.commit([updated(mappingPath,{...current.data,provisioning:false},current)]);break;}catch(error){if(!(error instanceof ConflictError)||finalize===2)throw error;}}
  }
  return uid;
 }
 throw new HttpError(503,'account_link_busy');
}
async function storeKakaoTokens(uid:string,identity:ProviderIdentity,env:Env,deps:Dependencies,calendarRequested=false){const path=`authProviderTokens/${uid}-kakao`;for(let attempt=0;attempt<3;attempt++){const old=await deps.store.get<TokenRecord>(path);let previous:TokenData|undefined;if(old)previous=await decrypt<TokenData>(old.data.encrypted,env.TOKEN_ENCRYPTION_KEY!,path);if (!calendarRequested && previous?.scopes.includes('talk_calendar') && !identity.scopes.includes('talk_calendar')) return;const data:TokenData={accessToken:identity.accessToken,expiresAt:identity.expiresAt,scopes:identity.scopes,...((identity.refreshToken ?? previous?.refreshToken) ? {refreshToken:identity.refreshToken ?? previous?.refreshToken}:{})};const encrypted=await encrypt(data,env.TOKEN_ENCRYPTION_KEY!,path);try{await deps.store.commit([updated(path,{encrypted,updatedAt:new Date(deps.now()).toISOString()},old)]);return;}catch(error){if(!(error instanceof ConflictError) || attempt===2)throw error;}}}

export function createApp(env:Env,deps:Dependencies){
 const automaticCalendar=createCalendarSyncService(env,deps,request=>verified(request,deps));
 const sms=createSmsService(env,deps,request=>verified(request,deps));
 const telemetry=createTelemetryService(env,deps,request=>verified(request,deps));
 const queueTelemetry=(job:Promise<unknown>)=>{const safe=job.catch(()=>{});if(deps.waitUntil)deps.waitUntil(safe);else void safe;};
 const placeSearch=async(request:Request,url:URL)=>{
  const identity=await verified(request,deps);
  const member=await deps.store.get(`members/${identity.uid}`);
  if(!member || !['active','pending'].includes(String(member.data.status)))throw new HttpError(403,'readable_membership_required');
  const query=validatePlaceQuery(url.searchParams.get('q'));
  return json({places:await searchNaverPlaces(query,env)});
 };
 const callbackUri=(provider:Provider)=>`${allowedWorkerOrigin(env.AUTH_BASE_URL!)}/oauth/${provider}/callback`;
 const start=async(provider:Provider,intent:Intent,challenge:unknown,origin:unknown,uid?:string,calendar=false,automatic=false,eventId?:unknown)=>{
  if(!ready(env) || !providerEnabled(provider,env))throw new HttpError(503,'provider_not_configured');
  if(calendar){if(provider!=='kakao'||intent!=='link'||!uid)throw new HttpError(400,'invalid_calendar_request');if(env.KAKAO_CALENDAR_ENABLED!=='true')throw new HttpError(503,'kakao_calendar_not_configured');if(!calendarAllowed(env,uid))throw new HttpError(403,'kakao_calendar_not_available');const member=await deps.store.get(`members/${uid}`);if(member?.data.status!=='active')throw new HttpError(403,'active_membership_required');}
  if(automatic&&!calendar)throw new HttpError(400,'invalid_calendar_request');if(eventId!==undefined&&(!calendar||typeof eventId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId)))throw new HttpError(400,'invalid_calendar_request');
  const returnOrigin=allowedOrigin(origin,env);const state=randomToken();const key=await keyedId(`state:${state}`,env.STATE_SECRET!);const data:State={provider,intent,challenge:challengeFrom(challenge),returnOrigin,...(uid ? {uid}:{}),...(calendar?{calendarRequested:true}:{}),...(automatic?{calendarAutomatic:true}:{}),...(typeof eventId==='string'?{calendarEventId:eventId}:{}),expiresAt:deps.now()+600000};await deps.store.commit([{path:`authStates/${key}`,createOnly:true,data:{...data}}]);return authorizationUrl(provider,state,callbackUri(provider),env,calendar);
 };
 const callback=async(provider:Provider,url:URL)=>{
  if(!ready(env) || !providerEnabled(provider,env))throw new HttpError(503,'provider_not_configured');const nonce=url.searchParams.get('state');if(!nonce || !/^[A-Za-z0-9_-]{43}$/.test(nonce))throw new HttpError(400,'invalid_state');const path=`authStates/${await keyedId(`state:${nonce}`,env.STATE_SECRET!)}`;const state=await deps.store.get<State>(path);if(!state || state.data.provider!==provider || state.data.expiresAt<=deps.now())throw new HttpError(400,'invalid_or_expired_state');allowedOrigin(state.data.returnOrigin,env);
  const destination=state.data.returnOrigin==='capacitor://localhost' ? new URL('moim://auth/callback') : new URL('/auth/callback',state.data.returnOrigin);destination.searchParams.set('provider',provider);destination.searchParams.set('intent',state.data.intent);
  await consume(path,state,deps);
  try{if(url.searchParams.has('error'))throw new HttpError(400,'oauth_cancelled');const providerCode=url.searchParams.get('code');if(!providerCode || providerCode.length>4096)throw new HttpError(400,'provider_code_missing');const identity=await deps.providerExchange(provider,providerCode,nonce,callbackUri(provider));const code=randomToken(),id=await keyedId(`exchange:${code}`,env.STATE_SECRET!);const encrypted=await encrypt(identity,env.TOKEN_ENCRYPTION_KEY!,`authExchanges/${id}`);await deps.store.commit([{path:`authExchanges/${id}`,createOnly:true,data:{...state.data,encrypted,expiresAt:deps.now()+60000}}]);destination.searchParams.set('code',code);}catch(error){const code=error instanceof HttpError ? error.code:'oauth_failed';destination.searchParams.set('error',code);queueTelemetry(telemetry.recordServer(code,'/oauth/callback'));}
  return new Response(null,{status:302,headers:{Location:destination.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 };
 const exchange=async(request:Request)=>{
  if(!ready(env))throw new HttpError(503,'auth_not_configured');const value=await body(request);if(typeof value.code!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(value.code) || typeof value.verifier!=='string' || !/^[A-Za-z0-9_-]{43,128}$/.test(value.verifier))throw new HttpError(400,'invalid_exchange');const path=`authExchanges/${await keyedId(`exchange:${value.code}`,env.STATE_SECRET!)}`;const current=await deps.store.get<Exchange>(path);if(!current || current.data.expiresAt<=deps.now())throw new HttpError(400,'expired_exchange');if(request.headers.get('Origin')!==current.data.returnOrigin)throw new HttpError(403,'origin_mismatch');if(await sha256(value.verifier)!==current.data.challenge)throw new HttpError(400,'invalid_verifier');
  if(current.data.intent==='link'){const user=await verified(request,deps);if(user.uid!==current.data.uid)throw new HttpError(403,'link_user_mismatch');}
  await consume(path,current,deps);const identity=await decrypt<ProviderIdentity>(current.data.encrypted,env.TOKEN_ENCRYPTION_KEY!,path);const uid=await bindIdentity(current.data.provider,identity,current.data.intent,current.data.uid,deps);if(current.data.provider==='kakao'){await storeKakaoTokens(uid,identity,env,deps,current.data.calendarRequested);if (current.data.calendarRequested && !identity.scopes.includes('talk_calendar')) throw new HttpError(403,'kakao_calendar_consent_required');if(current.data.calendarAutomatic&&identity.scopes.includes('talk_calendar'))await automaticCalendar.setAutomatic(uid,true,current.data.calendarEventId);}
  if(current.data.intent==='link')return json({uid,intent:'link',provider:current.data.provider,linked:true});return json({uid,intent:'signin',provider:current.data.provider,firebaseCustomToken:await deps.customToken(uid)});
 };
 const accountProviders=async(request:Request)=>{const identity=await verified(request,deps);const user=await deps.lookupUser(identity.uid);const account=await deps.store.get<Links>(`authAccounts/${identity.uid}`);const automatic=await deps.store.get(`authCalendarSettings/${identity.uid}`);let calendar=false;if(calendarAllowed(env,identity.uid) && env.TOKEN_ENCRYPTION_KEY){const record=await deps.store.get<TokenRecord>(`authProviderTokens/${identity.uid}-kakao`);if(record){const token=await decrypt<TokenData>(record.data.encrypted,env.TOKEN_ENCRYPTION_KEY,`authProviderTokens/${identity.uid}-kakao`);calendar=token.scopes.includes('talk_calendar') && (token.expiresAt>deps.now() || !!token.refreshToken);}}return json({google:user?.providers?.includes('google.com') ?? false,kakao:!!account?.data.kakao,naver:!!account?.data.naver,calendar:{kakao:calendar,available:calendarAllowed(env,identity.uid),automatic:automatic?.data.enabled===true}});};
 const calendarContext = async (request: Request, eventId: string) => {
  if (env.KAKAO_CALENDAR_ENABLED !== 'true' || !ready(env)) throw new HttpError(503, 'kakao_calendar_not_configured');
  const { uid } = await verified(request, deps);
  if (!calendarAllowed(env, uid)) throw new HttpError(403, 'kakao_calendar_not_available');
  uidPath(eventId);
  const [member, rsvp, event] = await Promise.all([
   deps.store.get(`members/${uid}`), deps.store.get(`rsvps/${eventId}_${uid}`), deps.store.get(`events/${eventId}`),
  ]);
  if (member?.data.status !== 'active') throw new HttpError(403, 'active_membership_required');
  if (!event) throw new HttpError(404, 'calendar_event_not_found');
  const linkPath = `authCalendarLinks/${await sha256(`${uid}\u0000${eventId}`)}`;
  return { uid, member, event, rsvp, linkPath };
 };
 const calendarStatus = async (request: Request, eventId: string) => {
  const { uid, event, rsvp, linkPath } = await calendarContext(request, eventId);
  if (rsvp?.data.status !== 'going') return json({ state: 'not_attending' });
  const [link, queued] = await Promise.all([
   deps.store.get<CalendarLink>(linkPath), deps.store.get(`calendarSyncRequests/${eventId}_${uid}`),
  ]);
  let signature: string;
  try { signature = await sha256(JSON.stringify(calendarPayload(event.data))); }
  catch { return json({ state: 'invalid_time' }); }
  const data = link?.data;
  if (data?.status === 'processing') {
   if (deps.now() - Date.parse(data.updatedAt) < 60000) return json({ state: 'pending' });
   return json({ state: data.kakaoEventId ? 'changed' : 'attention' });
  }
  if (data?.lastError) {
   return json({ state: ['kakao_calendar_consent_required','kakao_reconnect_required'].includes(data.lastError) ? 'reconnect' : 'failed' });
  }
  if (data?.status === 'synced' && data.kakaoEventId)
   return json({ state: data.signature === signature ? 'synced' : 'changed' });
  return json({ state: queued ? 'pending' : 'not_added' });
 };
 const calendarAdd = async (request: Request, eventId: string) => {
  if (!deps.calendarCall || !deps.refreshKakao) throw new HttpError(503, 'kakao_calendar_not_configured');
  const { uid, event, rsvp, member, linkPath } = await calendarContext(request, eventId);
  if (rsvp?.data.status !== 'going') throw new HttpError(403, 'event_attendance_required');
  const tokenPath = `authProviderTokens/${uid}-kakao`;
  let record = await deps.store.get<TokenRecord>(tokenPath);
  if (!record) throw new HttpError(409, 'kakao_calendar_consent_required');
  let token = await decrypt<TokenData>(record.data.encrypted, env.TOKEN_ENCRYPTION_KEY!, tokenPath);
  if (!token.scopes.includes('talk_calendar')) throw new HttpError(409, 'kakao_calendar_consent_required');
  const payload = calendarPayload(event.data);
  const signature = await sha256(JSON.stringify(payload));

  async function refresh() {
   if (!token.refreshToken) throw new HttpError(401, 'kakao_reconnect_required');
   try {
    const fresh = await deps.refreshKakao!(token.refreshToken);
    token = { ...token, ...fresh, refreshToken: fresh.refreshToken ?? token.refreshToken, scopes: fresh.scopes ?? token.scopes };
   } catch (error) {
    if (error instanceof HttpError && [400, 401, 403].includes(error.status)) throw new HttpError(401, 'kakao_reconnect_required');
    throw error;
   }
   if (!token.scopes.includes('talk_calendar')) throw new HttpError(409, 'kakao_calendar_consent_required');
   const encrypted = await encrypt(token, env.TOKEN_ENCRYPTION_KEY!, tokenPath);
   await deps.store.commit([updated(tokenPath, { encrypted, updatedAt: new Date(deps.now()).toISOString() }, record)]);
   const saved = await deps.store.get<TokenRecord>(tokenPath);
   if (!saved || JSON.stringify(saved.data.encrypted) !== JSON.stringify(encrypted)) throw new ConflictError();
   record = saved;
  }
  const current = await deps.store.get<CalendarLink>(linkPath);
  const checkedId = current?.data.kakaoEventId;
  if (current?.data.status === 'processing') {
   if (deps.now() - Date.parse(current.data.updatedAt) < 60000) throw new HttpError(409, 'calendar_sync_in_progress');
   if (!checkedId) throw new HttpError(409, 'calendar_sync_needs_reconciliation');
  }
  if (token.expiresAt <= deps.now() + 30000) await refresh();
  const unchanged = current?.data.status === 'synced' && !current.data.lastError && current.data.signature === signature;
  let knownExternalId = checkedId;
  if (knownExternalId && deps.calendarExists) {
   let exists;
   try { exists = await deps.calendarExists(token.accessToken, knownExternalId); }
   catch (error) {
    if (!(error instanceof HttpError) || error.status !== 401 || !token.refreshToken) throw error;
    await refresh();
    exists = await deps.calendarExists(token.accessToken, knownExternalId);
   }
   if (!exists) knownExternalId = undefined;
  }
  if (unchanged && knownExternalId) return json({ added: true, alreadySynced: true, eventId, kakaoEventId: knownExternalId });
  const { kakaoEventId: _oldExternalId, ...previous } = current?.data ?? {};
  const lastKnown = { ...previous, ...(knownExternalId ? { kakaoEventId: knownExternalId } : {}) };
  const operation = randomToken();
  await deps.store.commit([
   { path: `members/${uid}`, version: member.version, verify: true },
   { path: `events/${eventId}`, version: event.version, verify: true },
   { path: `rsvps/${eventId}_${uid}`, version: rsvp.version, verify: true },
   { path: tokenPath, version: record.version, verify: true },
   updated(linkPath, { ...lastKnown, uid, eventId, status: 'processing', operation, updatedAt: new Date(deps.now()).toISOString() }, current),
  ]);
  const save = async (externalId: string | null): Promise<string> => {
   try { return await deps.calendarCall!(token.accessToken, externalId, payload); }
   catch (error) {
    if (error instanceof HttpError && error.status === 401 && token.refreshToken) {
     await refresh();
     return deps.calendarCall!(token.accessToken, externalId, payload);
    }
    throw error;
   }
  };
  let externalId: string;
  try {
   externalId = await save(knownExternalId ?? null);
  } catch (error) {
   if (error instanceof HttpError && [400, 401, 403, 404, 422].includes(error.status)) {
    const claim = await deps.store.get<CalendarLink>(linkPath);
    if (claim?.data.operation === operation) await deps.store.commit([updated(linkPath, {
     ...lastKnown, uid, eventId, status: knownExternalId ? 'synced' : 'failed', lastError: error.code, updatedAt: new Date(deps.now()).toISOString(),
    }, claim)]);
   }
   throw error;
  }
  const claimed = await deps.store.get<CalendarLink>(linkPath);
  if (!claimed || claimed.data.operation !== operation) throw new HttpError(409, 'calendar_sync_conflict');
  await deps.store.commit([updated(linkPath, {
   uid, eventId, kakaoEventId: externalId, signature, status: 'synced', updatedAt: new Date(deps.now()).toISOString(),
  }, claimed)]);
  return json({ added: true, alreadySynced: false, eventId, kakaoEventId: externalId });
 };
 return {async processCalendarJobs(){const job=automaticCalendar.runPending().then(async result=>{if(result?.failed)await telemetry.recordServer('calendar_automatic_partial_failure','/calendar/sync');}).catch(async error=>{await telemetry.recordServer(error instanceof HttpError?error.code:'calendar_automatic_failed','/calendar/sync');});deps.waitUntil?.(job);return job;},async fetch(request:Request):Promise<Response>{
  let response:Response;const origin=request.headers.get('Origin');let failureCode:unknown;let route=telemetryRoute('');
  try{
   const url=new URL(request.url),path=url.pathname;route=telemetryRoute(path);
   if(origin && !origins(env).includes(origin))throw new HttpError(403,'origin_not_allowed');
   if(request.method==='OPTIONS'){if(!origin)throw new HttpError(403,'origin_required');response=new Response(null,{status:204,headers:{'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Max-Age':'600'}});}
   else if(request.method==='GET' && path==='/config')response=json({providers:{kakao:ready(env)&&providerEnabled('kakao',env),naver:ready(env)&&providerEnabled('naver',env)},calendar:{kakao:ready(env)&&providerEnabled('kakao',env)&&env.KAKAO_CALENDAR_ENABLED==='true'},notifications:{sms:smsConfigured(env)},places:{naver:naverSearchConfigured(env)}});
   else if(request.method==='POST' && path==='/telemetry/errors'){if(!origin)throw new HttpError(403,'origin_required');telemetry.ingestRate(request);const report=await parseTelemetryRequest(request);queueTelemetry(telemetry.recordClient(report));response=json({accepted:true},202);}
   else if(request.method==='GET' && path==='/telemetry/errors'){throttle(request,'telemetry-admin',deps.now());const value=url.searchParams.get('limit');if(value!==null && !/^(?:[1-9]|[1-4][0-9]|50)$/.test(value))throw new HttpError(400,'telemetry_invalid_limit');response=json(await telemetry.list(request,value===null?50:Number(value)));}
   else if(request.method==='GET' && path==='/places/search'){throttle(request,'places',deps.now());response=await placeSearch(request,url);}
   else if(request.method==='POST' && /^\/notifications\/sms\/events\/[^/]+\/(preview|send)$/.test(path)){if(!origin)throw new HttpError(403,'origin_required');throttle(request,'sms',deps.now());const eventId=decodeURIComponent(path.split('/')[4]);response=json(path.endsWith('/preview')?await sms.preview(request,eventId):await sms.send(request,eventId,await body(request)));}
   else if(request.method==='GET' && /^\/oauth\/[^/]+\/start$/.test(path)){throttle(request,'start',deps.now());const provider=providerFrom(path.split('/')[2]);if(url.searchParams.get('intent') && url.searchParams.get('intent')!=='signin')throw new HttpError(400,'use_authenticated_link_start');const location=await start(provider,'signin',url.searchParams.get('challenge'),url.searchParams.get('returnOrigin'));response=new Response(null,{status:302,headers:{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});}
   else if(request.method==='GET' && /^\/oauth\/[^/]+\/callback$/.test(path)){throttle(request,'callback',deps.now());response=await callback(providerFrom(path.split('/')[2]),url);}
   else if(request.method==='POST' && /^\/oauth\/[^/]+\/link\/start$/.test(path)){if(!origin)throw new HttpError(403,'origin_required');throttle(request,'start',deps.now());const identity=await verified(request,deps),value=await body(request);if(value.returnOrigin!==origin)throw new HttpError(403,'origin_mismatch');if((value.calendar!==undefined&&typeof value.calendar!=='boolean')||(value.automatic!==undefined&&typeof value.automatic!=='boolean'))throw new HttpError(400,'invalid_calendar_request');response=json({authorizationUrl:await start(providerFrom(path.split('/')[2]),'link',value.challenge,value.returnOrigin,identity.uid,value.calendar===true,value.automatic===true,value.eventId)});}
   else if(request.method==='POST' && path==='/oauth/exchange'){if(!origin)throw new HttpError(403,'origin_required');throttle(request,'exchange',deps.now());response=await exchange(request);}
   else if(request.method==='GET' && path==='/account/providers')response=await accountProviders(request);
   else if(request.method==='POST' && path==='/account/calendar/automatic'){if(!origin)throw new HttpError(403,'origin_required');const identity=await verified(request,deps),value=await body(request);if(typeof value.enabled!=='boolean'||(value.eventId!==undefined&&(typeof value.eventId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(value.eventId))))throw new HttpError(400,'invalid_calendar_request');await automaticCalendar.setAutomatic(identity.uid,value.enabled,value.eventId as string|undefined);response=json({enabled:value.enabled});}
   else if (request.method === 'GET' && /^\/calendar\/kakao\/events\/[^/]+\/status$/.test(path)) response = await calendarStatus(request, decodeURIComponent(path.split('/')[4]));
   else if(request.method==='POST' && /^\/calendar\/kakao\/events\/[^/]+\/sync$/.test(path)){if(!origin)throw new HttpError(403,'origin_required');response=json(await automaticCalendar.synchronize(request,decodeURIComponent(path.split('/')[4])));}
   else if(request.method==='POST' && /^\/calendar\/kakao\/events\/[^/]+\/add$/.test(path)){if(!origin)throw new HttpError(403,'origin_required');response=await calendarAdd(request,decodeURIComponent(path.split('/')[4]));}
   else throw new HttpError(404,'not_found');
  }catch(error){failureCode=error instanceof HttpError ? error.code:error instanceof ConflictError ? 'concurrent_update':'internal_error';response=json({error:failureCode},error instanceof HttpError ? error.status:error instanceof ConflictError ? 409:500);}
  if(response.status>=400 && route!=='unknown')queueTelemetry(telemetry.recordServer(failureCode,route,response.status));
  const headers=new Headers(response.headers);headers.set('Cache-Control','no-store');headers.set('Referrer-Policy','no-referrer');headers.set('X-Content-Type-Options','nosniff');if(origin && origins(env).includes(origin)){headers.set('Access-Control-Allow-Origin',origin);headers.set('Vary','Origin');}return new Response(response.body,{status:response.status,headers});
 }};
}
