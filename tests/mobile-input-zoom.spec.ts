import { devices, expect, test } from '@playwright/test';

test('touch layouts keep search and form fields large enough for Safari focus', async ({ playwright, baseURL }) => {
  const browser = await playwright.webkit.launch({ channel: undefined });
  try {
    const page = await browser.newPage({ ...devices['iPhone 13'], baseURL, timezoneId: 'Asia/Seoul' });
    await page.goto('/attendance');
    const search = page.getByRole('searchbox', { name: '이름이나 일정 검색' });
    await expect(search).toHaveCSS('font-size', '16px');
    await search.tap();
    await expect(search).toBeFocused();
    await expect(page.getByRole('button', { name: '내 출석', exact: true })).toHaveCSS('touch-action', 'manipulation');

    await page.goto('/board');
    await expect(page.getByRole('searchbox', { name: '게시글 검색' })).toHaveCSS('font-size', '16px');
    await page.getByRole('button', { name: '글쓰기', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: '새 이야기' });
    await expect(editor.getByLabel('제목')).toHaveCSS('font-size', '16px');
    await expect(editor.getByLabel('내용')).toHaveCSS('font-size', '16px');
    await expect(editor.getByRole('combobox')).toHaveCSS('font-size', '16px');
    await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /user-scalable\s*=\s*no|maximum-scale/i);
  } finally {
    await browser.close();
  }
});
