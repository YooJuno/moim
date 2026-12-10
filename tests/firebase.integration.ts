import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { chooseBirthday } from './helpers/birthday';
import { bankPlan } from './helpers/bank-plan';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc, writeBatch } from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

const password='local-integration-password';
const leaderEmail='leader-integration@example.com';
const pendingEmail='pending-integration@example.com';
let environment: RulesTestEnvironment;
let leaderId:string;
let pendingId:string;

test('signed-out startup defers the member app, and member pages subscribe to their data on first visit', async ({page}) => {
  const scripts = new Set<string>();
  const watched = new Set<string>();
  page.on('request', request => {
    const url = new URL(request.url());
    scripts.add(url.pathname);
    if (!url.pathname.endsWith('Firestore/Listen/channel')) return;
    const body = new URLSearchParams(request.postData() ?? '');
    for (const value of body.values()) {
      for (const match of value.matchAll(/"collectionId"\s*:\s*"([^"]+)"/g)) watched.add(match[1]);
    }
  });
  await page.goto('/');
  await expect(page.getByRole('heading', {name:'로그인',exact:true})).toBeVisible();
  expect(scripts.has('/src/MemberApp.tsx')).toBe(false);
  await login(page,leaderEmail);
  await expect(page.getByRole('heading', {name:'Firebase 연동 검증',exact:true})).toBeVisible();
  await expect.poll(() => watched.has('events')).toBe(true);
  for (const collection of ['posts','comments','ledger','places','ballots','ballotResponses']) expect(watched.has(collection)).toBe(false);
  await page.locator('.desktop-nav').getByRole('link', {name:'게시판',exact:true}).click();
  await expect(page.locator('.board-post-row').filter({hasText:'열람용 공지'})).toBeVisible();
  expect(watched.has('posts')).toBe(true);
  expect(watched.has('ledger')).toBe(false);
  await page.locator('.desktop-nav').getByRole('link', {name:'회계 장부',exact:true}).click();
  await expect(page.getByRole('heading', {name:'회계 장부',exact:true})).toBeVisible();
  expect(watched.has('ledger')).toBe(true);
});

test('an Auth network failure during an atomic read returns without poisoning Firestore retries', async ({page})=>{
  await login(page,leaderEmail);
  const result=await page.evaluate(async()=>{
    const {auth,db}=await import('/src/lib/firebase.ts');
    const {runAppTransaction}=await import('/src/lib/transaction.ts');
    const source=await(await fetch('/src/lib/transaction.ts')).text();
    const path=source.match(/from\s+["']([^"']*firebase_firestore[^"']*)["']/)?.[1];
    if(!path||!auth?.currentUser||!db)throw Error('Test session unavailable');
    const sdk=await import(path),actor=auth.currentUser,original=actor.getIdToken;
    let code='unexpected-success';
    actor.getIdToken=async()=>{throw Object.assign(new Error('Synthetic offline token refresh'),{name:'FirebaseError',code:'auth/network-request-failed'});};
    try{await runAppTransaction(db,async transaction=>transaction.get(sdk.doc(db,'members',actor.uid)));}
    catch(error){code=(error as {code:string}).code;}
    finally{actor.getIdToken=original;}
    const snapshot=await runAppTransaction(db,async transaction=>transaction.get(sdk.doc(db,'members',actor.uid)));
    return {code,recovered:snapshot.exists()};
  });
  expect(result).toEqual({code:'auth/network-request-failed',recovered:true});
});

test('monthly poll deletion commits through Firebase after the confirmation button', async ({page})=>{
  const now=new Date().toISOString();
  await environment.withSecurityRulesDisabled(async context=>{
    const {setDoc}=await import('firebase/firestore');
    const slots=[{id:'keep-slot',date:'2026-11-07',start:'08:00',end:'09:00'}];
    await setDoc(doc(context.firestore(),'polls','keep-november'),{id:'keep-november',title:'유지할 11월 일정',description:'',slots,slotIds:['keep-slot'],deadline:null,deadlineAt:null,status:'open',creatorId:leaderId,createdAt:now,updatedAt:now});
  });
  await login(page,leaderEmail);
  await page.goto('/polls?create=1');
  const editor=page.getByRole('dialog',{name:'새 일정 투표',exact:true});
  await editor.getByLabel('취합 월',{exact:true}).fill('2026-12');
  await editor.getByRole('button',{name:'주말·공휴일 자동 선택',exact:true}).click();
  await editor.getByLabel('투표 제목').fill('Firebase 12월 삭제 검증');
  await editor.getByLabel('공통 시간 1 시작',{exact:true}).fill('08:00');
  await editor.getByLabel('공통 시간 1 종료',{exact:true}).selectOption('22:00');
  await editor.getByRole('button',{name:'투표 만들기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Firebase 12월 삭제 검증');
  const id=new URL(page.url()).searchParams.get('poll')!;
  await environment.withSecurityRulesDisabled(async context=>{
    expect((await getDoc(doc(context.firestore(),'polls',id))).data()?.slots).toHaveLength(126);
  });
  await page.getByRole('button',{name:'투표 메뉴',exact:true}).click();
  await page.getByRole('menuitem',{name:'투표 삭제',exact:true}).click();
  await page.getByRole('dialog',{name:'투표를 삭제할까요?',exact:true}).getByRole('button',{name:'삭제하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.toast').last()).toHaveText('투표를 삭제했어요.');
  await page.reload();
  await expect(page.locator('.poll-card').filter({hasText:'Firebase 12월 삭제 검증'})).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context=>{
    expect((await getDoc(doc(context.firestore(),'polls',id))).exists()).toBe(false);
    expect((await getDoc(doc(context.firestore(),'polls','keep-november'))).data()?.title).toBe('유지할 11월 일정');
  });
});

test('real Firebase poll confirmation atomically enrolls full-range attendees and preserves their later opt-out',async({page})=>{
  const now=new Date().toISOString(),future=new Date();future.setDate(future.getDate()+7);
  const date=`${future.getFullYear()}-${String(future.getMonth()+1).padStart(2,'0')}-${String(future.getDate()).padStart(2,'0')}`;
  const pollId='automatic-attendance';
  const fullIds=[leaderId,...Array.from({length:20},(_,index)=>`full-range-${index}`)];
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore(),batch=writeBatch(db);
    const slots=[{id:'full-a',date,start:'18:00',end:'19:00'},{id:'full-b',date,start:'19:00',end:'20:00'},{id:'full-c',date,start:'20:00',end:'21:00'}];
    batch.set(doc(db,'polls',pollId),{id:pollId,title:'자동 참석 연동 검증',description:'',slots,slotIds:slots.map(slot=>slot.id),deadline:null,deadlineAt:null,status:'open',creatorId:leaderId,createdAt:now,updatedAt:now});
    for(const memberId of [...fullIds,'partial-range','empty-range']){
      if(memberId!==leaderId)batch.set(doc(db,'members',memberId),{id:memberId,name:memberId,email:`${memberId}@example.com`,role:'member',status:'active',canCreatePoll:false,joinedAt:now});
    }
    for(const memberId of [...fullIds,'partial-range','empty-range',pendingId]){
      const slotIds=memberId==='partial-range'?['full-a','full-c']:memberId==='empty-range'?[]:slots.map(slot=>slot.id);
      batch.set(doc(db,'votes',`${pollId}_${memberId}`),{id:`${pollId}_${memberId}`,pollId,memberId,slotIds,updatedAt:now});
    }
    await batch.commit();
  });
  await login(page,leaderEmail);
  await page.goto(`/polls?poll=${pollId}`);
  await page.getByRole('dialog').getByRole('button',{name:'일정 확정',exact:true}).click();
  await page.getByRole('dialog').getByLabel('종료 시간',{exact:true}).selectOption({label:'21:00 · 180분'});
  await page.getByRole('dialog').getByRole('textbox',{name:/^장소/}).fill('테스트 농구장');
  await page.getByRole('button',{name:'확정하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  let eventId='';
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();eventId=(await getDoc(doc(db,'polls',pollId))).data()!.eventId;
    for(const memberId of fullIds)expect((await getDoc(doc(db,'rsvps',`${eventId}_${memberId}`))).data()).toMatchObject({eventId,memberId,status:'going'});
    for(const memberId of ['partial-range','empty-range',pendingId])expect((await getDoc(doc(db,'rsvps',`${eventId}_${memberId}`))).exists()).toBe(false);
  });
  await page.goto(`/calendar?event=${eventId}`);
  const mvp = page.getByRole('region',{name:'MVP 투표',exact:true});
  await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('참여 예정');
  await expect(mvp.locator('.mvp-candidate')).toHaveCount(0);
  await mvp.getByRole('button',{name:'투표 시작',exact:true}).click();
  await mvp.locator('.mvp-candidate').first().waitFor();
  await expect(mvp.locator('.mvp-candidate')).toHaveCount(fullIds.length);
  await page.getByRole('button',{name:'참석 여부 변경',exact:true}).click();
  await expect(page.getByRole('button',{name:'참여해요',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'어려워요',exact:true}).click();
  await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('불참');
  await page.reload();
  await expect(page.getByRole('region',{name:'참석 여부',exact:true})).toContainText('불참');
  await expect(mvp.locator('.mvp-candidate')).toHaveCount(fullIds.length-1);
});

test('a shared link requires login and complete signup, then joins without approval when open membership is enabled',async({page})=>{
  const email='invite-join@example.com',uid=await createAccount(email),now=new Date().toISOString();
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore(),batch=writeBatch(db);
    batch.update(doc(db,'settings','club'),{requireApproval:false});
    const slots=[{id:'join-slot',date:'2026-12-13',start:'13:00',end:'14:00'}];
    batch.set(doc(db,'polls','join-poll'),{id:'join-poll',title:'초대 링크 가입 검증',description:'',slots,slotIds:['join-slot'],deadline:null,deadlineAt:null,status:'open',creatorId:leaderId,createdAt:now,updatedAt:now});
    await batch.commit();
  });
  try{
    await page.goto('/polls?poll=join-poll');
    await expect(page.getByRole('heading',{name:'로그인',exact:true})).toBeVisible();
    await login(page,email);
    await page.goto('/polls?poll=join-poll');
    await expect(page.getByRole('heading',{name:'가입 정보',exact:true})).toBeVisible();
    await environment.withSecurityRulesDisabled(async context=>{
      expect((await getDoc(doc(context.firestore(),'members',uid))).data()?.status).toBe('pending');
    });
    await page.getByRole('textbox',{name:/^이름/}).fill('김초대');
    await page.getByRole('textbox',{name:/^전화번호/}).fill('010-1234-5678');
    await page.getByRole('textbox',{name:/^거주 지역/}).fill('서울 중랑구');
    await chooseBirthday(page,'02-20');
    await page.getByRole('button',{name:'저장하고 계속',exact:true}).click();
    const poll=page.getByRole('dialog',{name:'초대 링크 가입 검증',exact:true});
    await expect(poll.locator('.poll-time-cell')).toBeEnabled();
    await poll.locator('.poll-time-cell').click();
    await poll.getByRole('button',{name:'선택 저장하기',exact:true}).click();
    await expect(poll.getByRole('button',{name:'선택 수정하기',exact:true})).toBeVisible();
    await environment.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      expect((await getDoc(doc(db,'members',uid))).data()).toMatchObject({name:'김초대',status:'active',role:'member',canCreatePoll:false,phone:'010-1234-5678',area:'서울 중랑구',birthday:'02-20'});
      expect((await getDoc(doc(db,'votes',`join-poll_${uid}`))).data()?.slotIds).toEqual(['join-slot']);
    });
    await page.reload();await expect(poll.locator('.poll-time-cell')).toBeEnabled();
    await expect(page.locator('.pending-access')).toHaveCount(0);
    const legacyEmail='legacy-invite@example.com',legacyId=await createAccount(legacyEmail);
    await environment.withSecurityRulesDisabled(async context=>{
      const db=context.firestore(),batch=writeBatch(db);
      batch.set(doc(db,'members',legacyId),{id:legacyId,name:'기존 신청자',email:legacyEmail,role:'member',status:'pending',canCreatePoll:false,joinedAt:now,birthday:'03-15'});
      batch.set(doc(db,'profiles',legacyId),{id:legacyId,phone:'010-1234-5678',area:'서울 중랑구'});
      await batch.commit();
    });
    await login(page,legacyEmail);
    await expect.poll(async()=>{let status:string|undefined;await environment.withSecurityRulesDisabled(async context=>{status=(await getDoc(doc(context.firestore(),'members',legacyId))).data()?.status;});return status;}).toBe('active');
    await environment.withSecurityRulesDisabled(async context=>{
      expect((await getDoc(doc(context.firestore(),'profiles',legacyId))).data()?.birthday).toBe('03-15');
    });
  }finally{
    await environment.withSecurityRulesDisabled(async context=>{await updateDoc(doc(context.firestore(),'settings','club'),{requireApproval:true});});
  }
});

test('open poll, event and ledger editors cannot recreate records deleted in another session', async ({ page }) => {
  const now = new Date().toISOString();
  const day = new Date(); day.setDate(day.getDate() + 4);
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const pollId = 'deleted-editor-poll'; const eventId = 'deleted-editor-event'; const entryId = 'deleted-editor-ledger';
  await environment.withSecurityRulesDisabled(async context => {
    const { setDoc, Timestamp } = await import('firebase/firestore'); const db = context.firestore();
    const slots = [{ id: 'editor-slot', date, start: '18:00', end: '19:00' }];
    await setDoc(doc(db, 'polls', pollId), { id: pollId, title: '삭제 중 투표 편집', description: '', slots, slotIds: slots.map(slot => slot.id), deadline: null, deadlineAt: null, status: 'open', creatorId: leaderId, createdAt: now, updatedAt: now, slotMinutes: 60 });
    await setDoc(doc(db, 'events', eventId), { id: eventId, title: '삭제 중 일정 편집', description: '', date, start: '18:00', end: '19:00', endAt: Timestamp.fromDate(new Date(`${date}T19:00:00+09:00`)), location: '서울 중랑구', creatorId: leaderId, createdAt: now });
    await setDoc(doc(db, 'ledger', entryId), { id: entryId, type: 'income', category: '회비', amount: 20000, date, description: '삭제 중 회계 편집', creatorId: leaderId, createdAt: now, updatedAt: now });
  });
  const remove = async (collection: string, id: string) => environment.withSecurityRulesDisabled(async context => { const { deleteDoc } = await import('firebase/firestore'); await deleteDoc(doc(context.firestore(), collection, id)); });
  await login(page, leaderEmail);
  await page.goto(`/polls?poll=${pollId}`);
  await page.getByRole('dialog').getByRole('button', { name: '투표 메뉴', exact: true }).click();
  await page.getByRole('dialog').getByRole('menuitem', { name: '투표 수정', exact: true }).click();
  await remove('polls', pollId);
  await expect(page.locator('.poll-card').filter({ hasText: '삭제 중 투표 편집' })).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: '수정하고 열기', exact: true }).click();
  await expect(page.getByText('이미 삭제된 투표예요. 목록에서 다시 확인해 주세요.', { exact: true })).toBeVisible();

  await page.goto(`/calendar?event=${eventId}`);
  await page.getByRole('dialog').getByRole('button', { name: '일정 수정', exact: true }).click();
  await remove('events', eventId);
  await expect(page.locator('.event-agenda-card').filter({ hasText: '삭제 중 일정 편집' })).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: '수정하기', exact: true }).click();
  await expect(page.getByText('이미 삭제된 일정이에요. 캘린더에서 다시 확인해 주세요.', { exact: true })).toBeVisible();

  await page.goto('/ledger');
  await page.locator('.ledger-all-months').click();
  await page.getByRole('button', { name: '삭제 중 회계 편집 수정', exact: true }).click();
  await remove('ledger', entryId);
  await expect(page.locator('.ledger-row').filter({ hasText: '삭제 중 회계 편집' })).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('이미 삭제된 회계 내역이에요. 목록에서 다시 확인해 주세요.', { exact: true })).toBeVisible();
  await environment.withSecurityRulesDisabled(async context => { for (const [collection, id] of [['polls', pollId], ['events', eventId], ['ledger', entryId]]) expect((await getDoc(doc(context.firestore(), collection, id))).exists()).toBe(false); });
});

test('bank import uses the real Firestore transaction and preserves concurrent duplicate records',async({page})=>{
  const plan=await bankPlan();
  await page.route('**/src/lib/read-bank-file.ts*',route=>route.fulfill({contentType:'text/javascript',body:`export async function readBankFile(){return ${JSON.stringify(plan)};}`}));
  await login(page,leaderEmail);await page.goto('/ledger');
  await page.getByRole('button',{name:'엑셀 가져오기',exact:true}).click();let dialog=page.getByRole('dialog');
  await dialog.getByLabel('거래내역 엑셀',{exact:true}).setInputFiles({name:'bank.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture')});await dialog.getByRole('button',{name:'내역 확인',exact:true}).click();await expect(dialog.getByRole('button',{name:'2건 반영',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'2건 반영',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context=>{
    for(const row of plan.transactions)expect((await getDoc(doc(context.firestore(),'ledger',row.id))).data()).toMatchObject({amount:row.amount,description:row.description,memo:row.memo,creatorId:leaderId});
    await updateDoc(doc(context.firestore(),'ledger',plan.transactions[0].id),{memo:'수정 보존'});
  });
  await page.getByRole('button',{name:'엑셀 가져오기',exact:true}).click();dialog=page.getByRole('dialog');await dialog.getByLabel('거래내역 엑셀',{exact:true}).setInputFiles({name:'new-export.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture')});await dialog.getByRole('button',{name:'내역 확인',exact:true}).click();await expect(dialog.getByRole('button',{name:'0건 반영',exact:true})).toBeDisabled();
  await environment.withSecurityRulesDisabled(async context=>{expect((await getDoc(doc(context.firestore(),'ledger',plan.transactions[0].id))).data()!.memo).toBe('수정 보존');});
});

test('ledger editing preserves a newer change from another session', async ({ page }) => {
  const id = 'concurrent-ledger-edit'; const now = new Date().toISOString();
  await environment.withSecurityRulesDisabled(async context => { const { setDoc } = await import('firebase/firestore'); await setDoc(doc(context.firestore(), 'ledger', id), { id, type: 'income', category: '회비', amount: 20000, date: now.slice(0, 10), description: '동시 수정 회계 내역', creatorId: leaderId, createdAt: now, updatedAt: now }); });
  await login(page, leaderEmail); await page.goto('/ledger');
  await page.getByRole('button', { name: '전체 보기', exact: true }).click();
  await page.getByRole('button', { name: '동시 수정 회계 내역 수정', exact: true }).click();
  await page.getByRole('dialog').getByLabel('금액').fill('30000');
  await environment.withSecurityRulesDisabled(async context => { await updateDoc(doc(context.firestore(), 'ledger', id), { amount: 25000, description: '다른 세션에서 수정한 내역', updatedAt: new Date(Date.now() + 1000).toISOString() }); });
  await expect(page.locator('.ledger-row').filter({ hasText: '다른 세션에서 수정한 내역' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('다른 변경이 있어요. 회계 내역을 다시 확인해 주세요.', { exact: true })).toBeVisible();
  await environment.withSecurityRulesDisabled(async context => { expect((await getDoc(doc(context.firestore(), 'ledger', id))).data()).toMatchObject({ amount: 25000, description: '다른 세션에서 수정한 내역' }); });
});

test('an editor cannot recreate a post deleted by another session', async ({ page }) => {
  await environment.withSecurityRulesDisabled(async context => {
    const { setDoc } = await import('firebase/firestore');
    const original = (await getDoc(doc(context.firestore(), 'posts', 'pending-readable-post'))).data()!;
    await setDoc(doc(context.firestore(), 'posts', 'deleted-while-editing'), { ...original, id: 'deleted-while-editing', title: '삭제 중인 글 수정' });
  });
  await login(page, leaderEmail);
  await page.goto('/board?post=deleted-while-editing');
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '게시글 관리', exact: true }).click();
  await dialog.getByRole('button', { name: '수정하기', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('내용').fill('삭제 후 저장을 시도하는 내용');
  await environment.withSecurityRulesDisabled(async context => { const { deleteDoc } = await import('firebase/firestore'); await deleteDoc(doc(context.firestore(), 'posts', 'deleted-while-editing')); });
  await dialog.getByRole('button', { name: '수정 완료', exact: true }).click();
  await expect(page.getByText('이미 삭제된 게시글이에요. 목록에서 다시 확인해 주세요.', { exact: true })).toBeVisible();
  await environment.withSecurityRulesDisabled(async context => { expect((await getDoc(doc(context.firestore(), 'posts', 'deleted-while-editing'))).exists()).toBe(false); });
});

test('restored Auth session collects required signup details before returning to a shared poll', async ({ page }) => {
  const email = 'interrupted-signin@example.com';
  const id = await createAccount(email);
  const pollId = 'signup-shared-poll', now = new Date().toISOString();
  await environment.withSecurityRulesDisabled(async context => {
    const { setDoc } = await import('firebase/firestore');
    const slots = [{ id: 'signup-slot', date: now.slice(0,10), start: '18:00', end: '19:00' }];
    await setDoc(doc(context.firestore(),'polls',pollId),{id:pollId,title:'가입 후 바로 참여할 투표',description:'',slots,slotIds:['signup-slot'],deadline:null,deadlineAt:null,status:'open',creatorId:leaderId,createdAt:now,updatedAt:now,slotMinutes:60});
  });
  await login(page, email);await page.goto(`/polls?poll=${pollId}`);
  await expect(page.getByRole('heading', { name: '가입 정보', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context => {
    expect((await getDoc(doc(context.firestore(), 'members', id))).data()).toMatchObject({ id, email, role: 'member', status: 'pending', canCreatePoll: false });
    expect((await getDoc(doc(context.firestore(), 'profiles', id))).data()).toEqual({ id, phone: '', area: '' });
  });
  await page.getByLabel(/^이름/).fill('가입 확인');await page.getByLabel(/^전화번호/).fill('010-1234-5678');
  await page.getByLabel(/^거주 지역/).fill('서울 중랑구');await chooseBirthday(page,'02-20');
  await page.getByRole('button', { name: '저장하고 계속', exact: true }).click();
  await expect(page.locator('.pending-access')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('가입 후 바로 참여할 투표');
  await expect(page.locator('.poll-time-cell').first()).toBeDisabled();
  await page.reload();await expect(page.getByRole('dialog')).toHaveAccessibleName('가입 후 바로 참여할 투표');
  await environment.withSecurityRulesDisabled(async context => {
    expect((await getDoc(doc(context.firestore(), 'members', id))).data()).toMatchObject({ name:'가입 확인',birthday:'02-20',role:'member',status:'pending',canCreatePoll:false });
    expect((await getDoc(doc(context.firestore(), 'profiles', id))).data()).toMatchObject({phone:'010-1234-5678',area:'서울 중랑구',birthday:'02-20'});
    await updateDoc(doc(context.firestore(),'members',id),{status:'active'});
  });
  await expect(page.locator('.poll-time-cell').first()).toBeEnabled();
});

test('real Firebase file attachments preserve maximum-size bytes, editing and pending downloads', async ({ page, browser }) => {
  test.setTimeout(90000);
  const title = 'Firebase 문서 첨부';
  const large = Buffer.alloc(5 * 1024 * 1024);
  for (let i = 0; i < large.length; i++) large[i] = i % 251;
  const note = Buffer.from('회비 안내\r\n매월 1일 · 20,000원\n', 'utf8');
  await login(page, leaderEmail); await page.goto('/board');
  await page.getByRole('button', { name: '글쓰기', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('제목').fill(title); await dialog.getByLabel('내용').fill('최대 크기의 파일도 원본 그대로 저장합니다.');
  await dialog.getByLabel('파일 첨부', { exact: true }).setInputFiles([
    { name: '대관 자료.pdf', mimeType: 'application/pdf', buffer: large },
    { name: '회비 안내.txt', mimeType: 'text/plain', buffer: note },
  ]);
  await dialog.getByRole('button', { name: '올리기', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible({ timeout: 30000 });
  const saved = (await savedPost(title))!;
  expect(saved.attachments).toHaveLength(2);
  expect(saved.attachments[0].size).toBe(large.length);
  await page.reload(); dialog = page.getByRole('dialog');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '대관 자료.pdf 다운로드', exact: true }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('대관 자료.pdf');
  expect(readFileSync((await download.path())!)).toEqual(large);
  await dialog.getByRole('button', { name: '게시글 관리', exact: true }).click();
  await dialog.getByRole('button', { name: '수정하기', exact: true }).click();
  await page.getByRole('dialog').getByLabel('내용').fill('본문을 수정했습니다.');
  await page.getByRole('dialog').getByRole('button', { name: '수정 완료', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('본문을 수정했습니다.', { exact: true })).toBeVisible();
  expect((await savedPost(title))!.attachments).toEqual(saved.attachments);

  const pendingContext = await browser.newContext();
  const pendingPage = await pendingContext.newPage();
  await login(pendingPage, pendingEmail);
  await pendingPage.goto(`/board?post=${saved.id}`);
  const pendingDetail = pendingPage.getByRole('dialog');
  await expect(pendingPage.locator('.pending-access')).toBeVisible();
  await expect(pendingDetail.getByRole('button', { name: '게시글 관리', exact: true })).toHaveCount(0);
  const pendingWaiting = pendingPage.waitForEvent('download');
  await pendingDetail.getByRole('button', { name: '회비 안내.txt 다운로드', exact: true }).click();
  expect(readFileSync((await (await pendingWaiting).path())!)).toEqual(note);
  await pendingContext.close();

  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '게시글 관리', exact: true }).click();
  await dialog.getByRole('button', { name: '삭제하기', exact: true }).click();
  await dialog.locator('.community-confirm').getByRole('button', { name: '삭제', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedPost(title)).toBeUndefined();
  // The post snapshot removes the dialog before asynchronous file cleanup finishes.
  await expect.poll(async () => {
    let remaining = true;
    await environment.withSecurityRulesDisabled(async context => {
      const files = await Promise.all(saved.attachments.map((file: { id: string }) => getDoc(doc(context.firestore(), 'postFiles', file.id))));
      remaining = files.some(file => file.exists());
    });
    return remaining;
  }).toBe(false);
  await environment.withSecurityRulesDisabled(async context => {
    const { collection, getDocs } = await import('firebase/firestore');
    for (const file of saved.attachments) {
      expect((await getDoc(doc(context.firestore(), 'postFiles', file.id))).exists()).toBe(false);
      expect((await getDocs(collection(context.firestore(), 'postFiles', file.id, 'chunks'))).empty).toBe(true);
    }
  });
});

async function createAccount(email:string):Promise<string> {
  const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  const result=await response.json();if(!response.ok)throw new Error(JSON.stringify(result));return result.localId as string;
}
async function login(page:Page,email:string) {
  await page.goto('/');
  await page.evaluate(async ({email,password})=>{
    const firebase=await import('/src/lib/firebase-auth.ts');
    const source=await (await fetch('/src/lib/store.tsx')).text();
    const path=source.match(/from\s+["']([^"']*firebase_auth[^"']*)["']/)?.[1];
    if(!path)throw new Error('Firebase Auth module was not found in Vite imports.');
    const auth=await import(path);
    await auth.signInWithEmailAndPassword(firebase.auth,email,password);
  },{email,password});
}
async function savedPost(title:string) {
  let result: DocumentData | undefined;
  await environment.withSecurityRulesDisabled(async context=>{
    const {getDocs,collection}=await import('firebase/firestore');
    const docs=await getDocs(collection(context.firestore(),'posts'));
    result=docs.docs.map(d=>d.data()).find(d=>d.title===title);
  });
  return result;
}

test.beforeAll(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)throw new Error('Run this suite through Firebase Auth + Firestore emulators.');
  environment=await initializeTestEnvironment({projectId:'demo-moim',firestore:{rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}});
  await environment.clearFirestore();
  await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-moim/accounts',{method:'DELETE'});
  leaderId=await createAccount(leaderEmail);pendingId=await createAccount(pendingEmail);
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();const batch=writeBatch(db);const now=new Date().toISOString();
    batch.set(doc(db,'members',leaderId),{id:leaderId,name:'테스트 관리자',email:leaderEmail,role:'leader',status:'active',canCreatePoll:true,joinedAt:now});
    batch.set(doc(db,'members',pendingId),{id:pendingId,name:'가입 신청자',email:pendingEmail,role:'member',status:'pending',canCreatePoll:false,joinedAt:now});
    batch.set(doc(db,'profiles',leaderId),{id:leaderId,phone:'010-1111-1111',area:'서울 마포구',birthday:'03-15'});
    batch.set(doc(db,'profiles',pendingId),{id:pendingId,phone:'010-2222-2222',area:'서울 성동구',birthday:'03-15'});
    batch.set(doc(db,'settings','club'),{name:'Firebase 연동 검증',description:'로컬 에뮬레이터'});
    batch.set(doc(db,'settings','bylaws'),{content:'검증용 회칙',updatedAt:now,editorId:leaderId});
    batch.set(doc(db,'posts','pending-readable-post'),{id:'pending-readable-post',category:'notice',title:'열람용 공지',body:'가입 대기 계정도 읽을 수 있어요.',authorId:leaderId,createdAt:now,updatedAt:now,images:[],pinned:false,likedBy:[]});
    await batch.commit();
  });
});
test.afterAll(async()=>{await environment?.cleanup();});

test('real Firebase provider saves and edits posts and polls, closes, reopens and confirms atomically',async({page})=>{
  await login(page,leaderEmail);
  await expect(page.locator('.sidebar')).toContainText('Firebase 연동 검증');
  await page.goto('/board');
  await page.getByRole('button',{name:'글쓰기',exact:true}).first().click();
  let dialog=page.getByRole('dialog');
  await dialog.getByLabel('제목').fill('Firebase 실제 저장 글');
  await dialog.getByLabel('내용').fill('Firestore 보안 규칙을 적용한 게시물');
  await dialog.getByRole('button',{name:'올리기',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Firebase 실제 저장 글',exact:true})).toBeVisible();
  const firstPost=await savedPost('Firebase 실제 저장 글');
  expect(firstPost).toBeTruthy();
  await dialog.getByRole('button',{name:'좋아요 0',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'좋아요 1',exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'게시글 관리'}).click();
  await dialog.getByRole('button',{name:'수정하기',exact:true}).click();
  dialog=page.getByRole('dialog');
  await dialog.getByLabel('제목').fill('Firebase 실제 저장 글 · 수정');
  await dialog.getByRole('button',{name:'수정 완료',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Firebase 실제 저장 글 · 수정',exact:true})).toBeVisible();
  const revisedPost=await savedPost('Firebase 실제 저장 글 · 수정');
  expect(revisedPost!.updatedAt).not.toBe(firstPost!.updatedAt);
  expect(revisedPost!.likedBy).toEqual([leaderId]);
  await page.reload();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Firebase 실제 저장 글 · 수정',exact:true})).toBeVisible();

  await page.goto('/polls?create=1');
  dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'선택 초기화',exact:true}).click();
  await dialog.getByLabel('투표 제목').fill('Firebase 일정 투표');
  const future=new Date();future.setDate(future.getDate()+3);
  const dayLabel=`${future.getFullYear()}년 ${future.getMonth()+1}월 ${future.getDate()}일`;
  // The picker shows adjacent-month dates too, so +3 days is always visible.
  await dialog.locator(`.schedule-day[aria-label^="${dayLabel}"]`).click();
  await dialog.getByLabel('공통 시간 1 시작',{exact:true}).fill('14:00');
  await dialog.getByLabel('공통 시간 1 종료',{exact:true}).selectOption('16:00');
  await dialog.getByRole('button',{name:'투표 만들기',exact:true}).click();
  dialog=page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Firebase 일정 투표');
  await dialog.locator('.poll-time-cell').first().click();
  await dialog.getByRole('button',{name:'선택 저장하기',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'선택 수정하기'})).toBeVisible();
  const pollId=new URL(page.url()).searchParams.get('poll')!;
  let before: DocumentData | undefined;
  await environment.withSecurityRulesDisabled(async context=>{before=(await getDoc(doc(context.firestore(),'polls',pollId))).data();});
  await dialog.getByRole('button',{name:'투표 메뉴',exact:true}).click();
  await dialog.getByRole('menuitem',{name:'투표 수정',exact:true}).click();
  await page.getByRole('dialog').getByLabel('투표 제목').fill('Firebase 일정 투표 · 수정');
  await page.getByRole('button',{name:'수정하고 열기',exact:true}).click();
  dialog=page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Firebase 일정 투표 · 수정');
  await expect(dialog.locator('.poll-time-cell.is-selected')).toHaveCount(1);
  await dialog.getByRole('button',{name:'투표 메뉴',exact:true}).click();
  await dialog.getByRole('menuitem',{name:'투표 마감',exact:true}).click();
  await expect(dialog.locator('.poll-detail-meta .badge')).toHaveText('마감');
  await dialog.getByRole('button',{name:'투표 메뉴',exact:true}).click();
  await dialog.getByRole('menuitem',{name:'다시 열기',exact:true}).click();
  await expect(dialog.locator('.poll-detail-meta .badge')).toHaveText('투표 중');
  await dialog.getByRole('button',{name:'일정 확정',exact:true}).click();
  await page.getByLabel('장소',{exact:false}).fill('서울숲 테스트 장소');
  await page.getByRole('button',{name:'확정하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();const poll=(await getDoc(doc(db,'polls',pollId))).data()!;
    expect(poll.status).toBe('confirmed');expect(poll.updatedAt).not.toBe(before!.updatedAt);
    expect(poll.slotIds).toEqual(before!.slotIds);
    const vote=(await getDoc(doc(db,'votes',`${pollId}_${leaderId}`))).data()!;
    expect(vote.slotIds).toEqual([poll.slotIds[0]]);
    const event=(await getDoc(doc(db,'events',poll.eventId))).data()!;
    expect(event.pollId).toBe(pollId);expect(event.location).toBe('서울숲 테스트 장소');
    const queued=(await getDoc(doc(db,'calendarSyncRequests',`${event.id}_${leaderId}`))).data()!;expect(queued).toMatchObject({eventId:event.id,requestedBy:leaderId,status:'pending'});expect(queued.requestedAt.toMillis()).toBeGreaterThan(0);
    expect(poll.deadline).toBeNull();expect(poll.deadlineAt).toBeNull();
  });
  // Seed only emulator metadata: no Google API request or real invitation is made.
  let confirmedEventId='';
  await environment.withSecurityRulesDisabled(async context=>{confirmedEventId=(await getDoc(doc(context.firestore(),'polls',pollId))).data()!.eventId;});
  const calendarLink={ownerId:leaderId,googleEventId:'local-fake-google-event',htmlLink:'https://calendar.google.com/calendar/event?eid=local-test',syncedAt:new Date().toISOString(),attendeeIds:[],signature:'original-calendar-signature'};
  await environment.withSecurityRulesDisabled(async context=>{await updateDoc(doc(context.firestore(),'events',confirmedEventId),{calendarLink});});
  await page.goto(`/calendar?event=${confirmedEventId}`);
  dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'일정 수정',exact:true}).click();
  await page.getByRole('dialog').getByLabel('일정 제목').fill('Firebase 일정 · 캘린더 연결 유지');
  await page.getByRole('button',{name:'수정하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Firebase 일정 · 캘린더 연결 유지');
  await environment.withSecurityRulesDisabled(async context=>{
    const saved=(await getDoc(doc(context.firestore(),'events',confirmedEventId))).data()!;
    expect(saved.calendarLink).toEqual(calendarLink);expect(saved.pollId).toBe(pollId);
  });
  // A second confirmation must not reuse the old attendance, MVP or calendar connection.
  await expect(dialog.getByRole('region',{name:'참석 여부',exact:true})).toContainText('참여 예정');
  await environment.withSecurityRulesDisabled(async context=>{const {setDoc}=await import('firebase/firestore');await setDoc(doc(context.firestore(),'mvpVotes',`${confirmedEventId}_${leaderId}`),{id:`${confirmedEventId}_${leaderId}`,eventId:confirmedEventId,memberId:leaderId,candidateId:leaderId,updatedAt:new Date().toISOString()});});
  await dialog.getByRole('button',{name:'일정 삭제',exact:true}).click();
  await page.getByRole('button',{name:'삭제하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(`/polls?poll=${pollId}`);dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'일정 확정',exact:true}).click();
  await page.getByRole('textbox',{name:/^장소/}).fill('새 확정 장소');
  await page.getByRole('button',{name:'확정하기',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();const replacementId=(await getDoc(doc(db,'polls',pollId))).data()!.eventId;
    expect(replacementId).not.toBe(confirmedEventId);
    expect((await getDoc(doc(db,'events',replacementId))).data()!.calendarLink).toBeUndefined();
    expect((await getDoc(doc(db,'rsvps',`${confirmedEventId}_${leaderId}`))).exists()).toBe(true);
    expect((await getDoc(doc(db,'rsvps',`${replacementId}_${leaderId}`))).data()?.status).toBe('going');
    expect((await getDoc(doc(db,'mvpVotes',`${replacementId}_${leaderId}`))).exists()).toBe(false);
  });
});

test('pending accounts subscribe to readable group content without participating or accessing other private profiles',async({page})=>{
  await login(page,pendingEmail);
  const access=await page.evaluate(async uid=>{const {exercisePendingAccess}=await import('/tests/fixtures/preferences-probe.tsx');return await exercisePendingAccess(uid);},pendingId);
  expect(access).toMatchObject({canParticipate:false,isAdmin:false,canCreatePoll:false,profiles:[pendingId],blocked:['vote','like','rsvp','upload']});expect(access.postCount).toBeGreaterThan(0);expect(access.memberStatuses.every(status=>status==='active')).toBe(true);
  const privateRead=await page.evaluate(async uid=>{const config=await import('/src/lib/firebase.ts');const source=await(await fetch('/src/lib/store.tsx')).text();const path=source.match(/from\s+["']([^"']*firebase_firestore[^"']*)["']/)?.[1];if(!path)throw Error('Firestore module not found');const sdk=await import(path);try{await sdk.getDoc(sdk.doc(config.db,'profiles',uid));return 'unexpected-success';}catch(error){return (error as {code:string}).code;}},leaderId);expect(privateRead).toBe('permission-denied');
  await environment.withSecurityRulesDisabled(async testContext=>{expect((await getDoc(doc(testContext.firestore(),'members',pendingId))).data()!.status).toBe('pending');expect((await getDoc(doc(testContext.firestore(),'profiles',pendingId))).data()).toMatchObject({phone:'010-3333-3333',area:'서울 강서구'});expect((await getDoc(doc(testContext.firestore(),'votes',`unused-poll_${pendingId}`))).exists()).toBe(false);});
});

test('real Firebase receipts upload atomically, load on demand, survive entry edits and delete cleanly',async({page})=>{
  await login(page,leaderEmail);
  await page.goto('/ledger');
  await page.getByRole('button',{name:'내역 추가',exact:true}).first().click();
  let dialog=page.getByRole('dialog');
  await dialog.getByLabel('금액').fill('20000');
  await dialog.getByLabel('내역',{exact:false}).fill('Firebase 영수증 정산');
  await dialog.getByLabel('영수증 사진',{exact:true}).setInputFiles({name:'receipt-test.jpg',mimeType:'image/jpeg',buffer:readFileSync(new URL('../public/images/gallery-cafe.jpg',import.meta.url))});
  await expect(dialog.getByRole('img',{name:'영수증 미리보기'})).toBeVisible();
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  let row=page.locator('.ledger-row').filter({hasText:'Firebase 영수증 정산'});
  await expect(row.getByRole('button',{name:'영수증 보기',exact:true})).toBeVisible();
  let entryId='';let imageURL='';
  await environment.withSecurityRulesDisabled(async context=>{
    const {getDocs,collection}=await import('firebase/firestore');const entries=await getDocs(collection(context.firestore(),'ledger'));const entry=entries.docs.find(item=>item.data().description==='Firebase 영수증 정산')!;entryId=entry.id;
    expect(entry.data().hasReceipt).toBe(true);const receipt=(await getDoc(doc(context.firestore(),'receipts',entryId))).data()!;expect(receipt.uploadedBy).toBe(leaderId);expect(receipt.imageURL.length).toBeLessThanOrEqual(700000);imageURL=receipt.imageURL;
  });
  await row.getByRole('button',{name:'영수증 보기',exact:true}).click();
  dialog=page.getByRole('dialog');await expect(dialog).toHaveAccessibleName('영수증');
  await expect(dialog.getByRole('img',{name:'Firebase 영수증 정산 영수증'})).toBeVisible();
  await dialog.getByRole('button',{name:'닫기',exact:true}).last().click();
  await row.getByRole('button',{name:'Firebase 영수증 정산 수정',exact:true}).click();
  dialog=page.getByRole('dialog');await expect(dialog.getByRole('img',{name:'영수증 미리보기'})).toBeVisible();
  await dialog.getByLabel('금액').fill('25000');await dialog.getByLabel('내역',{exact:false}).fill('Firebase 영수증 정산 · 수정');
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  row=page.locator('.ledger-row').filter({hasText:'Firebase 영수증 정산 · 수정'});
  await expect(row.getByRole('button',{name:'영수증 보기',exact:true})).toBeVisible();
  await environment.withSecurityRulesDisabled(async context=>{expect((await getDoc(doc(context.firestore(),'ledger',entryId))).data()!.hasReceipt).toBe(true);expect((await getDoc(doc(context.firestore(),'receipts',entryId))).data()!.imageURL).toBe(imageURL);});
  await row.getByRole('button',{name:'영수증 보기',exact:true}).click();
  dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'영수증 삭제',exact:true}).click();
  await dialog.locator('.community-confirm').getByRole('button',{name:'삭제',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row.getByRole('button',{name:'영수증 보기',exact:true})).toHaveCount(0);
  await environment.withSecurityRulesDisabled(async context=>{expect((await getDoc(doc(context.firestore(),'ledger',entryId))).data()!.hasReceipt).toBe(false);expect((await getDoc(doc(context.firestore(),'receipts',entryId))).exists()).toBe(false);});
});

test('real Firebase gallery uses compact private photo documents and preserves references before image loading',async({page,context})=>{
  await login(page,leaderEmail);await page.goto('/board?category=gallery');
  await page.getByRole('button',{name:'글쓰기',exact:true}).first().click();let dialog=page.getByRole('dialog');
  await dialog.getByLabel('제목').fill('Firebase 사진 저장');await dialog.getByLabel('내용').fill('Firestore 사진 참조 검증');
  await dialog.getByLabel('사진 첨부',{exact:true}).setInputFiles({name:'group-photo.jpg',mimeType:'image/jpeg',buffer:readFileSync(new URL('../public/images/gallery-cafe.jpg',import.meta.url))});
  await expect(dialog.getByRole('img',{name:'첨부 사진 1'})).toBeVisible();await dialog.getByRole('button',{name:'올리기',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Firebase 사진 저장',exact:true})).toBeVisible();
  let postId='',reference='';
  await environment.withSecurityRulesDisabled(async testContext=>{
    const {getDocs,collection}=await import('firebase/firestore');const posts=await getDocs(collection(testContext.firestore(),'posts'));const post=posts.docs.find(item=>item.data().title==='Firebase 사진 저장')!;postId=post.id;reference=post.data().images[0];expect(reference).toMatch(/^photo:/);
    const photo=(await getDoc(doc(testContext.firestore(),'photos',reference.slice(6)))).data()!;expect(photo.uploadedBy).toBe(leaderId);expect(photo.imageURL).toMatch(/^data:image\/(jpeg|png|webp);base64,/);expect(photo.imageURL.length).toBeLessThanOrEqual(700000);
  });
  // Hold viewport loading so editing exercises unresolved private-image placeholders.
  await page.addInitScript(()=>{window.IntersectionObserver=class {observe(){}unobserve(){}disconnect(){}takeRecords(){return [];}readonly root=null;readonly rootMargin='0px';readonly thresholds=[];} as unknown as typeof IntersectionObserver;});
  await page.reload();dialog=page.getByRole('dialog');await expect(dialog.getByRole('heading',{name:'Firebase 사진 저장',exact:true})).toBeVisible();
  await expect(dialog.getByRole('img',{name:'Firebase 사진 저장 사진 1'})).toHaveAttribute('src',/^data:image\/svg\+xml/);
  await dialog.getByRole('button',{name:'게시글 관리'}).click();await dialog.getByRole('button',{name:'수정하기',exact:true}).click();
  dialog=page.getByRole('dialog');await dialog.getByLabel('제목').fill('Firebase 사진 저장 · 수정');await dialog.getByRole('button',{name:'수정 완료',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Firebase 사진 저장 · 수정',exact:true})).toBeVisible();
  await environment.withSecurityRulesDisabled(async testContext=>{expect((await getDoc(doc(testContext.firestore(),'posts',postId))).data()!.images).toEqual([reference]);});
  const restored=await context.newPage();await restored.goto(page.url());const image=restored.getByRole('dialog').getByRole('img',{name:'Firebase 사진 저장 · 수정 사진 1'});
  await expect(image).toBeVisible();await expect(image).toHaveAttribute('src',/^blob:/);await expect.poll(()=>image.evaluate((element:HTMLImageElement)=>element.naturalWidth)).toBeGreaterThan(0);await restored.close();
});

test('real Firebase profile synchronizes shared contacts and birthday with private profile data',async({page})=>{
  await login(page,leaderEmail);await page.goto('/profile');
  await chooseBirthday(page,'02-29');await page.getByRole('button',{name:'저장하기',exact:true}).click();
  await expect(page.getByText('내 정보를 저장했어요.',{exact:true})).toBeVisible();
  await environment.withSecurityRulesDisabled(async testContext=>{
    const publicMember=(await getDoc(doc(testContext.firestore(),'members',leaderId))).data()!;const profile=(await getDoc(doc(testContext.firestore(),'profiles',leaderId))).data()!;
    expect(publicMember.birthday).toBe('02-29');expect(profile.birthday).toBe('02-29');expect(publicMember.phone).toBe(profile.phone);expect(publicMember.area).toBe(profile.area);expect(profile.phone).toBe('010-1111-1111');
  });
  await page.reload();await expect(page.getByRole('textbox',{name:'생일',exact:true})).toHaveValue('02-29');
  await chooseBirthday(page,'');await page.getByRole('button',{name:'저장하기',exact:true}).click();await expect(page.getByText('내 정보를 저장했어요.',{exact:true})).toBeVisible();
  await environment.withSecurityRulesDisabled(async testContext=>{expect((await getDoc(doc(testContext.firestore(),'members',leaderId))).data()!.birthday).toBeUndefined();expect((await getDoc(doc(testContext.firestore(),'profiles',leaderId))).data()!.birthday).toBeUndefined();});
});

test('real Firebase account preferences preserve private contact and birthday fields across ordinary profile edits',async({page})=>{
  await environment.withSecurityRulesDisabled(async testContext=>{await updateDoc(doc(testContext.firestore(),'members',leaderId),{birthday:'03-15'});await updateDoc(doc(testContext.firestore(),'profiles',leaderId),{birthday:'03-15'});});
  await login(page,leaderEmail);
  await page.evaluate(async uid=>{const {exercisePreferences}=await import('/tests/fixtures/preferences-probe.tsx');await exercisePreferences(uid);},leaderId);
  await environment.withSecurityRulesDisabled(async testContext=>{
    const profile=(await getDoc(doc(testContext.firestore(),'profiles',leaderId))).data()!;const member=(await getDoc(doc(testContext.firestore(),'members',leaderId))).data()!;
    expect(profile).toMatchObject({id:leaderId,phone:'010-1111-1111',area:'서울 마포구',birthday:'03-15',birthday:'03-15',language:'en',theme:'dark'});
    expect(member).toMatchObject({role:'leader',canCreatePoll:true,birthday:'03-15'});expect(member.theme).toBeUndefined();expect(member.language).toBeUndefined();
  });
});

test('an administrator removes a real member and logging in again cannot restore membership',async({page})=>{
 const email='removed-integration@example.com',id=await createAccount(email),now=new Date().toISOString();
 await environment.withSecurityRulesDisabled(async context=>{
   const db=context.firestore(),batch=writeBatch(db);
   batch.update(doc(db,'profiles',leaderId),{language:'ko'});
   batch.set(doc(db,'members',id),{id,name:'삭제 검증 멤버',email,role:'member',status:'active',canCreatePoll:true,joinedAt:now});
   batch.set(doc(db,'profiles',id),{id,phone:'010-0000-0000',area:'테스트 지역',birthday:'02-20'});
   await batch.commit();
 });
 await login(page,leaderEmail);await page.goto('/members');const row=page.locator('.member-row').filter({hasText:'삭제 검증 멤버'});await row.getByRole('button',{name:'삭제 검증 멤버 관리',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'멤버 삭제',exact:true}).click();await dialog.getByRole('button',{name:'삭제',exact:true}).click();await expect(row).toHaveCount(0);
 await environment.withSecurityRulesDisabled(async context=>{const db=context.firestore();expect((await getDoc(doc(db,'members',id))).data()).toMatchObject({status:'rejected',role:'member',canCreatePoll:false,removedBy:leaderId});expect((await getDoc(doc(db,'profiles',id))).data()).toEqual({id,phone:'',area:''});});
 await login(page,email);await expect(page.getByRole('heading',{name:'가입 승인 거절',exact:true})).toBeVisible();await expect(page.locator('.topbar')).toHaveCount(0);await page.reload();await expect(page.getByRole('heading',{name:'가입 승인 거절',exact:true})).toBeVisible();
});

test('the location editor preserves concurrent event fields and leaders can record a new attendee', async ({ page }) => {
  const eventId = 'event-detail-edits';
  const targetId = 'manual-attendance-fixture';
  const now = new Date().toISOString();
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const { Timestamp } = await import('firebase/firestore');
    const batch = writeBatch(db);
    batch.set(doc(db, 'members', targetId), {
      id: targetId, name: '참석자 검증', email: 'attendee@example.test', role: 'member', status: 'active',
      canCreatePoll: false, joinedAt: now,
    });
    batch.set(doc(db, 'events', eventId), {
      id: eventId, title: '일정 상세 검증', description: '저장 전 내용', date: '2026-12-13', start: '13:00', end: '15:00',
      location: '서울 중랑구', creatorId: leaderId, createdAt: now,
      endAt: Timestamp.fromDate(new Date('2026-12-13T15:00:00+09:00')),
    });
    await batch.commit();
  });
  await login(page, leaderEmail);
  await page.goto(`/calendar?event=${eventId}`);
  const event = page.getByRole('dialog', { name: '일정 상세 검증', exact: true });
  await event.getByRole('button', { name: '일정 장소 수정', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '일정 장소 수정', exact: true });
  await editor.getByRole('textbox', { name: '장소', exact: true }).fill('서울 동대문구 이문로 107');
  await environment.withSecurityRulesDisabled(async context => {
    await updateDoc(doc(context.firestore(), 'events', eventId), { description: '동시에 변경된 내용' });
  });
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(event.locator('.event-location')).toContainText('서울 동대문구 이문로 107');
  await expect(event.getByText('동시에 변경된 내용')).toBeVisible();

  await event.getByRole('button', { name: '참석 멤버 추가', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '참석 멤버 추가', exact: true });
  await picker.getByRole('combobox', { name: '멤버 선택' }).selectOption(targetId);
  await picker.getByRole('button', { name: '추가', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(event.getByRole('region', { name: '참석 멤버', exact: true })).toContainText('참석자 검증');
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    expect((await getDoc(doc(db, 'events', eventId))).data()).toMatchObject({
      location: '서울 동대문구 이문로 107', description: '동시에 변경된 내용', creatorId: leaderId,
    });
    expect((await getDoc(doc(db, 'rsvps', `${eventId}_${targetId}`))).data()).toMatchObject({ status: 'going', memberId: targetId });
    expect((await getDoc(doc(db, 'calendarSyncRequests', `${eventId}_${leaderId}`))).data()).toMatchObject({ status: 'pending', eventId });
  });
});

test('the anonymous year-end notice records participation and reveals totals only at close', async ({ page, browser }) => {
  const path = '/board?survey=year-end-2026';
  const records = await Promise.all(['첫 번째 응답자', '두 번째 응답자'].map(async (name, index) => {
    const email = `year-end-${index}@example.com`;
    return { email, name, id: await createAccount(email) };
  }));
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const batch = writeBatch(db);
    batch.update(doc(db, 'profiles', leaderId), { language: 'ko' });
    for (const { id, email, name } of records) {
      batch.set(doc(db, 'members', id), { id, name, email, role: 'member', status: 'active', canCreatePoll: true, joinedAt: new Date().toISOString() });
      batch.set(doc(db, 'profiles', id), { id, phone: '010-1234-5678', area: '서울', birthday: '02-20' });
    }
    await batch.commit();
  });
  await login(page, leaderEmail);
  await page.goto(path);
  await expect(page.getByRole('region', { name: '설문 질문' }).locator('.survey-question')).toHaveCount(6);
  await page.getByRole('button', { name: '설문 시작', exact: true }).click();
  const awaiting = page.getByRole('region', { name: '미응답자' });

  async function answer(voter: Page, candidate: string) {
    const choices = voter.locator('.survey-choice');
    await expect(choices).toHaveCount(6);
    for (const choice of await choices.all()) {
      await choice.click();
      await voter.locator('.survey-picker').getByRole('button', { name: candidate, exact: true }).click();
    }
    await voter.getByRole('button', { name: '제출', exact: true }).click();
    await expect(voter.getByText('응답을 제출했어요.', { exact: true })).toBeVisible();
  }
  const manage = page.getByRole('button', { name: '설문 관리', exact: true });
  await manage.click();
  await expect(page.getByRole('menuitem', { name: '질문 편집', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  for (const record of records) {
    const context = await browser.newContext();
    try {
      const voter = await context.newPage();
      await login(voter, record.email);
      await voter.goto(path);
      await expect(voter.getByRole('heading', { name: '2026 연말 설문', exact: true })).toBeVisible();
      await expect(voter.getByRole('button', { name: '설문 관리', exact: true })).toHaveCount(0);
      await answer(voter, records[0].name);
      await expect(voter.getByRole('region', { name: '미응답자' })).toHaveCount(0);
      await expect(awaiting.getByText(record.name, { exact: true })).toHaveCount(0);
      await voter.reload();
      await expect(voter.getByText('응답을 제출했어요.', { exact: true })).toBeVisible();
      if (record === records[0]) {
        await manage.click();
        await page.getByRole('menuitem', { name: '질문 편집', exact: true }).click();
        const editor = page.getByRole('dialog', { name: '질문 편집', exact: true });
        await expect(editor.getByRole('button', { name: '질문 추가', exact: true })).toHaveCount(0);
        await editor.getByRole('group', { name: '질문 1', exact: true }).getByLabel('제목').fill('올해 성장왕');
        await editor.getByRole('button', { name: '저장', exact: true }).click();
        await expect(editor).toHaveCount(0);
        await voter.getByRole('button', { name: '응답 수정', exact: true }).click();
        await expect(voter.getByRole('heading', { name: '올해 성장왕' })).toBeVisible();
        const choice = voter.locator('.survey-choice').first();
        await expect(choice).toContainText(records[0].name);
        await choice.click();
        await voter.locator('.survey-picker').getByRole('button', { name: records[1].name, exact: true }).click();
        await voter.getByRole('button', { name: '변경 저장', exact: true }).click();
        await expect(voter.getByRole('button', { name: '응답 수정', exact: true })).toBeVisible();
        await expect(awaiting.getByText(record.name, { exact: true })).toHaveCount(0);
        await voter.reload();
        await voter.getByRole('button', { name: '응답 수정', exact: true }).click();
        await expect(choice).toContainText(records[1].name);
      }
    } finally {
      await context.close();
    }
  }
  await answer(page, records[0].name);
  await expect(page.getByRole('region', { name: '설문 결과' })).toHaveCount(0);
  await manage.click();
  await page.getByRole('menuitem', { name: '설문 마감', exact: true }).click();
  await page.getByRole('dialog', { name: '설문을 마감할까요?' }).getByRole('button', { name: '마감', exact: true }).click();
  const result = page.getByRole('region', { name: '설문 결과' });
  await result.getByText('올해 성장왕', { exact: true }).click();
  await expect(result.locator('details[open]')).toContainText(records[0].name);
  await expect(result.locator('details[open]').getByRole('listitem').filter({ hasText: records[0].name })).toContainText('2표');
  await expect(result.locator('details[open]').getByRole('listitem').filter({ hasText: records[1].name })).toContainText('1표');
  const context = await browser.newContext();
  try {
    const voter = await context.newPage();
    await login(voter, records[0].email);
    await voter.goto(path);
    await expect(voter.getByText('설문이 마감됐어요.', { exact: true })).toBeVisible();
    await expect(voter.getByRole('region', { name: '설문 결과' })).toHaveCount(0);
    await expect(voter.getByRole('button', { name: '응답 수정', exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
