import { devices, expect, test } from '@playwright/test';

for (const browserName of ['chromium', 'webkit'] as const) {
  test(`mobile calendar exposes the agenda and opens a day sheet on ${browserName}`, async ({ playwright, baseURL }) => {
    const browser = await playwright[browserName].launch({ channel: browserName === 'chromium' ? 'chrome' : undefined });
    const context = await browser.newContext({ ...devices['iPhone 13'], baseURL, timezoneId: 'Asia/Seoul' });
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));
      await page.goto('/calendar');
      await expect(page.locator('.calendar-main')).toBeVisible();
      expect((await page.locator('.calendar-main').boundingBox())!.height).toBeLessThan(700);
      const event = page.locator('.event-agenda-card').filter({ hasText: '커피 한 잔, 함께해요' });
      await expect(page.locator('.calendar-legend')).toHaveCount(0);
      await expect(page.locator('.calendar-main [data-date="2026-10-27"] .schedule-event-label strong').first()).toBeVisible();
      const day = page.locator('.calendar-main [data-date="2026-10-31"]');
      const date = '2026-10-27';
      await expect(page.locator(`.calendar-main [data-date="${date}"]`)).toHaveClass(/has-events/);
      await page.locator(`.calendar-main [data-date="${date}"]`).tap();
      const sheet = page.getByRole('dialog');
      await expect(sheet).toHaveClass(/calendar-day-sheet/);
      await expect(sheet.locator('.event-agenda-card')).toContainText('14:00–16:00');
      await expect(sheet.locator('.event-agenda-card')).toContainText('연남동 · 카페 레이어드');
      const box = (await sheet.boundingBox())!;
      expect(Math.abs(box.y + box.height - await page.evaluate(() => innerHeight))).toBeLessThan(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await sheet.locator('.event-agenda-card').tap();
      await expect(page.getByRole('dialog')).toHaveAccessibleName('커피 한 잔, 함께해요');
      await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).last().tap();
      await expect(event).toBeVisible();
      await page.locator('.calendar-main [data-date="2026-10-01"]').tap();
      await expect(page.getByRole('dialog')).toContainText('등록된 일정이 없어요');
      await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).tap();
      await day.tap();
      await expect(page.getByRole('dialog')).toHaveClass(/calendar-day-sheet/);
    } finally { await browser.close(); }
  });
}

test('schedule list puts events in the first viewport and keeps the view when opening MVP', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));
  await page.goto('/calendar');
  const list = page.getByRole('button', { name: '목록', exact: true });
  await list.click();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.calendar-main .schedule-day')).toHaveCount(0);
  const card = page.locator('.event-agenda-card').filter({ hasText: '커피 한 잔, 함께해요' });
  await expect(card).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: '다음 달', exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: '오늘', exact: true }).click();
  await expect(card).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await card.click();
  const dialog = page.getByRole('dialog', { name: '커피 한 잔, 함께해요' });
  const shortcut = dialog.getByRole('button', { name: 'MVP 투표 바로가기' });
  await expect(shortcut).toHaveCount(0);
  await page.clock.setFixedTime(new Date('2026-10-27T16:00:00+09:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(shortcut).toBeInViewport();
  await shortcut.click();
  await expect(dialog.getByRole('region', { name: 'MVP 투표' })).toBeVisible();
  await expect(page).toHaveURL(/view=list&event=event-coffee&mvp=1$/);
  await dialog.getByRole('button', { name: '일정 보기', exact: true }).click();
  await expect(shortcut).toBeVisible();
  await dialog.getByRole('button', { name: '닫기', exact: true }).first().click();
  await page.reload();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toBeInViewport();
  await page.getByRole('button', { name: '달력', exact: true }).click();
  await expect(page.locator('.calendar-main .schedule-day').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
