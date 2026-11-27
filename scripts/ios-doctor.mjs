#!/usr/bin/env node
import {existsSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
const checks=[];
const xcode='/Applications/Xcode.app/Contents/Developer';
const env={...process.env,...(!process.env.DEVELOPER_DIR&&existsSync(xcode)?{DEVELOPER_DIR:xcode}:{})};
try{const version=execFileSync('xcodebuild',['-version'],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']});checks.push({item:'Xcode 26+',ready:Number(version.match(/Xcode (\d+)/)?.[1])>=26,detail:version.split('\n')[0]});}catch{checks.push({item:'Xcode 26+',ready:false,detail:'Mac App Store에서 설치하고 최초 실행을 완료해 주세요.'});}
try{const data=JSON.parse(execFileSync('xcrun',['simctl','list','devices','available','-j'],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}));const count=Object.values(data.devices).flat().filter(device=>device.isAvailable).length;checks.push({item:'iOS 시뮬레이터',ready:count>0,detail:`사용 가능 ${count}개`});}catch{checks.push({item:'iOS 시뮬레이터',ready:false,detail:'Xcode Settings > Components에서 iOS 런타임을 설치해 주세요.'});}
const config=JSON.parse(readFileSync('src/native/google-config.json','utf8'));const pattern=/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
checks.push({item:'iOS 프로젝트',ready:existsSync('ios/App/App.xcodeproj/project.pbxproj')});
const webEnv={...(existsSync('.env.local')?parseEnv(readFileSync('.env.local','utf8')):{}),...process.env};
checks.push({item:'기존 Firebase 웹 설정',ready:['API_KEY','AUTH_DOMAIN','PROJECT_ID','STORAGE_BUCKET','MESSAGING_SENDER_ID','APP_ID'].every(key=>Boolean(webEnv[`VITE_FIREBASE_${key}`]))});
checks.push({item:'Google 로그인 설정',ready:pattern.test(config.iosClientId)&&pattern.test(config.webClientId),detail:'npm run ios:configure'});
checks.push({item:'Firebase iOS 설정 파일',ready:existsSync('ios/App/App/GoogleService-Info.plist')});
const worker=JSON.parse(readFileSync('services/auth-worker/wrangler.jsonc','utf8'));
checks.push({item:'iOS API 허용 설정(소스)',ready:worker.vars.ALLOWED_ORIGINS.split(',').includes('capacitor://localhost'),detail:'운영 서버 적용은 앱 테스트 전에 별도 배포가 필요합니다.'});
for(const {item,ready,detail} of checks)console.log(`${ready?'✓':'○'} ${item}${detail?` — ${detail}`:''}`);
console.log('\n화면 확인: npm run ios:demo && npm run ios:open');
console.log('실제 데이터: npm run ios:sync && npm run ios:open');
if(checks.some(check=>!check.ready))process.exitCode=1;
