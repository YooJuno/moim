import { messagesEn } from './messages.en';
export type Language='ko'|'en';
let currentLanguage:Language='ko';
export const getLanguage=()=>currentLanguage;
export function setLanguage(language:Language){currentLanguage=language==='en'?'en':'ko';}
export const localeFor=(language:Language)=>language==='en'?'en-US':'ko-KR';
export const getLocale=()=>localeFor(currentLanguage);
const english:Record<string,string>={
  '멤버 초대':'Invite members','초대할 멤버':'Members to invite','일정 초대':'Event invitations','초대된 일정이 없어요.':'No event invitations.','초대 멤버':'Invited members','초대할 멤버를 다시 확인해 주세요.':'Check the members you want to invite.',
  '투표 메뉴': 'Poll actions',
  '일정 보기 방식': 'Schedule view',
  '지도·길찾기': 'Map and directions',
  '일정 장소 수정': 'Edit event location',
  '일정 장소를 확인해 주세요.': 'Check the event location.',
  '장소를 수정했어요.': 'Event location updated.',
  '참석 여부 변경': 'Change RSVP',
  '참석 멤버': 'Attendees',
  '참석 멤버 추가': 'Add attendee',
  '참석 멤버를 추가했어요.': 'Attendee added.',
  '멤버 선택': 'Choose a member',
  '추가할 멤버가 없어요.': 'No members available to add.',
  '추가할 멤버를 확인해 주세요.': 'Check the member to add.',
  '이 멤버는 이미 불참으로 응답했어요.': 'This member has already declined.',
  '달력': 'Calendar',
  '목록': 'List',
  '일정 목록': 'Schedule list',
  'MVP 투표 바로가기': 'Open MVP voting',
  '더 보기': 'Show more',
  '불러오는 중': 'Loading',
  '시간 선택': 'Choose times',
  '드래그로 선택': 'Drag to select',
  '꾹 눌러 여러 칸 선택': 'Hold to select multiple slots',
  '모임 계좌': 'Group bank account',
  '복사': 'Copy',
  '은행': 'Bank',
  '예) 카카오뱅크': 'e.g. KakaoBank',
  '모임 계좌번호': 'Group account number',
  '모임 계좌번호 복사': 'Copy group account number',
  '모임 계좌번호를 복사했어요.': 'Group account number copied.',
  '은행과 계좌번호를 확인해 주세요.': 'Check the bank and account number.',
  '엑셀 가져오기': 'Import Excel',
  '거래내역 엑셀': 'Transaction workbook',
  '엑셀 비밀번호': 'Workbook password',
  '파일에 설정한 비밀번호': 'Password for this file',
  '카카오뱅크 거래내역 .xlsx · 파일과 비밀번호는 저장하지 않아요.': 'KakaoBank transaction .xlsx · Your file and password are not stored.',
  '내역 확인': 'Preview transactions',
  '{0}건 반영': 'Import {0} transactions',
  '{0}건을 반영했어요. 중복 {1}건은 제외했어요.': 'Imported {0} transactions. Skipped {1} duplicates.',
  '거래내역을 저장하지 못했어요. 연결과 회계 권한을 확인해 주세요.': 'Could not save the transactions. Check your connection and accounting access.',
  '계좌 끝자리 {0}': 'Account ending in {0}',
  '파일 변경': 'Change file',
  '새 내역': 'New transactions',
  '중복 제외': 'Duplicates skipped',
  '파일 거래': 'Transactions in file',
  '추가 수입': 'Income to add',
  '추가 지출': 'Expenses to add',
  '모두 이미 반영된 내역이에요.': 'All transactions have already been imported.',
  '가져올 거래내역': 'Import preview',
  '중복': 'Duplicate',
  '파일 합계 확인': 'View file totals',
  '파일 수입': 'File income',
  '파일 지출': 'File expenses',
  '조회 시작 잔액': 'Opening balance',
  '마지막 거래 후 잔액': 'Closing balance',
  '엑셀 비밀번호를 입력해 주세요.': 'Enter the workbook password.',
  '비밀번호가 맞지 않거나 파일을 열 수 없어요.': 'The password is incorrect or the file could not be opened.',
  '엑셀 파일을 열 수 없어요. 원본 파일을 확인해 주세요.': 'Could not open the workbook. Check the original file.',
  '카카오뱅크 .xlsx 파일을 선택해 주세요.': 'Choose a KakaoBank .xlsx file.',
  '엑셀 파일은 5MB 이하로 선택해 주세요.': 'Choose a workbook smaller than 5 MB.',
  '파일 확인 시간이 초과됐어요. 조회 기간을 나눠 다시 시도해 주세요.': 'Reading the file timed out. Try exporting a shorter period.',
  '엑셀을 읽지 못했어요. 다시 시도해 주세요.': 'Could not read the workbook. Try again.',
  '거래 금액을 읽을 수 없어요. 원본 파일을 확인해 주세요.': 'Could not read the transaction amount. Check the original file.',
  '카카오뱅크 거래내역 원본 엑셀을 선택해 주세요.': 'Choose the original KakaoBank transaction workbook.',
  '계좌번호가 포함된 카카오뱅크 원본 파일을 선택해 주세요.': 'Choose the original KakaoBank file with its account information.',
  '거래 일시를 읽을 수 없어요. 원본 파일을 확인해 주세요.': 'Could not read the transaction date and time. Check the original file.',
  '거래 일시가 올바르지 않아요.': 'The transaction date or time is invalid.',
  '거래 금액이나 내용이 가져오기 범위를 넘었어요.': 'The transaction amount or description exceeds the import limit.',
  '한 번에 400건까지 가져올 수 있어요. 조회 기간을 나눠 주세요.': 'Import up to 400 transactions at a time. Export a shorter period.',
  '가져올 거래내역이 없어요.': 'There are no transactions to import.',
  '동일한 거래가 반복돼요. 원본 내역을 확인해 주세요.': 'The file contains indistinguishable transactions. Check the original statement.',
  '거래 금액과 잔액이 맞지 않아요. 수정하지 않은 원본 파일을 선택해 주세요.': 'Transaction amounts do not match the running balance. Choose the unmodified original file.',
  '가입 정보': 'Registration details',
  '이름·전화번호·거주 지역·생일을 모두 입력해 주세요.': 'Enter your name, phone number, area and birthday.',
  '응답할 투표': 'Polls awaiting your response',
  '시간 선택하기': 'Choose times',
  '마감 임박': 'Closing soon',
  '{0}/{1} 응답': '{0}/{1} responses',
  '이름을 입력해 주세요.': 'Enter your name.',
  '저장하고 계속': 'Save and continue',
  '이름을 저장했어요.': 'Your name has been saved.',
  '투표 공유': 'Share poll',
  '가능한 시간을 선택해 주세요.': 'Choose the times you are available.',
  '카카오톡에서 보낼 채팅방을 선택해 주세요.': 'Choose a chat in KakaoTalk.',
  '시작 30분 전 알림이 설정돼요. 톡캘린더 알림을 켜 주세요.': 'A reminder is set for 30 minutes before the event. Enable Talk Calendar notifications.',
  "11월 일정 투표": "November availability",
  "미리보기": "Preview",
  "8명 응답 · 1시간 단위": "8 responses · 1-hour slots",
  "11/7 (토)": "11/7 Sat",
  "11/8 (일)": "11/8 Sun",
  "11/14 (토)": "11/14 Sat",
  "4개 시간 선택": "4 slots selected",
  "11월": "November",
  "정모": "Meetup",
  "토요일": "Saturday",
  "11월 정모": "November meetup",
  "시립체육관": "City gym",
  "11월 모임 일정 확정": "November meetup confirmed",
  "토요일 경기 사진": "Photos from Saturday's game",
  "체육관 예약 안내": "Gym reservation details",
  "오늘 · 댓글 3": "Today · 3 comments",
  "어제 · 댓글 8": "Yesterday · 8 comments",
  "11/1 · 댓글 2": "11/1 · 2 comments",
  "이번 달 잔액": "Balance this month",
  "11월 회비": "November dues",
  "체육관 대관": "Gym rental",
  "음료": "Drinks",
  "멤버 삭제": "Remove member",
  "멤버를 삭제했어요.": "Member removed.",
  "본인 계정은 삭제할 수 없어요.": "You cannot remove your own account.",
  "이미 삭제된 멤버예요.": "This member has already been removed.",
  "모임에서 삭제할까요? 접근 권한이 해제돼요.": "Remove this member? They will lose access to the group.",
  "로그인 · 캘린더": "Login · Calendar",
  "로그인 · 캘린더 자동 반영": "Login · Automatic calendar sync",
  "탭해서 선택 · 꾹 눌러 여러 칸 선택": "Tap to select · Hold and drag to select multiple slots",
  "드래그해서 여러 시간을 선택할 수 있어요.": "Drag to select multiple time slots.",
  "카카오 캘린더 연결": "Connect Kakao Calendar",
  "자동 반영 끄기": "Turn off automatic sync",
  "자동 반영 연결": "Enable automatic sync",
  "자동 반영 연결됨": "Automatic sync connected",
  "참여 일정 자동 반영": "Sync attending events",
  "한 번 연결하면 참여 일정의 확정·변경이 카카오 캘린더에 자동 반영돼요.": "Connect once to automatically sync confirmed events and changes to Kakao Calendar.",
  "불참으로 바꾸거나 일정이 삭제되면 캘린더에서도 삭제돼요.": "Declining or deleting an event also removes it from your calendar.",
  "캘린더 자동 반영을 껐어요.": "Automatic calendar sync is off.",
  "참여 일정이 자동으로 반영돼요.": "Your attending events will sync automatically.",

  '생일 선택':'Choose birthday','달력 열기':'Open calendar','생일 지우기':'Clear birthday','월 선택':'Birth month','일 선택':'Birth day','생일 날짜':'Birthday date','지우기':'Clear','선택':'Select','이전 달':'Previous month','다음 달':'Next month','내 정보':'My profile','프로필':'Profile','이름':'Name','전화번호':'Phone number','거주 지역':'Area','생일':'Birthday','직책':'Position','직책 없음':'No position','회장':'President','부회장':'Vice president','총무':'Treasurer','관리자':'Administrator','일반':'Member','멤버':'Members','회계 담당':'Accountant','회계담당':'Accountant',
  '월-일 · 생일은 모임 캘린더에 표시돼요.':'MM-DD · Birthdays appear on the group calendar.',
  '계정':'Account','연결':'Connect','연결됨':'Connected','확인 중':'Checking','확인 필요':'Check connection','카카오':'Kakao','네이버':'Naver','데모':'Demo','기존 계정은 로그인 후 연결해 주세요.':'Sign in to your existing account before connecting another login.','다시 확인':'Check again',
  '저장하기':'Save','저장':'Save','취소':'Cancel','닫기':'Close','로그아웃':'Sign out','로그아웃할까요?':'Sign out?','샘플 계정으로 다시 둘러볼 수 있어요.':'You can sign in to the demo again.','같은 계정으로 다시 로그인할 수 있어요.':'You can sign in again with the same account.',
  '내 정보를 저장했어요.':'Your profile has been saved.','생일을 월-일 형식으로 확인해 주세요.':'Enter a valid birthday in MM-DD format.','설정을 저장했어요.':'Your preferences have been saved.','설정을 저장하지 못했어요. 다시 시도해 주세요.':'Could not save your preferences. Please try again.','먼저 로그인해 주세요.':'Please sign in first.',
  '화면 설정':'Appearance and language','언어':'Language','한국어':'한국어','테마':'Theme','시스템 설정':'System','라이트':'Light','다크':'Dark',
};
export function registerEnglishMessages(messages:Record<string,string>){Object.assign(english,messages);}
export function translate(text:string,language:Language=getLanguage(),values?:Record<string,string|number>){let result=language==='en'?english[text]??text:text;if(values)for(const [key,value]of Object.entries(values))result=result.replaceAll(`{${key}}`,String(value));return result;}
const dateFormats = new Map<string,Intl.DateTimeFormat>();
const numberFormats = new Map<string,Intl.NumberFormat>();

function cachedFormat<T>(cache: Map<string,T>, key: string, create: () => T): T {
  const existing = cache.get(key);
  if (existing) return existing;
  const formatter = create();
  if (cache.size >= 48) cache.delete(cache.keys().next().value!);
  cache.set(key, formatter);
  return formatter;
}

export function formatI18nDate(value:Date|string|number,language:Language,options:Intl.DateTimeFormatOptions={month:'long',day:'numeric'}){
  const date=value instanceof Date?value:new Date(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?`${value}T12:00:00+09:00`:value);
  const key = `${language}:${JSON.stringify(options)}`;
  return cachedFormat(dateFormats,key,()=>new Intl.DateTimeFormat(localeFor(language),{timeZone:'Asia/Seoul',...options,hour12:undefined,hourCycle:'h23'})).format(date);
}
export function formatI18nNumber(value:number,language:Language,options?:Intl.NumberFormatOptions){
  const key = `${language}:${JSON.stringify(options)}`;
  return cachedFormat(numberFormats,key,()=>new Intl.NumberFormat(localeFor(language),options)).format(value);
}
export function formatI18nCurrency(value:number,language:Language){return formatI18nNumber(value,language,{style:'currency',currency:'KRW',maximumFractionDigits:0});}

registerEnglishMessages(messagesEn);
