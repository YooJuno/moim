# iOS 앱 개발

웹과 동일한 React 화면·Firebase 프로젝트를 사용하는 Capacitor iOS 앱입니다. 번들 ID는 `com.yoojunho.moim`, 표시 이름은 `moim`입니다. 기존 Google 계정으로 인증하면 같은 Firebase UID와 모임 데이터를 사용합니다.

앱스토어·TestFlight·운영 웹·Worker 배포는 이 작업에서 실행하지 않았습니다.

## 1. 샘플 데이터로 먼저 실행

1. Mac App Store에서 **Xcode 26 이상**을 설치하고 처음 실행해 구성요소 설치를 마칩니다.
2. Xcode **Settings → Components**에서 iOS 시뮬레이터 런타임을 설치합니다. **Settings → Locations → Command Line Tools**도 설치한 Xcode로 선택합니다.
3. 레포에서 실행합니다.

```sh
npm ci
npm run ios:demo
npm run ios:open
```

Xcode에서 `App` 스킴과 iPhone 시뮬레이터를 고른 뒤 실행(⌘R)합니다. 시뮬레이터에는 앱스토어 배포용 서명이 필요하지 않습니다. 샘플 모드는 실제 모임 데이터에 쓰지 않습니다.

`npm run ios:demo`는 현재 웹 화면을 다시 빌드해서 앱에 복사합니다. `ios/App/App/public`과 `capacitor.config.json`은 생성 결과이므로 Git에 넣지 않습니다. `ios/App/App.xcodeproj`가 Xcode 프로젝트입니다.

## 2. 실제 Google 로그인 연결

현재 연결된 서버 계정은 Firebase iOS 앱을 읽을 수 있지만 생성 권한이 없습니다. Firebase 콘솔의 프로젝트 소유자가 아래 설정을 한 번 진행해야 합니다.

1. [Firebase 프로젝트 설정](https://console.firebase.google.com/project/moim-juno/settings/general)에서 **앱 추가 → iOS**를 선택합니다.
2. Apple 번들 ID에 **`com.yoojunho.moim`**, 앱 닉네임에 `moim iOS`를 입력합니다. 앱스토어 ID는 비워 두어도 됩니다.
3. `GoogleService-Info.plist`를 내려받습니다. 기존 Google 로그인 제공자는 유지합니다.
4. 다음 명령에 내려받은 파일 경로를 넣습니다.

```sh
npm run ios:configure -- --google-plist '/내려받은/GoogleService-Info.plist'
```

스크립트는 프로젝트 ID·번들 ID를 확인하고 iOS Google 클라이언트 ID와 역방향 URL 스킴을 설정합니다. 기존 프로젝트의 Google **웹 클라이언트 ID**는 미리 연결해 두었습니다. 별도 설정이 필요하면 `--web-client-id '...apps.googleusercontent.com'`를 추가합니다. Client Secret은 앱에 넣지 않습니다.

`GoogleService-Info.plist`는 Git에서 제외합니다. `src/native/google-config.json`에는 앱에서 사용하는 공개 OAuth 클라이언트 ID만 들어갑니다. 웹에서 사용하는 6개 Firebase 공개 설정은 기존 `.env.local`을 그대로 사용합니다.

```sh
npm run ios:doctor
npm run ios:sync
npm run ios:open
```

`ios:sync`로 샘플 모드에서 실제 Firebase 모드로 전환합니다. 앱 안의 Google 로그인은 WebView 팝업 대신 iOS Google 로그인 SDK를 사용하고, 받은 인증 정보는 기존 Firebase JS 인증에 전달합니다. Google 계정 연결은 로그인 중인 Firebase UID에 명시적으로 연결하며 이름·이메일만으로 계정을 합치지 않습니다. Google 캘린더 권한은 기존처럼 별도 동의를 받습니다.

## 3. 카카오 로그인·주소 검색 등 서버 API

소스에는 `capacitor://localhost` Origin과 고정된 `moim://auth/callback` 복귀 경로를 준비했습니다. 외부 URL 스킴은 이 하나만 허용합니다. 카카오·네이버 OAuth의 PKCE 검증, 10분 요청 만료, 일회용 코드 교환, 기존 계정 연결 검사는 유지합니다. 토큰은 앱 복귀 URL에 넣지 않습니다.

이 변경은 **아직 운영 Worker에 배포하지 않았습니다**. 실제 앱에서 카카오·네이버 로그인/연결, 주소 검색, 문자 설정, 톡캘린더 등 Worker API를 사용할 때는 `services/auth-worker`의 변경된 코드·Origin 설정을 별도로 반영해야 합니다. 기존 카카오/네이버 개발자센터의 HTTPS Worker 콜백 URL은 그대로 사용합니다. 클라이언트 시크릿도 서버에만 둡니다. 네이버 제공자와 톡캘린더의 기존 사용 가능 범위·테스트 제한은 바꾸지 않습니다.

## 앱에 맞춘 처리

- 노치·홈 바 여백, 다크 모드 상태 표시줄, 키보드 표시 중 하단 메뉴 숨김.
- 공유는 iOS 공유창을 사용합니다. 카카오톡이 설치되어 있으면 공유 대상에서 선택할 수 있습니다. 공유 주소는 설치된 앱의 내부 주소 대신 기존 HTTPS 모임 주소를 사용합니다.
- 게시판 첨부파일·회계 CSV·일정 `.ics`는 앱 캐시에 만든 뒤 iOS 공유창에서 파일 앱 등에 저장합니다. 이전 공유 파일은 24시간 이후 앱을 열 때 정리합니다.
- 지도와 외부 HTTPS 링크는 시스템 브라우저로 엽니다. 기존 파일/사진 업로드와 암호화된 은행 엑셀의 로컬 분석 흐름도 공유합니다.
- 앱으로 열린 `moim://polls?poll=...`, `moim://calendar?event=...` 등의 링크를 해당 화면으로 연결합니다. HTTPS 공유 링크를 설치 앱으로 자동 여는 Universal Links는 Team ID와 사이트 연결 설정이 필요한 별도 배포 단계입니다.
- 앱 아이콘·시작 화면은 기존 moim 브랜드로 만들었습니다. `node scripts/ios-assets.mjs`로 다시 생성할 수 있습니다.

MVP는 기존처럼 종료 후 1시간 동안 열리고, 앱 화면을 보고 있는 참석자에게 알림을 표시합니다. 백그라운드 푸시나 Apple 로그인은 이번에 추가하지 않았습니다.

## 확인 범위

React/TypeScript 빌드, 기존 웹 사용 흐름, 네이티브 인증·링크·공유·파일 저장 어댑터 테스트, Worker의 네이티브 Origin·PKCE·일회용 코드·계정 연결 검증을 실행합니다. OS 연결 테스트의 모의 브리지는 Swift 실행을 대신하지 않습니다. 최종 iOS 컴파일·시뮬레이터·실기기 로그인은 Xcode와 Firebase iOS 설정을 마친 뒤 확인해야 합니다.

참고: [Capacitor iOS 환경](https://capacitorjs.com/docs/getting-started/environment-setup), [Google iOS 로그인 설정](https://capgo.app/docs/plugins/social-login/google/ios/), [공유 API](https://capacitorjs.com/docs/apis/share), [파일 API](https://capacitorjs.com/docs/apis/filesystem).
