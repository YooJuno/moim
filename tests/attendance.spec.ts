import { expect, test } from '@playwright/test';

test('records verified attendance and finds it under More on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/calendar?event=event-past');
  const record = page.getByRole('region', { name: '출석 기록' });
  await expect(record).toContainText('미확인');
  await record.getByRole('button', { name: '출석 체크' }).click();
  const editor = page.getByRole('dialog', { name: '출석 체크', exact: true });
  await expect(editor.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await editor.getByRole('checkbox', { name: '김민서', exact: true }).check();
  await editor.getByRole('checkbox', { name: '이준호', exact: true }).check();
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(record).toContainText('2명 출석');
  await page.goto('/calendar?event=event-coffee');
  await expect(page.getByRole('heading', { name: '커피 한 잔, 함께해요', level: 2 })).toBeVisible();
  await expect(record).toHaveCount(0);
  await page.goto('/calendar');

  await page.getByRole('button', { name: '더보기', exact: true }).click();
  await page.getByRole('link', { name: '출석부', exact: true, includeHidden: false }).click();
  const history = page.getByRole('region', { name: '전체 출석' });
  await expect(history).toContainText('가을 산책과 저녁');
  await page.getByRole('button', { name: '내 출석' }).click();
  await expect(page.getByRole('region', { name: '내 출석' })).toContainText('가을 산책과 저녁');
  await page.getByRole('button', { name: '전체 출석' }).click();
  const search = page.getByRole('searchbox', { name: '이름이나 일정 검색' });
  await search.fill('이준호');
  await expect(history.getByText('이준호', { exact: true })).toBeVisible();
  await search.fill('가을 산책');
  await expect(history.getByText('이준호', { exact: true })).toBeVisible();
  await search.fill('없는 사람');
  await expect(history).toContainText('검색 결과가 없어요');
  await search.clear();
  await history.getByRole('button', { name: '출석 수정', exact: true }).click();
  const update = page.getByRole('dialog', { name: '출석 수정', exact: true });
  await update.getByRole('checkbox', { name: '김민서', exact: true }).uncheck();
  await update.getByRole('button', { name: '저장', exact: true }).click();
  await expect(history).toContainText('1명 출석');
  await page.goto('/attendance?view=mine');
  await expect(page.getByRole('region', { name: '내 출석' })).toContainText('확인된 출석 기록이 없어요.');
});

test('prefills unconfirmed past attendance from RSVPs and MVP activity', async ({ page }) => {
  await page.goto('/profile');
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await page.evaluate(() => {
    const key = 'moim-demo-v1';
    const data = JSON.parse(localStorage.getItem(key)!);
    const eventId = 'event-past';
    const updatedAt = new Date().toISOString();
    for (const [memberId, status] of [['m-jun', 'going'], ['m-seo', 'going'], ['m-ha', 'notGoing']]) {
      data.rsvps.push({ id: eventId + '_' + memberId, eventId, memberId, status, updatedAt });
    }
    data.mvpVotes.push({ id: eventId + '_m-seo', eventId, memberId: 'm-seo', candidateId: 'm-jun', updatedAt });
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.goto('/attendance?view=all');
  const history = page.getByRole('region', { name: '전체 출석' });
  await expect(history.getByRole('heading', { name: '확인 필요' })).toBeVisible();
  await expect(history).toContainText('후보 2명');
  await expect(history).not.toContainText('커피 한 잔, 함께해요');
  await history.locator('summary').click();
  await expect(history.getByText('MVP 투표 참여', { exact: true })).toBeVisible();
  await expect(history.getByText('참여 예정', { exact: true })).toBeVisible();
  await history.getByRole('button', { name: '출석 체크', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '출석 체크', exact: true });
  await expect(editor.getByRole('checkbox', { name: '이준호' })).toBeChecked();
  await expect(editor.getByRole('checkbox', { name: '박서연' })).toBeChecked();
  await expect(editor.getByRole('checkbox', { name: '정하은' })).not.toBeChecked();
  await editor.getByRole('checkbox', { name: '이준호' }).uncheck();
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(history).toContainText('1명 출석');
  await expect(history).not.toContainText('확인 필요');
});


test('ordinary members opening an all-attendance URL can only see their own history', async ({ page }) => {
  await page.goto('/profile');
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await page.evaluate(() => {
    const key = 'moim-demo-v1';
    const data = JSON.parse(localStorage.getItem(key)!);
    data.members.find((member: { id: string }) => member.id === 'demo-me').role = 'member';
    const event = data.events.find((item: { id: string }) => item.id === 'event-past');
    const { id, title, date, start, end } = event;
    data.attendance = [{ entry: { id, title, date, start, end }, attendees: { 'm-seo': '박서연' }, revision: 1 }];
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.goto('/attendance?view=all');
  await expect(page.getByRole('region', { name: '내 출석' })).toContainText('확인된 출석 기록이 없어요.');
  await expect(page.getByRole('region', { name: '전체 출석' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '출석 수정' })).toHaveCount(0);
});
