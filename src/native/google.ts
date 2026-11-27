import { SocialLogin } from '@capgo/capacitor-social-login';
import config from './google-config.json';

let initialization: Promise<void> | undefined;
const clientId = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
async function initialize() {
  if (!clientId.test(config.iosClientId) || !clientId.test(config.webClientId)) throw new Error('앱의 Google 로그인 설정이 필요해요.');
  initialization ??= SocialLogin.initialize({google:{iOSClientId:config.iosClientId,iOSServerClientId:config.webClientId,webClientId:config.webClientId,mode:'online'}}).catch(error => { initialization = undefined; throw error; });
  await initialization;
}

export async function nativeGoogleTokens(scopes: string[] = []) {
  await initialize();
  let response;
  try { response=await SocialLogin.login({provider:'google',options:{forcePrompt:true,...(scopes.length ? {scopes}: {})}}); }
  catch(error){
    const code=error&&typeof error==='object'&&'code' in error?String(error.code):'';
    if(/cancel|12501/i.test(code)||error instanceof Error&&/cancel|취소/i.test(error.message))throw Object.assign(new Error('로그인이 취소됐어요.'),{code:'auth/popup-closed-by-user'});
    throw error;
  }
  const {result} = response;
  if (result.responseType !== 'online' || !result.idToken) throw new Error('Google 로그인 응답을 확인하지 못했어요.');
  return {idToken:result.idToken,accessToken:result.accessToken?.token ?? null};
}

export async function clearNativeGoogleSession() {
  if (!initialization) return;
  try { await SocialLogin.logout({provider:'google'}); } catch { /* Firebase sign-out remains authoritative. */ }
}
