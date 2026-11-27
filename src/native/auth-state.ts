import { Preferences } from '@capacitor/preferences';

const KEY = 'moim-social-auth:v1';
export async function persistNativeAttempt(value: string) { await Preferences.set({key:KEY,value}); }
export async function clearNativeAttempt(verifier?: string) {
  const {value} = await Preferences.get({key:KEY});
  if (!value) return;
  try { if (verifier && JSON.parse(value).verifier !== verifier) return; } catch { /* Remove malformed state. */ }
  await Preferences.remove({key:KEY});
}
export async function restoreNativeAttempt() {
  const {value} = await Preferences.get({key:KEY});
  if (!value) return;
  try {
    const data = JSON.parse(value);
    if (!Number.isFinite(data.createdAt) || Date.now() - data.createdAt > 600000 || data.createdAt > Date.now() + 60000) throw new Error('expired');
    // Complete validation, including the API, intent, UID and PKCE proof, is done at exchange.
    sessionStorage.setItem(KEY, value);
  } catch { await Preferences.remove({key:KEY}); }
}
