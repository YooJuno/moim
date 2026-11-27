import {test,expect,devices} from '@playwright/test';

test('native shell handles cold links once, shares public links and exports files through OS adapters',async({playwright,baseURL})=>{
 const browser=await playwright.webkit.launch({channel:undefined});
 try{
  const page=await browser.newPage({...devices['iPhone 13'],baseURL,timezoneId:'Asia/Seoul'});const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{(window as any).__native={calls:[],listeners:{}};});
  await page.route('**/src/native/platform.ts*',async route=>{const response=await route.fetch();let source=await response.text();source=source.replace(/export const isNativeApp\s*=\s*[^;]+;/,'export const isNativeApp = true;');await route.fulfill({response,body:source});});
  await page.route(/\/node_modules\/\.vite\/deps\/@capacitor_(app|browser|status-bar|keyboard|preferences|filesystem|share|clipboard)\.js/,async route=>{
   const name=new URL(route.request().url()).pathname.match(/@capacitor_([a-z-]+)\.js/)![1];
   const prefix=`const os=window.__native; const record=(name,value)=>os.calls.push({name,value}); const listen=async(name,callback)=>{os.listeners[name]=callback;return {remove:async()=>{delete os.listeners[name];}};};`;
   const modules:Record<string,string>={
    app:`export const App={addListener:listen,getLaunchUrl:async()=>{record('launch',null);return {url:'moim://polls?poll=poll-weekend'};}};`,
    browser:`export const Browser={close:async()=>record('close',null),open:async value=>record('browser',value)};`,
    'status-bar':`export const Style={Dark:'DARK',Light:'LIGHT'};export const StatusBar={setStyle:async value=>record('status',value)};`,
    keyboard:`export const Keyboard={addListener:listen};`,
    preferences:`export const Preferences={get:async()=>({value:null}),set:async()=>{},remove:async()=>{}};`,
    filesystem:`export const Directory={Cache:'CACHE'};export const Filesystem={readdir:async()=>({files:[]}),writeFile:async value=>{record('file',value);return {uri:'file:///private/export.csv'};}};`,
    share:`export const Share={share:async value=>record('share',value)};`,
    clipboard:`export const Clipboard={write:async value=>record('copy',value)};`,
   };await route.fulfill({contentType:'application/javascript',body:prefix+modules[name]});
  });
  await page.goto('/');await expect(page.locator('html')).toHaveAttribute('data-native','ios');let dialog=page.getByRole('dialog',{name:'다음 모임, 언제 만날까요?',exact:true});await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'투표 공유',exact:true}).tap();await page.getByRole('dialog',{name:'투표 공유',exact:true}).getByRole('button',{name:'공유하기',exact:true}).tap();
  await expect.poll(()=>page.evaluate(()=>(window as any).__native.calls.filter((call:any)=>call.name==='share').length)).toBe(1);
  const shared=await page.evaluate(()=>(window as any).__native.calls.find((call:any)=>call.name==='share').value);expect(shared.url).toBe('https://moim-juno.web.app/polls?poll=poll-weekend');
  await page.getByRole('dialog').getByRole('button',{name:'닫기',exact:true}).first().tap();await dialog.getByRole('button',{name:'닫기',exact:true}).tap();
  await page.locator('.mobile-nav a[href="/"]').tap();await expect(page.locator('.home-page')).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__native.calls.filter((call:any)=>call.name==='launch').length)).toBe(1);
  await page.locator('.mobile-nav').getByRole('button',{name:'더보기',exact:true}).tap();await page.locator('.mobile-more').getByRole('link',{name:'회계 장부',exact:false}).tap();await expect(page.locator('.ledger-page')).toBeVisible();
  await page.getByRole('button',{name:'내보내기',exact:true}).tap();await expect.poll(()=>page.evaluate(()=>(window as any).__native.calls.filter((call:any)=>call.name==='file').length)).toBe(1);
  const saved=await page.evaluate(()=>(window as any).__native.calls.find((call:any)=>call.name==='file').value);expect(saved.path).toMatch(/^moim-share\//);expect(saved.directory).toBe('CACHE');expect(Buffer.from(saved.data,'base64').toString('utf8')).toContain('금액(원)');
  await page.evaluate(()=>(window as any).__native.listeners.keyboardWillShow({keyboardHeight:300}));await expect(page.locator('.mobile-nav')).toBeHidden();await page.evaluate(()=>(window as any).__native.listeners.keyboardWillHide());await expect(page.locator('.mobile-nav')).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__native.calls.filter((call:any)=>call.name==='launch').length)).toBe(1);expect(errors).toEqual([]);
 }finally{await browser.close();}
});
