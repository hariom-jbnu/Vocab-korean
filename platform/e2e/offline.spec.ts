import { test, expect, a11yProblems, signUp } from './fixtures';
import { pngWithMetadata } from '../src/server/media/testing';

test.describe('offline practice', () => {
  test('a saved deck opens and runs with no connection, pictures included; answers are sent once back online', async ({ page, context }) => {
    await signUp(page);
    // Uploaded from the site itself, as the editor does (form posts must come from our own pages).
    await page.goto('/studio');
    const png = [...pngWithMetadata(16)];
    const imageMediaId = await page.evaluate(async (bytes) => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'water.png');
      return ((await (await fetch('/api/media', { method: 'POST', body: fd })).json()) as { id: string }).id;
    }, png);
    expect(imageMediaId).toMatch(/\.png$/);
    const created = await page.request.post('/api/studio/decks', {
      data: {
        title: 'Offline deck',
        targetLang: 'ko',
        sourceLang: 'en',
        cards: [
          { term: '물', meaning: 'water', imageMediaId },
          { term: '밥', meaning: 'rice' },
          { term: '집', meaning: 'house' },
        ],
      },
    });
    const { deck } = await created.json();

    await page.goto(`/p/${deck.code}`);
    // The first visit installs the service worker; the button waits until it controls the page.
    const save = page.getByRole('button', { name: 'Save for offline' });
    await expect(save).toBeEnabled({ timeout: 20_000 });
    await save.click();
    await expect(page.getByRole('heading', { name: 'Saved for offline' })).toBeVisible();
    await expect(page.getByText(/3 words and 1 recording or picture\./)).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);

    await context.setOffline(true);
    // A cold start with no network: the page, the deck and its picture all come from this device.
    const home = await page.goto('/');
    expect(home?.fromServiceWorker()).toBe(true);
    await expect(page.getByText('You are offline.')).toBeVisible();
    await page.getByRole('link', { name: 'Offline deck' }).click();
    await page.goto(`/p/${deck.code}/vocab`);
    await expect(page.getByText('New word')).toBeVisible();

    const outbox = () => page.evaluate(() => JSON.parse(localStorage.getItem('vp_outbox_v1') || '[]').length);
    for (let i = 0; i < 40 && (await outbox()) < 2; i++) {
      const shown = page.getByTestId('card-picture');
      if (await shown.isVisible()) expect(await shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 16)).toBe(true);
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
    expect(await outbox()).toBeGreaterThanOrEqual(2);

    await context.setOffline(false);
    await expect.poll(outbox, { timeout: 15_000 }).toBe(0);

    // Removing the copy forgets the deck on this device.
    await page.goto(`/p/${deck.code}`);
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('button', { name: 'Save for offline' })).toBeVisible();
    expect(await page.evaluate(async () => (await (await caches.open('vp-media')).keys()).length)).toBe(0);
  });

  test('the app can be installed: manifest, icons, and no long caching of the service worker', async ({ page }) => {
    const manifest = await page.request.get('/manifest.webmanifest');
    expect(manifest.headers()['content-type']).toMatch(/manifest\+json/);
    expect(manifest.headers()['cache-control']).toBe('no-cache');
    const m = await manifest.json();
    expect(m).toMatchObject({ short_name: 'Vocab', display: 'standalone', start_url: '/' });
    for (const icon of m.icons) expect((await page.request.get(icon.src)).status()).toBe(200);
    const sw = await page.request.get('/sw.js');
    expect(sw.headers()['cache-control']).toBe('no-cache');
  });
});
