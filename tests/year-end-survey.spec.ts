import { expect, test } from '@playwright/test';

const surveyPath = '/board?survey=year-end-2026';

test('test responses do not lock the official ballot and the first real response locks questions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00+09:00'));
  await page.goto('/polls');
  await expect(page.getByText('2026 연말 설문', { exact: true })).toHaveCount(0);
  await page.goto('/board?category=notice');
  await page.locator('.board-list').getByRole('link', { name: /2026 연말 설문/ }).click();
  await expect(page).toHaveURL(new RegExp(surveyPath.replace('?', '\\?') + '$'));
  const preview = page.getByRole('region', { name: '설문 질문' });
  await expect(preview.locator('.survey-question')).toHaveCount(6);
  await expect(preview).toContainText('슛보다 말이 먼저 나가고, 득점보다 입담으로 상대를 압도하는 사람은?');
  const choices = page.locator('.survey-choice');
  for (const choice of await choices.all()) {
    await choice.click();
    await page.locator('.survey-picker').getByRole('button', { name: '이준호', exact: true }).click();
  }
  await page.getByRole('button', { name: '테스트 제출', exact: true }).click();
  await expect(page.getByRole('region', { name: '미응답자' })).toHaveCount(0);
  const manage = page.getByRole('button', { name: '설문 관리', exact: true });
  await manage.click();
  await page.getByRole('menuitem', { name: '질문 편집', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '질문 편집' });
  await editor.getByRole('group', { name: '질문 1', exact: true }).getByLabel('제목').fill('성장왕 2026');
  await editor.getByRole('button', { name: '질문 2 삭제', exact: true }).click();
  await editor.getByRole('button', { name: '질문 추가', exact: true }).click();
  await editor.getByRole('group', { name: '질문 6', exact: true }).getByLabel('제목').fill('팀워크상');
  await editor.getByRole('group', { name: '질문 6', exact: true }).getByLabel('질문', { exact: true }).fill('동료를 가장 잘 챙긴 사람은?');
  await editor.getByRole('button', { name: '질문 6 순서 이동' }).press('ArrowUp');
  await expect(editor.getByRole('button', { name: '질문 5 순서 이동' })).toBeFocused();
  await expect(editor.getByRole('group', { name: '질문 5', exact: true }).getByLabel('제목')).toHaveValue('팀워크상');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(preview).toContainText('성장왕 2026');
  await expect(preview).not.toContainText('체력왕');
  await page.reload();
  await expect(preview).toContainText('팀워크상');
  await expect(preview.locator('.survey-question').nth(4).getByRole('heading', { name: '팀워크상', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '투표 시작', exact: true }).click();

  await expect(choices).toHaveCount(6);
  await expect(page.getByRole('button', { name: '제출', exact: true })).toBeDisabled();
  const missing = page.getByRole('region', { name: '미응답자' });
  await missing.locator('summary').click();
  await expect(missing.getByText('김민서', { exact: true })).toBeVisible();
  for (const choice of await choices.all()) {
    await choice.click();
    const picker = page.locator('.survey-picker');
    await picker.getByRole('button', { name: '이준호', exact: true }).click();
    await expect(choice).toContainText('이준호');
  }
  await page.getByRole('button', { name: '제출', exact: true }).click();
  await expect(page.getByText('응답을 제출했어요.', { exact: true })).toBeVisible();
  await expect(missing.getByText('김민서', { exact: true })).toHaveCount(0);
  await manage.click();
  await expect(page.getByRole('menuitem', { name: '질문 편집', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '설문 결과' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('응답을 제출했어요.', { exact: true })).toBeVisible();
  const editResponse = page.getByRole('button', { name: '응답 수정', exact: true });
  await editResponse.click();
  await expect(choices.first()).toContainText('이준호');
  await expect(page.getByRole('heading', { name: '성장왕 2026' })).toBeVisible();
  await expect(page.getByRole('button', { name: '변경 저장' })).toBeDisabled();
  await choices.first().click();
  await page.locator('.survey-picker').getByRole('button', { name: '박서연', exact: true }).click();
  await page.getByRole('button', { name: '변경 저장' }).click();
  await expect(editResponse).toBeVisible();
  await page.reload();
  await editResponse.click();
  await expect(choices.first()).toContainText('박서연');
  await expect(choices.nth(1)).toContainText('이준호');
  await page.getByRole('button', { name: '취소', exact: true }).click();

  await manage.click();
  await page.getByRole('menuitem', { name: '설문 공유', exact: true }).click();
  const share = page.getByRole('dialog', { name: '설문 공유', exact: true });
  await expect(share.getByRole('textbox', { name: '공유 링크' })).toHaveValue(new URL(surveyPath, page.url()).href);
  await share.getByRole('button', { name: '닫기', exact: true }).first().click();
  await manage.click();
  await page.getByRole('menuitem', { name: '설문 마감', exact: true }).click();
  await page.getByRole('dialog', { name: '설문을 마감할까요?' }).getByRole('button', { name: '마감', exact: true }).click();
  await expect(page.getByRole('region', { name: '설문 결과' })).toContainText('응답이 3명 이상일 때');
  await expect(editResponse).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the home notice disappears at Sunday midnight in Korea while the Board link stays', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T23:59:59+09:00'));
  await page.goto('/');
  await expect(page.getByRole('link', { name: '2026 연말 설문', exact: true })).toBeVisible();
  await page.getByRole('link', { name: '2026 연말 설문', exact: true }).click();
  await expect(page.getByRole('heading', { name: '2026 연말 설문' })).toBeVisible();
  await page.goto('/');
  await page.clock.setFixedTime(new Date('2026-12-13T00:00:00+09:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('link', { name: '2026 연말 설문', exact: true })).toHaveCount(0);
  await page.goto('/board?category=notice');
  await expect(page.getByRole('link', { name: /2026 연말 설문/ })).toBeVisible();
});


for (const touch of [false, true]) {
  test.describe(touch ? 'touch reorder' : 'mouse reorder', () => {
    test.use({ viewport: touch ? { width: 390, height: 500 } : { width: 1100, height: 920 },
      hasTouch: touch, isMobile: touch });
    test('dragging a question reorders it and saves the new order', async ({ page, context }) => {
      await page.goto(surveyPath);
      await page.getByRole('button', { name: '설문 관리', exact: true }).click();
      await page.getByRole('menuitem', { name: '질문 편집', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '질문 편집' });
      const grip = editor.getByRole('button', { name: '질문 1 순서 이동' });
      const handle = (await grip.boundingBox())!;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      if (touch) {
        const body = editor.locator('.modal-body');
        const bounds = (await body.boundingBox())!;
        const end = bounds.y + bounds.height - 8;
        const client = await context.newCDPSession(page);
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: end }] });
        await expect.poll(() => body.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(4);
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        const third = (await editor.getByRole('group', { name: '질문 3', exact: true }).boundingBox())!;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, third.y + third.height - 6, { steps: 10 });
        await page.mouse.up();
      }
      const position = touch ? 6 : 3;
      await expect(editor.getByRole('group', { name: `질문 ${position}`, exact: true }).getByLabel('제목')).toHaveValue('성장왕');
      await editor.getByRole('button', { name: '저장', exact: true }).click();
      await page.reload();
      const preview = page.getByRole('region', { name: '설문 질문' });
      await expect(preview.locator('.survey-question').nth(position - 1).getByRole('heading', { name: '성장왕', exact: true })).toBeVisible();
    });
  });
}

test('creates another anonymous survey through the normal board list', async ({ page }) => {
  await page.goto('/board?category=notice');
  await page.getByRole('button', { name: '설문 만들기', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '설문 만들기' });
  await editor.getByLabel('설문 제목').fill('다음 정모 시상');
  await editor.getByLabel('제목', { exact: true }).fill('팀워크상');
  await editor.getByLabel('질문', { exact: true }).fill('가장 팀을 잘 챙긴 사람은?');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page).toHaveURL(/\?survey=survey-[0-9a-f-]{36}$/);
  const created = new URL(page.url()).pathname + new URL(page.url()).search;
  await expect(page.getByRole('heading', { name: '다음 정모 시상' })).toBeVisible();
  await page.getByRole('button', { name: '투표 시작', exact: true }).click();
  await page.locator('.survey-choice').click();
  await page.locator('.survey-picker').getByRole('button', { name: '이준호', exact: true }).click();
  await page.getByRole('button', { name: '제출', exact: true }).click();
  await expect(page.getByText('응답을 제출했어요.')).toBeVisible();
  await page.getByRole('link', { name: '공지사항', exact: true }).click();
  const row = page.locator('.board-list .board-post-row').getByRole('heading', { name: '다음 정모 시상' });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(created.replace('?', '\\?') + '$'));
  await expect(page.getByText('응답을 제출했어요.')).toBeVisible();
  await page.goto(surveyPath);
  await expect(page.getByRole('heading', { name: '2026 연말 설문' })).toBeVisible();
  await expect(page.getByRole('button', { name: '투표 시작', exact: true })).toBeVisible();
});
