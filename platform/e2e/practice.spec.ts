import { test, expect, a11yProblems, practiceToEnd } from './fixtures';

async function meaningsOf(request: import('@playwright/test').APIRequestContext, code: string) {
  const deck = await (await request.get(`/api/decks/code/${code}`)).json();
  return new Map<string, string>(deck.cards.map((c: { term: string; meaning: string }) => [c.term, c.meaning]));
}

test.describe('learner', () => {
  test('a guest practises a whole session and sees it on My learning', async ({ page }) => {
    const meanings = await meaningsOf(page.request, 'KR24');
    await page.goto('/p/KR24/vocab');
    await expect(page.getByRole('button', { name: /Got it, test me soon/ })).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
    await practiceToEnd(page, meanings);
    await expect(page.getByText('Session done')).toBeVisible();

    // Every answer reached the server: nothing waits in the outbox.
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('vp_outbox_v1') || '[]').length)).toBe(0);

    await page.goto('/me');
    await expect(page.getByRole('heading', { name: 'My learning' })).toBeVisible();
    await expect(page.getByText('Korean: first 14 words')).toBeVisible();
    const studied = page.locator('text=Words studied').locator('..');
    await expect(studied).toContainText('10');
    expect(await a11yProblems(page)).toEqual([]);
  });

  test('answers given offline are sent when the connection comes back', async ({ page, context }) => {
    await page.goto('/p/ES25/vocab');
    await expect(page.locator('.card')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    const outbox = () => page.evaluate(() => JSON.parse(localStorage.getItem('vp_outbox_v1') || '[]').length);
    // Answer whatever comes up until a few answers wait on this device.
    for (let i = 0; i < 40 && (await outbox()) < 3; i++) {
      for (const name of [/Got it, test me soon/, /^Continue/, /I don't know/]) {
        const b = page.getByRole('button', { name }).first();
        if (await b.isVisible()) {
          await b.click();
          break;
        }
      }
      const option = page.locator('.card button.rounded-xl').first();
      if (await option.isVisible()) await option.click();
    }
    expect(await outbox()).toBeGreaterThanOrEqual(3);
    await expect(page.getByText(/saved on this device/)).toBeVisible();

    await context.setOffline(false);
    await expect.poll(outbox, { timeout: 15_000 }).toBe(0);
    await expect(page.getByText(/saved on this device/)).toBeHidden();
  });
});
