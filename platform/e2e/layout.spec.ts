import { test, expect, a11yProblems, layoutProblems } from './fixtures';

/** Signed in as the sample admin, who owns decks, so every page has something on it. */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/auth/login', { data: { username: 'demo', password: 'demo1234' } })).ok()).toBe(true);
});

test.describe('fits a phone and a laptop', () => {
  test.use({ serviceWorkers: 'block' });

  test('no page scrolls sideways, and every control is big enough to tap', async ({ page }) => {
    const { decks } = await (await page.request.get('/api/studio/decks')).json();
    const deck = decks[0] as { id: string; code: string };
    const pages = [
      '/',
      `/p/${deck.code}`,
      `/p/${deck.code}/vocab`,
      `/p/${deck.code}/reading`,
      '/me',
      '/account',
      '/studio',
      '/studio/new',
      `/studio/decks/${deck.id}`,
      '/admin',
      '/docs',
      '/docs/api',
      '/@demo',
      '/login',
    ];
    const problems: string[] = [];
    // 320 px: WCAG 1.4.10 Reflow (nothing scrolls sideways; tap sizes are checked at the phone width). 375 px: a common phone. 1280 px: a laptop.
    for (const [width, minTarget] of [
      [320, 0],
      [375, 44],
      [1280, 24],
    ]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of pages) {
        await page.goto(path);
        await expect(page.locator('main')).not.toBeEmpty();
        await page.waitForLoadState('networkidle');
        for (const p of await layoutProblems(page, minTarget)) problems.push(`${width} px ${path}: ${p}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test('on a phone the Menu button opens the same links, and Escape closes it', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    const nav = page.locator('#site-menu');
    for (const name of ['Practice', 'My learning', 'Studio', 'Manual', 'Admin', /Your account/, 'Sign out'])
      await expect(nav.getByRole(name === 'Sign out' ? 'button' : 'link', { name })).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);

    await nav.getByRole('link', { name: 'Manual' }).click();
    await expect(page.getByRole('heading', { name: 'Manual', exact: true })).toBeVisible();
    await expect(nav).toBeHidden();

    await menu.click();
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();

    // On a laptop the links are in the header itself.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(menu).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Studio' })).toBeVisible();
  });
});
