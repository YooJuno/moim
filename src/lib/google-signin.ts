import { GoogleAuthProvider, signInWithCredential, signInWithPopup } from 'firebase/auth';
import type { Auth, UserCredential } from 'firebase/auth';
import { reportError } from './telemetry';
import { isNativeApp } from '../native/platform';

export const AUTH_RECOVERY_TIMEOUT_MS = 20_000;
const popupRequests = new WeakMap<Auth, Promise<UserCredential>>();

export function authError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/** Open the popup in the button's user gesture, before any asynchronous setup. */
export function signInWithGoogle(auth: Auth): Promise<UserCredential> {
  const pending = popupRequests.get(auth);
  if (pending) return pending;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  let request: Promise<UserCredential>;
  try { request = isNativeApp ? import('../native/google').then(async ({nativeGoogleTokens})=>{
    const tokens=await nativeGoogleTokens();
    return signInWithCredential(auth,GoogleAuthProvider.credential(tokens.idToken,tokens.accessToken));
  }) : signInWithPopup(auth, provider); }
  catch (error) {
    reportError(error, { context: 'google-signin', kind: 'auth' });
    return Promise.reject(error);
  }
  const result = request.then(credential => {
    void import('./login-activity').then(({ recordSuccessfulLogin }) => recordSuccessfulLogin(credential.user, 'google')).catch(() => {});
    return credential;
  }).catch(error => {
    reportError(error, { context: 'google-signin', kind: 'auth' });
    throw error;
  }).finally(() => popupRequests.delete(auth));
  popupRequests.set(auth, result);
  return result;
}

