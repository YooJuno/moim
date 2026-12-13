import { test,expect,type Page } from '@playwright/test';
test.use({timezoneId:'Asia/Seoul'});
async function setTime(page:Page, time:string) {
  await page.clock.setFixedTime(new Date(time));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}
test('MVP opens at the event end, alerts attendees and closes exactly one hour later',async({page})=>{
 await setTime(page,'2026-10-24T12:00:00+09:00');await page.goto('/calendar?event=event-coffee');
 const section=page.getByRole('region',{name:'MVP 투표',exact:true});
 await expect(section.getByRole('button',{name:'투표 시작',exact:true})).toBeVisible();
 await expect(section.locator('.mvp-candidate')).toHaveCount(0);
 expect((await section.boundingBox())!.height).toBeLessThan(60);
 await setTime(page,'2026-10-27T15:50:00+09:00');
 await expect(section.locator('.mvp-candidate')).toHaveCount(0);await expect(page.locator('.mvp-alert')).toHaveCount(0);
 await setTime(page,'2026-10-27T16:00:00+09:00');
 await expect(page.locator('.mvp-alert')).toContainText('MVP 투표 시작');await expect(section.getByText('투표 중',{exact:true})).toBeVisible();
 await expect(section.locator('.mvp-submit')).toContainText('17:00 마감');
 await section.getByRole('button',{name:'이준호 MVP 선택'}).click();await section.getByRole('button',{name:'투표하기',exact:true}).click();await expect(section).toContainText('응답 1명');await expect(page.locator('.mvp-alert')).toHaveCount(0);
 await page.reload();await expect(page.getByRole('region',{name:'MVP 투표'}).getByRole('button',{name:'이준호 MVP 선택'})).toHaveAttribute('aria-pressed','true');
 await setTime(page,'2026-10-27T16:59:59+09:00');await expect(section.getByText('투표 중',{exact:true})).toBeVisible();
 await setTime(page,'2026-10-27T17:00:00+09:00');
 await expect(section.locator('.mvp-candidate')).toHaveCount(0);
 await section.getByRole('button',{name:'MVP 투표 결과 보기',exact:true}).click();
 await expect(section.getByText('마감',{exact:true})).toBeVisible();
 await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
});
test('attendees see no MVP section before voting unless they open the shared link',async({page})=>{
 await page.setViewportSize({width:320,height:720});
 await setTime(page,'2026-10-24T12:00:00+09:00');
 await page.goto('/profile');
 await page.getByRole('button',{name:'저장하기',exact:true}).click();
 await page.evaluate(()=>{
  const data=JSON.parse(localStorage.getItem('moim-demo-v1')!);
  data.members.find((member:{id:string})=>member.id==='demo-me').role='member';
  localStorage.setItem('moim-demo-v1',JSON.stringify(data));
 });
 await page.goto('/calendar?event=event-coffee&mvp=1');
 const section=page.getByRole('region',{name:'MVP 투표',exact:true});
 await expect(section.getByText('예정',{exact:true})).toBeVisible();
 await expect(section).toContainText('16:00');
 await expect(section.locator('.mvp-candidate')).toHaveCount(0);
 await page.getByRole('button',{name:'일정 보기',exact:true}).click();
 await expect(section).toHaveCount(0);
 await expect(page.getByRole('button',{name:'MVP 투표 바로가기',exact:true})).toHaveCount(0);
 await setTime(page,'2026-10-27T16:00:00+09:00');
 await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeEnabled();
});
test('nonattendees receive no MVP notification and cannot vote',async({page})=>{
 await setTime(page,'2026-10-24T12:00:00+09:00');await page.goto('/calendar?event=event-coffee');await page.getByRole('button',{name:'참석 여부 변경',exact:true}).click();await page.getByRole('button',{name:'어려워요',exact:true}).click();await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('불참');await setTime(page,'2026-10-27T16:00:00+09:00');const section=page.getByRole('region',{name:'MVP 투표'});await expect(section).toContainText('참석자로 등록한 멤버만');await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();await expect(page.locator('.mvp-alert')).toHaveCount(0);
});
test('the shared MVP link lands directly on the vote after login', async ({page}) => {
 await setTime(page,'2026-10-24T12:00:00+09:00');
 await page.goto('/calendar?event=event-coffee');
 await page.getByRole('button',{name:'MVP 투표 공유',exact:true}).click();
 const share = page.getByRole('dialog',{name:'MVP 투표 공유',exact:true});
 const url = await share.getByRole('textbox',{name:'공유 링크'}).inputValue();
 expect(url).toBe(`${new URL(page.url()).origin}/calendar?event=event-coffee&mvp=1`);
 await expect(share.getByRole('img',{name:'공유 QR 코드'})).toBeVisible();
 await page.route('**/src/lib/store.tsx*', async route => {
  const response = await route.fetch();
  const source = await response.text();
  await route.fulfill({response,body:source.replace('useState(true)','useState(false)')});
 });
 await page.goto(url);
 await expect(page.getByRole('heading',{name:'로그인',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'데모 둘러보기',exact:true}).click();
 const vote = page.getByRole('region',{name:'MVP 투표',exact:true});
 await expect(vote.getByText('예정',{exact:true})).toBeInViewport();
 await expect(page.getByRole('button',{name:'참여해요',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'일정 보기',exact:true}).click();
 await expect(page.getByRole('button',{name:'참석 여부 변경',exact:true})).toBeVisible();
});
test('an administrator can start early, close voting, and see the closed results after reload', async ({page}) => {
 await setTime(page,'2026-10-24T12:00:00+09:00');
 await page.goto('/calendar?event=event-coffee&mvp=1');
 const vote = page.getByRole('region',{name:'MVP 투표',exact:true});
 await setTime(page,'2026-10-27T15:45:00+09:00');
 await vote.getByRole('button',{name:'투표 시작',exact:true}).click();
 await expect(vote.locator('.mvp-submit')).toContainText('16:45 마감');
 await vote.getByRole('button',{name:'이준호 MVP 선택'}).click();
 await vote.getByRole('button',{name:'투표하기',exact:true}).click();
 await expect(vote).toContainText('응답 1명');
 await vote.getByRole('button',{name:'투표 종료',exact:true}).click();
 await page.getByRole('dialog',{name:'MVP 투표를 종료할까요?',exact:true}).getByRole('button',{name:'투표 종료',exact:true}).click();
 await page.reload();
 await setTime(page,'2026-10-27T16:15:00+09:00');
 await expect(vote.getByText('마감',{exact:true})).toBeVisible();
 await expect(vote.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
 await expect(vote.getByRole('button',{name:'투표 시작',exact:true})).toHaveCount(0);
 await expect(vote).toContainText('응답 1명');
});
test('confirming availability automatically enrolls full-range respondents for MVP, with explicit opt-out preserved',async({page})=>{
 await setTime(page,'2026-10-24T12:00:00+09:00');
 await page.goto('/polls?poll=poll-weekend');
 await page.getByRole('dialog').locator('.poll-time-cell').first().click();
 await page.getByRole('dialog').getByRole('button',{name:'선택 저장하기',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('button',{name:'선택 수정하기',exact:true})).toBeVisible();
 await page.evaluate(()=>{
  const data=JSON.parse(localStorage.getItem('moim-demo-v1')!);
  const slots=[{id:'auto-a',date:'2026-10-25',start:'18:00',end:'19:00'},{id:'auto-b',date:'2026-10-25',start:'19:00',end:'20:00'},{id:'auto-c',date:'2026-10-25',start:'20:00',end:'21:00'}];
  const now=new Date().toISOString();
  data.polls.push({id:'auto-poll',title:'자동 참석 MVP',description:'',slots,slotIds:slots.map(slot=>slot.id),deadline:null,status:'open',creatorId:'demo-me',createdAt:now,updatedAt:now});
  for(const [memberId,slotIds] of [['demo-me',['auto-a','auto-b','auto-c']],['m-jun',['auto-a','auto-b','auto-c']],['m-seo',['auto-a','auto-c']],['m-new',['auto-a','auto-b','auto-c']]]){
   data.votes.push({id:`auto-poll_${memberId}`,pollId:'auto-poll',memberId,slotIds,updatedAt:now});
  }
  localStorage.setItem('moim-demo-v1',JSON.stringify(data));
 });
 await page.goto('/polls?poll=auto-poll');
 await page.getByRole('dialog').getByRole('button',{name:'일정 확정',exact:true}).click();
 const confirmation=page.getByRole('dialog');
 await confirmation.getByLabel('종료 시간',{exact:true}).selectOption({label:'21:00 · 180분'});
 await confirmation.getByRole('textbox',{name:/^장소/}).fill('서울 농구장');
 await confirmation.getByRole('button',{name:'확정하기',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 const confirmed=await page.evaluate(()=>{
  const data=JSON.parse(localStorage.getItem('moim-demo-v1')!);
  const event=data.events.find((event:{pollId?:string})=>event.pollId==='auto-poll');
  return {event,rsvps:data.rsvps.filter((rsvp:{eventId:string})=>rsvp.eventId===event.id)};
 });
 expect(confirmed.rsvps.map((rsvp:{memberId:string})=>rsvp.memberId).sort()).toEqual(['demo-me','m-jun']);
 expect(confirmed.rsvps.every((rsvp:{status:string})=>rsvp.status==='going')).toBe(true);
 await page.goto(`/calendar?event=${confirmed.event.id}`);
 await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('참여 예정');
 const section=page.getByRole('region',{name:'MVP 투표'});
 await expect(section.locator('.mvp-candidate')).toHaveCount(0);
 await setTime(page,'2026-10-25T21:00:00+09:00');
 await expect(page.locator('.mvp-alert')).toContainText('MVP 투표 시작');
 await expect(section.locator('.mvp-candidate')).toHaveCount(2);
 await expect(section.getByRole('button',{name:'박서연 MVP 선택'})).toHaveCount(0);
 await section.getByRole('button',{name:'이준호 MVP 선택'}).click();
 await section.getByRole('button',{name:'투표하기',exact:true}).click();
 await expect(section).toContainText('응답 1명');
 await page.getByRole('button',{name:'참석 여부 변경',exact:true}).click();
 await page.getByRole('button',{name:'어려워요',exact:true}).click();
 await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('불참');
 await page.reload();
 await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('불참');
 await expect(section).toContainText('참석자로 등록한 멤버만');
 await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
 await expect(page.locator('.mvp-alert')).toHaveCount(0);
});

test('an administrator can manage guest and member candidates from the MVP ballot', async ({page}) => {
 await page.setViewportSize({width:375,height:720});
 await setTime(page,'2026-10-24T12:00:00+09:00');
 await page.goto('/calendar?event=event-coffee&mvp=1');
 await setTime(page,'2026-10-27T16:10:00+09:00');
 const vote = page.getByRole('region',{name:'MVP 투표',exact:true});
 const manage = () => vote.getByRole('button',{name:'MVP 후보 관리',exact:true}).click();
 const manager = page.getByRole('dialog',{name:'MVP 후보 관리',exact:true});
 await manage();
 await manager.getByRole('textbox',{name:'게스트 이름'}).fill('충호');
 await manager.getByRole('button',{name:'게스트 후보 추가'}).click();
 await expect(manager.getByRole('button',{name:'충호 후보 삭제'})).toBeVisible();
 await manager.getByRole('combobox',{name:'모임 멤버'}).selectOption({label:'최도윤'});
 await manager.getByRole('button',{name:'멤버 후보 추가'}).click();
 await expect(manager.getByRole('button',{name:'최도윤 후보 삭제'})).toBeVisible();
 await page.keyboard.press('Escape');
 await vote.getByRole('button',{name:'충호 MVP 선택'}).click();
 await vote.getByRole('button',{name:'투표하기',exact:true}).click();
 await expect(vote).toContainText('응답 1명');
 await page.reload();
 await expect(vote.getByRole('button',{name:'충호 MVP 선택'})).toHaveAttribute('aria-pressed','true');

 await manage();
 for (const name of ['충호','최도윤','이준호']) {
  await manager.getByRole('button',{name:`${name} 후보 삭제`,exact:true}).click();
  await page.getByRole('dialog',{name:`${name}님을 후보에서 뺄까요?`,exact:true}).getByRole('button',{name:'삭제',exact:true}).click();
  await expect(manager.getByRole('button',{name:`${name} 후보 삭제`,exact:true})).toHaveCount(0);
 }
 await page.keyboard.press('Escape');
 await expect(vote).toContainText('응답 0명');
 await expect(vote.getByRole('button',{name:'충호 MVP 선택'})).toHaveCount(0);
 await expect(vote.getByRole('button',{name:'이준호 MVP 선택'})).toHaveCount(0);
 await vote.getByRole('button',{name:'정하은 MVP 선택'}).click();
 await vote.getByRole('button',{name:'투표하기',exact:true}).click();
 await expect(vote).toContainText('응답 1명');
});
