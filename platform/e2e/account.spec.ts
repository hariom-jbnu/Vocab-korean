import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, a11yProblems, signUp, outboxSize } from './fixtures';

async function makeDeck(page: Page, title: string) {
  const res = await page.request.post('/api/studio/decks', {
    data: { title, targetLang: 'ko', sourceLang: 'en', cardText: '물 | water\n밥 | rice\n집 | house\n책 | book' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()).deck as { id: string; code: string };
}

/** Answer whatever practice shows until `count` answers wait in the outbox. */
async function answerUntil(page: Page, count: number) {
  for (let i = 0; i < 40 && (await outboxSize(page)) < count; i++) {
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
  expect(await outboxSize(page)).toBeGreaterThanOrEqual(count);
}

test.describe('your account', () => {
  // No service worker: requests go straight to the network, where the test can hold them back.
  test.use({ serviceWorkers: 'block' });

  test('download everything, then delete the account with its name and password', async ({ page }) => {
    const username = await signUp(page, 'acct');
    const deck = await makeDeck(page, 'Mine to delete');

    await page.goto('/');
    await page.getByRole('link', { name: 'E2E Teacher' }).click();
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
    await expect(page.getByText('Username and password')).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);

    const downloading = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download my data' }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toMatch(/^vocab-my-data-\d{4}-\d{2}-\d{2}\.json$/);
    const text = await readFile((await file.path())!, 'utf8');
    const data = JSON.parse(text);
    expect(data.account.username).toBe(username);
    expect(data.decks.map((d: { code: string }) => d.code)).toEqual([deck.code]);
    expect(text).not.toMatch(/scrypt|passwordHash/);

    await page.getByRole('button', { name: 'Delete my account…' }).click();
    const confirm = page.getByRole('button', { name: 'Delete my account', exact: true });
    await expect(confirm).toBeDisabled();
    await page.getByLabel(`Type ${username} to confirm`).fill(username);
    await expect(confirm).toBeDisabled(); // the password is still missing
    await page.getByLabel('Your password').fill('secret123');
    expect(await a11yProblems(page)).toEqual([]);
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Your account is deleted' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    expect((await (await page.request.get('/api/me')).json()).user).toBeNull();
    expect((await page.request.get(`/api/decks/code/${deck.code}`)).status()).toBe(404);
  });

  test('on a shared device, answers wait for the account that gave them', async ({ page }) => {
    const ana = await signUp(page, 'ana');
    const deck = await makeDeck(page, 'Shared device');

    // Ana practices while her answers cannot reach the server (a dropped connection): they wait on this device.
    await page.route('**/api/progress', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()));
    await page.goto(`/p/${deck.code}/vocab`);
    await expect(page.locator('.card')).toBeVisible();
    await answerUntil(page, 2);
    const waiting = await outboxSize(page);

    // Ben signs in on the same browser. Ana's answers are not sent under his account.
    await page.request.post('/api/auth/logout');
    await signUp(page, 'ben');
    await page.goto('/account');
    await expect(page.getByText(`${waiting} answers from another account wait here.`)).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
    expect((await (await page.request.get('/api/me/export')).json()).answers).toEqual([]);

    // Ana signs in here again, with the connection back: her answers go out under her account.
    await page.request.post('/api/auth/logout');
    expect((await page.request.post('/api/auth/login', { data: { username: ana, password: 'secret123' } })).ok()).toBe(true);
    await page.unroute('**/api/progress');
    await page.goto('/account');
    await expect.poll(() => outboxSize(page), { timeout: 15_000 }).toBe(0);
    await expect(page.getByText('Every answer from this device has reached the server.')).toBeVisible();
    expect((await (await page.request.get('/api/me/export')).json()).answers).toHaveLength(waiting);
  });
});
