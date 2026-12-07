import { test, expect, a11yProblems } from './fixtures';

const LAZY_PAGES = /\/assets\/(Docs|ApiReference|Studio|NewDeck|EditDeck|Admin|Dashboard|Account|Login|Practice)-[^/]+\.js$/;

test.describe('first load', () => {
  // A first visit: no service worker yet, so every file comes from the network.
  test.use({ serviceWorkers: 'block' });

  test('the home page loads only its own code, and takes the site settings from the page', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /4-character code/ })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(requests.filter((p) => LAZY_PAGES.test(p))).toEqual([]);
    expect(requests).not.toContain('/api/config');
  });

  test('a deck link fetches the deck once, while the scripts load, and the practice code ahead of time', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto('/p/KR24');
    await expect(page.getByText('Korean: first 14 words')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(requests.filter((p) => p === '/api/decks/code/KR24')).toHaveLength(1);
    expect(requests.some((p) => /\/assets\/Practice-[^/]+\.js$/.test(p))).toBe(true);
    await page.getByRole('link', { name: /Words/ }).first().click();
    await expect(page.getByRole('button', { name: /Got it, test me soon/ })).toBeVisible();
  });

  test('scripts arrive brotli-compressed and cached for a year', async ({ page }) => {
    const html = await (await page.request.get('/')).text();
    const entry = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)![1];
    const res = await page.request.get(entry, { headers: { 'Accept-Encoding': 'gzip, deflate, br, zstd' } });
    expect(res.headers()['content-encoding']).toBe('br');
    expect(res.headers()['vary']).toMatch(/Accept-Encoding/);
    expect(res.headers()['cache-control']).toContain('immutable');
    expect((await res.body()).length).toBeGreaterThan(100_000); // Playwright decodes it
  });
});

test.describe('a page file that cannot be fetched', () => {
  test.use({
    serviceWorkers: 'block',
    // The failed import and React's report of the error the page then catches.
    allowConsole: [/Failed to fetch dynamically imported module|error occurred in|could not load|Docs-/i],
  });

  test('shows a way out instead of a blank page', async ({ page }) => {
    await page.route(/\/assets\/Docs-[^/]+\.js$/, (route) => route.abort('internetdisconnected'));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /4-character code/ })).toBeVisible();
    await page.getByRole('link', { name: 'Manual' }).first().click();
    await expect(page.getByRole('heading', { name: 'This page could not load' })).toBeVisible({ timeout: 15_000 });
    expect(await a11yProblems(page)).toEqual([]);
    // Going elsewhere clears it.
    await page.getByRole('link', { name: 'Practice', exact: true }).click();
    await expect(page.getByRole('heading', { name: /4-character code/ })).toBeVisible();
  });
});
