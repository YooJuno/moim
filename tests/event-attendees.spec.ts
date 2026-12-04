import { expect, test } from '@playwright/test';

for (const width of [360, 1440]) {
  test(`an RSVP collapses to a compact row and can be changed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto('/calendar?event=event-walk');
    const rsvp = page.getByRole('region', { name: '참석 여부', exact: true });
    const going = rsvp.getByRole('button', { name: '참여해요', exact: true });
    const edit = rsvp.getByRole('button', { name: '참석 여부 변경', exact: true });
    await expect(going).toBeVisible();
    const initialHeight = (await rsvp.boundingBox())!.height;
    await going.press('Enter');
    await expect(rsvp).toContainText('참여 예정');
    await expect(going).toHaveCount(0);
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await expect(edit).toBeFocused();
    expect((await rsvp.boundingBox())!.height).toBeLessThan(initialHeight - 30);

    await edit.click();
    await expect(edit).toHaveAttribute('aria-expanded', 'true');
    await expect(going).toHaveAttribute('aria-pressed', 'true');
    await rsvp.getByRole('button', { name: '어려워요', exact: true }).click();
    await expect(rsvp).toContainText('불참');
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await page.reload();
    await expect(rsvp).toContainText('불참');
    await expect(going).toHaveCount(0);
  });

  test(`a leader can add an unresponded attendee and choose a saved location at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.setFixedTime(new Date('2026-10-24T12:00:00+09:00'));
    await page.goto('/profile');
    await page.getByRole('button', { name: '저장하기', exact: true }).click();
    const before = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('moim-demo-v1')!);
      const event = data.events.find((item: { id: string }) => item.id === 'event-coffee');
      const place = data.places[0];
      const member = data.members.find((item: { id: string }) => item.id === 'm-do');
      data.rsvps.push({ id: 'event-coffee_m-su', eventId: event.id, memberId: 'm-su', status: 'notGoing', updatedAt: new Date().toISOString() });
      localStorage.setItem('moim-demo-v1', JSON.stringify(data));
      return { event, place, member };
    });
    await page.goto('/calendar?event=event-coffee');
    const dialog = page.getByRole('dialog', { name: before.event.title, exact: true });
    await expect(dialog.getByText('초대 멤버', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('region', { name: '장소 투표', exact: true })).toHaveCount(0);
    const attendees = dialog.getByRole('region', { name: '참석 멤버', exact: true });
    await attendees.getByRole('button', { name: '참석 멤버 추가', exact: true }).click();
    const picker = page.getByRole('dialog', { name: '참석 멤버 추가', exact: true });
    const members = picker.getByRole('combobox', { name: '멤버 선택', exact: true });
    for (const id of ['demo-me', 'm-su', 'm-new']) {
      await expect(members.locator(`option[value="${id}"]`)).toHaveCount(0);
    }
    await members.selectOption(before.member.id);
    await picker.getByRole('button', { name: '추가', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(attendees.getByText(before.member.name, { exact: true })).toBeVisible();
    const candidate = dialog.getByRole('button', { name: `${before.member.name} MVP 선택` });
    await expect(candidate).toHaveCount(0);
    await page.clock.setFixedTime(new Date(`${before.event.date}T${before.event.end}:00+09:00`));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(candidate).toBeVisible();

    const editLocation = dialog.getByRole('button', { name: '일정 장소 수정', exact: true });
    await editLocation.click();
    const editor = page.getByRole('dialog', { name: '일정 장소 수정', exact: true });
    const address = `${before.place.name} · ${before.place.address}`;
    await editor.getByRole('combobox', { name: '저장한 장소', exact: true }).selectOption(before.place.id);
    await expect(editor.getByRole('textbox', { name: '장소', exact: true })).toHaveValue(address);
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(dialog.locator('.event-location')).toContainText(address);
    await expect(editLocation).toBeFocused();
    await page.reload();
    await expect(dialog.locator('.event-location')).toContainText(address);
    await expect(attendees.getByText(before.member.name, { exact: true })).toBeVisible();
    const after = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('moim-demo-v1')!);
      return data.events.find((item: { id: string }) => item.id === 'event-coffee');
    });
    expect(after).toEqual({ ...before.event, location: address });
  });
}
