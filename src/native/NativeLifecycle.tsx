import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { isNativeApp, nativeDestination } from './platform';
import { reportError } from '../lib/telemetry';

export function NativeLifecycle() {
  const navigate = useNavigate();
  const navigation = useRef(navigate); navigation.current = navigate;
  useEffect(() => {
    if (!isNativeApp) return;
    let active = true;
    const cleanups: (()=>void)[] = [];
    void (async () => {
      const [{App},{Browser},{StatusBar,Style},{Keyboard}] = await Promise.all([import('@capacitor/app'),import('@capacitor/browser'),import('@capacitor/status-bar'),import('@capacitor/keyboard')]);
      if (!active) return;
      const handle = (value:string) => {
        const target = nativeDestination(value);
        if (!active || !target) return;
        void Browser.close().catch(()=>{});
        navigation.current(target,{replace:target.startsWith('/auth/callback')});
      };
      const links = await App.addListener('appUrlOpen',({url})=>handle(url));
      if (!active) { await links.remove(); return; } cleanups.push(()=>void links.remove());
      const resume = await App.addListener('appStateChange',({isActive})=>{if(isActive)window.dispatchEvent(new Event('focus'));});
      if (!active) { await resume.remove(); return; } cleanups.push(()=>void resume.remove());
      for(const name of ['keyboardWillShow','keyboardWillHide'] as const){
        const callback=()=>{if(active)document.documentElement.dataset.keyboard=name==='keyboardWillShow'?'open':'closed';};
        const listener=name==='keyboardWillShow' ? await Keyboard.addListener('keyboardWillShow',callback) : await Keyboard.addListener('keyboardWillHide',callback);
        if(!active){await listener.remove();return;}cleanups.push(()=>void listener.remove());
      }
      const appearance = () => void StatusBar.setStyle({style:document.documentElement.dataset.theme==='dark'?Style.Dark:Style.Light}).catch(()=>{});
      const observer = new MutationObserver(appearance); observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']}); cleanups.push(()=>observer.disconnect()); appearance();
      const launch = await App.getLaunchUrl(); if (launch?.url) handle(launch.url);
    })().catch(error=>{if(active)reportError(error,{kind:'handled',context:'operation'});});
    const external = (event:MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href);
      if (url.protocol === 'https:' && url.origin !== window.location.origin) {
        event.preventDefault(); void import('./platform').then(module=>module.openNativeBrowser(url.href)).catch(()=>{});
      }
    };
    document.addEventListener('click',external);
    return () => { active=false; cleanups.forEach(cleanup=>cleanup()); delete document.documentElement.dataset.keyboard; document.removeEventListener('click',external); };
  },[]);
  return null;
}
