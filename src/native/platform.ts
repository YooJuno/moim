import { Capacitor } from '@capacitor/core';
import { mvpVotePath } from '../lib/share-target';

export const isNativeApp = import.meta.env.VITE_APP_PLATFORM === 'ios' && Capacitor.isNativePlatform();
export const NATIVE_ORIGIN = 'capacitor://localhost';
export const APP_SCHEME = 'moim';
export const WEBSITE_ORIGIN = 'https://moim-juno.web.app';
export const clientOrigin = () => isNativeApp ? NATIVE_ORIGIN : window.location.origin;
export const shareOrigin = () => isNativeApp ? WEBSITE_ORIGIN : window.location.origin;

/** Accept only our callback or known group links, never arbitrary URLs or tokens. */
export function nativeDestination(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || url.hash) return null;
    if (url.protocol === `${APP_SCHEME}:` && url.hostname === 'auth' && url.pathname === '/callback') {
      if ([...url.searchParams.keys()].some(key => !['provider', 'intent', 'code', 'error'].includes(key))) return null;
      for (const key of ['provider','intent','code','error']) if (url.searchParams.getAll(key).length > 1) return null;
      if (!['kakao','naver'].includes(url.searchParams.get('provider') ?? '') || !['signin','link'].includes(url.searchParams.get('intent') ?? '')) return null;
      if (url.search.length > 2048 || url.searchParams.has('code') === url.searchParams.has('error')) return null;
      return `/auth/callback${url.search}`;
    }
    const native = url.protocol === `${APP_SCHEME}:` && !url.pathname.replaceAll('/', '');
    const web = url.origin === WEBSITE_ORIGIN && url.protocol === 'https:';
    const path = native ? `/${url.hostname}` : web ? url.pathname : '';
    if (!['/polls','/calendar','/board'].includes(path)) return null;
    const key = path === '/polls' ? 'poll' : path === '/calendar' ? 'event' : 'post';
    const id = url.searchParams.get(key);
    if (!id || !/^[A-Za-z0-9:_-]{1,128}$/.test(id) || url.searchParams.getAll(key).length !== 1) return null;
    const keys = [...url.searchParams.keys()];
    if (path === '/calendar' && keys.length === 2 && url.searchParams.get('mvp') === '1') return mvpVotePath(id);
    if (keys.length !== 1) return null;
    return `${path}?${key}=${encodeURIComponent(id)}`;
  } catch { return null; }
}

export async function openNativeBrowser(url: string): Promise<void> {
  const destination = new URL(url);
  if (destination.protocol !== 'https:' || destination.username || destination.password) throw new Error('열 수 없는 주소예요.');
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url: destination.href, presentationStyle: 'fullscreen' });
}
