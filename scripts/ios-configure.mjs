#!/usr/bin/env node
import {readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
const args=process.argv.slice(2),arg=key=>{const index=args.indexOf(key);return index>=0?args[index+1]:undefined;};
const source=arg('--google-plist')??'ios/App/App/GoogleService-Info.plist';
const configPath='src/native/google-config.json',config=JSON.parse(readFileSync(configPath,'utf8'));
const clientPattern=/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
function plist(path){return JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',path],{encoding:'utf8'}));}
try{
 if(!existsSync(source))throw Error(`Firebase의 iOS 앱(com.yoojunho.moim)에서 GoogleService-Info.plist를 받은 후 npm run ios:configure -- --google-plist '/파일/경로' --web-client-id '웹 클라이언트 ID'를 실행해 주세요.`);
 const google=plist(source);
 if(google.BUNDLE_ID!=='com.yoojunho.moim'||google.PROJECT_ID!=='moim-juno'||!clientPattern.test(google.CLIENT_ID??''))throw Error('moim-juno 프로젝트의 com.yoojunho.moim iOS 설정 파일을 선택해 주세요.');
 const webClientId=arg('--web-client-id')??config.webClientId;
 if(!clientPattern.test(webClientId??''))throw Error('--web-client-id에 기존 Google 웹 OAuth 클라이언트 ID를 지정해 주세요. Client Secret은 사용하지 않습니다.');
 const expected=google.CLIENT_ID.split('.').reverse().join('.');
 if(google.REVERSED_CLIENT_ID&&google.REVERSED_CLIENT_ID!==expected)throw Error('Google 역방향 클라이언트 ID가 일치하지 않아요.');
 const infoPath='ios/App/App/Info.plist',info=plist(infoPath);
 const own=(info.CFBundleURLTypes??[]).filter(value=>value.CFBundleURLName!=='google-signin');
 info.CFBundleURLTypes=[...own,{CFBundleURLName:'google-signin',CFBundleURLSchemes:[expected]}];info.GIDClientID=google.CLIENT_ID;info.GIDServerClientID=webClientId;
 execFileSync('/usr/bin/plutil',['-convert','xml1','-o',infoPath,'-'],{input:JSON.stringify(info)});
 if(resolve(source)!==resolve('ios/App/App/GoogleService-Info.plist'))copyFileSync(source,'ios/App/App/GoogleService-Info.plist');
 writeFileSync(configPath,JSON.stringify({iosClientId:google.CLIENT_ID,webClientId},null,2)+'\n');
 console.log('iOS Google 로그인 설정을 반영했습니다. npm run ios:sync로 앱에 복사해 주세요.');
}catch(error){console.error(error.message);process.exitCode=1;}
