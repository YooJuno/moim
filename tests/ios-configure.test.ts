import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
const script=resolve('scripts/ios-configure.mjs');
describe.skipIf(process.platform!=='darwin')('iOS Google configuration',()=>{
 it('validates project identity, keeps the app callback and writes one Google callback on repeated setup',()=>{
  const root=mkdtempSync(join(tmpdir(),'moim-ios-config-'));
  try{
   mkdirSync(join(root,'src/native'),{recursive:true});mkdirSync(join(root,'ios/App/App'),{recursive:true});
   writeFileSync(join(root,'src/native/google-config.json'),JSON.stringify({iosClientId:'',webClientId:'12345-webclient.apps.googleusercontent.com'}));
   execFileSync('plutil',['-convert','xml1','-o',join(root,'ios/App/App/Info.plist'),'-'],{input:JSON.stringify({CFBundleURLTypes:[{CFBundleURLName:'com.yoojunho.moim',CFBundleURLSchemes:['moim']}]})});
   const file=join(root,'GoogleService-Info.plist');const data={BUNDLE_ID:'com.yoojunho.moim',PROJECT_ID:'another-project',CLIENT_ID:'12345-iosclient.apps.googleusercontent.com',REVERSED_CLIENT_ID:'com.googleusercontent.apps.12345-iosclient'};
   execFileSync('plutil',['-convert','xml1','-o',file,'-'],{input:JSON.stringify(data)});
   const denied=spawnSync(process.execPath,[script,'--google-plist',file],{cwd:root,encoding:'utf8'});expect(denied.status).toBe(1);expect(JSON.parse(readFileSync(join(root,'src/native/google-config.json'),'utf8')).iosClientId).toBe('');
   data.PROJECT_ID='moim-juno';execFileSync('plutil',['-convert','xml1','-o',file,'-'],{input:JSON.stringify(data)});
   for(let i=0;i<2;i++)execFileSync(process.execPath,[script,'--google-plist',file],{cwd:root,stdio:'pipe'});
   const info=JSON.parse(execFileSync('plutil',['-convert','json','-o','-',join(root,'ios/App/App/Info.plist')],{encoding:'utf8'}));expect(info.CFBundleURLTypes).toHaveLength(2);expect(info.CFBundleURLTypes[0].CFBundleURLSchemes).toEqual(['moim']);expect(info.CFBundleURLTypes[1].CFBundleURLSchemes).toEqual([data.REVERSED_CLIENT_ID]);
   expect(JSON.parse(readFileSync(join(root,'src/native/google-config.json'),'utf8'))).toEqual({iosClientId:data.CLIENT_ID,webClientId:'12345-webclient.apps.googleusercontent.com'});
  }finally{rmSync(root,{recursive:true,force:true});}
 });
});
