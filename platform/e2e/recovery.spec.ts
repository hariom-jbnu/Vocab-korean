import { test, expect, a11yProblems, signUp } from './fixtures';

test.describe('forgotten password', () => {
  // The used link answers 410, which the browser reports in the console.
  test.use({ allowConsole: [/status of 410/] });

  test('an admin makes a reset link, the learner sets a new password once and signs in with it', async ({ page, browser }) => {
    // The learner, signed in on another device that the reset must sign out.
    const username = await signUp(page, 'forgot');
    const learner = await browser.newContext();
    const learnerPage = await learner.newPage();

    // The admin makes the link on the Admin page.
    const admin = await browser.newContext();
    const adminPage = await admin.newPage();
    expect((await adminPage.request.post('/api/auth/login', { data: { username: 'demo', password: 'demo1234' } })).ok()).toBe(true);
    await adminPage.goto('/admin');
    await adminPage.getByLabel('Their username').fill(username);
    await adminPage.getByRole('button', { name: 'Make reset link' }).click();
    const linkBox = adminPage.getByLabel('Reset link');
    await expect(linkBox).toHaveValue(/\/reset-password#[A-Za-z0-9_-]{43}$/);
    expect(await a11yProblems(adminPage)).toEqual([]);
    const link = await linkBox.inputValue();

    // The learner opens it: the secret leaves the address bar at once.
    await learnerPage.goto(link);
    await expect(learnerPage.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await expect(learnerPage.getByText(`(${username})`)).toBeVisible();
    expect(new URL(learnerPage.url()).hash).toBe('');
    expect(await a11yProblems(learnerPage)).toEqual([]);

    await learnerPage.getByLabel('New password').fill('password1');
    await learnerPage.getByRole('button', { name: 'Set new password' }).click();
    await expect(learnerPage.getByText(/most common/)).toBeVisible();

    await learnerPage.getByLabel('New password').fill('gimbap on the train');
    await learnerPage.getByRole('button', { name: 'Set new password' }).click();
    await expect(learnerPage.getByText('Your password is changed. Sign in with the new one.')).toBeVisible();
    await expect(learnerPage.getByLabel('Username')).toHaveValue(username);
    await learnerPage.getByLabel('Password').fill('gimbap on the train');
    await learnerPage.locator('form').getByRole('button', { name: 'Sign in' }).click();
    await expect(learnerPage).toHaveURL(/\/$/);
    await expect(learnerPage.getByRole('link', { name: 'E2E Teacher' })).toBeVisible();

    // The other device was signed out.
    expect((await (await page.request.get('/api/me')).json()).user).toBeNull();

    // The link is spent.
    await learnerPage.goto(link);
    await expect(learnerPage.getByText(/expired or was already used/)).toBeVisible();

    await admin.close();
    await learner.close();
  });

  test('the sign-in page says what to do', async ({ page }) => {
    await page.goto('/login');
    await page.getByText('Forgot your password?').click();
    await expect(page.getByText(/Ask the person who runs this site for a reset link/)).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
  });
});
