import { test, expect } from '@playwright/test';
test('dashboard links open schedule details',async({page})=>{await page.goto('/');await expect(page.getByRole('heading',{name:'오후의 모임',exact:true})).toBeVisible();await page.getByRole('link',{name:'일정 확인',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('커피 한 잔, 함께해요');});
test('mobile navigation keeps the ledger accessible after removing the rules menu', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.getByRole('navigation',{name:'주 탐색'})).toBeVisible();
  await page.getByRole('button',{name:'더보기',exact:true}).click();
  const menu = page.locator('.mobile-more');
  await expect(menu.getByRole('link', { name: '내 정보', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('link',{name:'모임 회칙'})).toHaveCount(0);
  await menu.getByRole('link',{name:'회계 장부'}).click();
  await expect(page.getByRole('heading',{name:'회계 장부',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('legacy bylaws open as a pinned notice and can be edited using the board', async ({page}) => {
  await page.goto('/board');
  await page.evaluate(async () => {
    const {createDemoData} = await import('/src/data/demo.ts');
    const data = createDemoData();
    localStorage.setItem('moim-demo-v1',JSON.stringify({
      ...data,
      posts: data.posts.filter(post => post.id !== 'group-bylaws'),
      bylaws: {content:'기존 회칙 원문',updatedAt:'2026-10-24T00:00:00Z',editorId:'demo-me'},
    }));
  });
  await page.goto('/rules');
  await expect(page).toHaveURL(/\/board\?post=group-bylaws$/);
  const notice = page.getByRole('dialog',{name:'공지사항',exact:true});
  await expect(notice.getByRole('heading',{name:'모임 회칙',exact:true})).toBeVisible();
  await expect(notice.getByText('고정',{exact:true})).toBeVisible();
  await expect(notice.locator('.board-detail-body')).toHaveText('기존 회칙 원문');
  await notice.getByRole('button',{name:'게시글 관리',exact:true}).click();
  await notice.getByRole('button',{name:'수정하기',exact:true}).click();
  const editor = page.getByRole('dialog',{name:'게시글 수정',exact:true});
  const text = '제1조 목적\n우리의 시간을 존중합니다.\n\nhttps://example.org/venue';
  await editor.getByRole('textbox',{name:/^내용/}).fill(text);
  await editor.getByRole('button',{name:'수정 완료',exact:true}).click();
  await expect(notice.locator('.board-detail-body')).toContainText('우리의 시간을 존중합니다.');
  await page.reload();
  await expect(notice.getByRole('link',{name:'https://example.org/venue'})).toHaveAttribute('href','https://example.org/venue');
  await expect(notice.locator('.board-detail-body')).toHaveJSProperty('textContent',text);
  await page.goto('/board?category=notice');
  await expect(page.locator('.board-post-row').filter({hasText:'모임 회칙'})).toContainText('고정');
});
