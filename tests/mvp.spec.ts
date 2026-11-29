import { test,expect } from '@playwright/test';
test.use({timezoneId:'Asia/Seoul'});
test('MVP opens at the event end, alerts attendees and closes exactly one hour later',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));await page.goto('/calendar?event=event-coffee');
 const section=page.getByRole('region',{name:'MVP 투표'}); // semantic section with aria-label
 await expect(section.getByText('예정',{exact:true})).toBeVisible();await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
 await page.clock.setFixedTime(new Date('2026-10-27T15:50:00+09:00'));
 await expect(section.getByText('예정',{exact:true})).toBeVisible();await expect(page.locator('.mvp-alert')).toHaveCount(0);
 await page.clock.setFixedTime(new Date('2026-10-27T16:00:00+09:00'));
 await expect(page.locator('.mvp-alert')).toContainText('MVP 투표 시작');await expect(section.getByText('투표 중',{exact:true})).toBeVisible();
 await expect(section.locator('.mvp-submit')).toContainText('17:00 마감');
 await section.getByRole('button',{name:'이준호 MVP 선택'}).click();await section.getByRole('button',{name:'투표하기',exact:true}).click();await expect(section).toContainText('응답 1명');await expect(page.locator('.mvp-alert')).toHaveCount(0);
 await page.reload();await expect(page.getByRole('region',{name:'MVP 투표'}).getByRole('button',{name:'이준호 MVP 선택'})).toHaveAttribute('aria-pressed','true');
 await page.clock.setFixedTime(new Date('2026-10-27T16:59:59+09:00'));await expect(section.getByText('투표 중',{exact:true})).toBeVisible();
 await page.clock.setFixedTime(new Date('2026-10-27T17:00:00+09:00'));await expect(section.getByText('마감',{exact:true})).toBeVisible();await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
});
test('nonattendees receive no MVP notification and cannot vote',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));await page.goto('/calendar?event=event-coffee');await page.getByRole('button',{name:'어려워요',exact:true}).click();await expect(page.getByText('불참으로 등록했어요.',{exact:false})).toBeVisible();await page.clock.setFixedTime(new Date('2026-10-27T16:00:00+09:00'));const section=page.getByRole('region',{name:'MVP 투표'});await expect(section).toContainText('참석자로 등록한 멤버만');await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();await expect(page.locator('.mvp-alert')).toHaveCount(0);
});
test('confirming availability automatically enrolls full-range respondents for MVP, with explicit opt-out preserved',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));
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
 await expect(page.getByRole('button',{name:'참여해요',exact:true})).toHaveAttribute('aria-pressed','true');
 const section=page.getByRole('region',{name:'MVP 투표'});
 await expect(section.locator('.mvp-candidate')).toHaveCount(2);
 await expect(section.getByRole('button',{name:'박서연 MVP 선택'})).toHaveCount(0);
 await page.clock.setFixedTime(new Date('2026-10-25T21:00:00+09:00'));
 await expect(page.locator('.mvp-alert')).toContainText('MVP 투표 시작');
 await section.getByRole('button',{name:'이준호 MVP 선택'}).click();
 await section.getByRole('button',{name:'투표하기',exact:true}).click();
 await expect(section).toContainText('응답 1명');
 await page.getByRole('button',{name:'어려워요',exact:true}).click();
 await page.reload();
 await expect(page.getByRole('button',{name:'어려워요',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(section).toContainText('참석자로 등록한 멤버만');
 await expect(section.getByRole('button',{name:'이준호 MVP 선택'})).toBeDisabled();
 await expect(page.locator('.mvp-alert')).toHaveCount(0);
});
