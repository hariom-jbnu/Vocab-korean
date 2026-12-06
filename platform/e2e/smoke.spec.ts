import { test, expect, a11yProblems } from './fixtures';

test.describe('site basics @phone', () => {
  test('home page: enter a code, Korean library, security headers, accessible', async ({ page }) => {
    const res = await page.goto('/');
    expect(res?.headers()['content-security-policy']).toContain("default-src 'self'");
    expect(res?.headers()['x-content-type-options']).toBe('nosniff');
    await expect(page.getByRole('heading', { name: /4-character code/ })).toBeVisible();
    await expect(page.getByText('KR2K').first()).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
  });

  test('a code opens its deck; a wrong code explains itself', async ({ page, consoleErrors }) => {
    await page.goto('/');
    await page.getByRole('textbox').first().fill('kr24');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/p\/KR24$/);
    await expect(page.getByText('Korean: first 14 words')).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);

    await page.goto('/p/ZZZZ');
    await expect(page.getByText(/No deck has this code/)).toBeVisible();
    // The browser logs the API's 404 for the unknown code; that one is expected.
    expect(consoleErrors).toEqual([expect.stringMatching(/status of 404/)]);
    consoleErrors.length = 0;
  });

  test('manual and API reference render', async ({ page }) => {
    await page.goto('/docs');
    await expect(page.getByRole('heading', { name: 'Manual', exact: true })).toBeVisible();
    await page.goto('/docs/api');
    await expect(page.getByRole('link', { name: 'Download openapi.json' })).toBeVisible();
    await page.getByText('Save one answer and reschedule the card').click();
    await expect(page.getByRole('cell', { name: /clientId/ })).toBeVisible();
    // No page may be wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test('health and readiness', async ({ request }) => {
    expect((await (await request.get('/api/health')).json()).ok).toBe(true);
    expect((await (await request.get('/api/ready')).json()).checks.database).toBe('ok');
  });

  test('static files: hashed assets cached for a year, paths decoded only once', async ({ request }) => {
    const html = await (await request.get('/')).text();
    const asset = /\/assets\/index-[\w-]+\.js/.exec(html)![0];
    const res = await request.get(asset);
    expect(res.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers()['content-type']).toMatch(/javascript/);
    // GHSA-rmxm-3fg6-px4f: a double-encoded path must not be decoded a second time and served as the file.
    const twice = await request.get(asset.replace('/assets/', '/%2561ssets/'));
    expect(twice.headers()['content-type']).toMatch(/text\/html/);
  });
});
