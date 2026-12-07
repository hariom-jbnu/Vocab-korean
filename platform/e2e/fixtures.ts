/**
 * Shared test setup: every page fails its test on a console error, an
 * uncaught exception or a Content Security Policy violation.
 */
import { test as base, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

export const test = base.extend<{ consoleErrors: string[]; allowConsole: RegExp[] }>({
  /** Console errors a test expects (it breaks something on purpose); everything else still fails the test. */
  allowConsole: [[], { option: true }],
  consoleErrors: [
    async ({ page, allowConsole }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() !== 'error' || /Failed to load resource: net::ERR_INTERNET_DISCONNECTED/.test(m.text())) return;
        if (!allowConsole.some((re) => re.test(m.text()))) errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      await use(errors);
      expect(errors, 'console errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

let counter = 0;
/** A new account for this test, signed in on this page's browser context. */
export async function signUp(page: Page, prefix = 'e2e'): Promise<string> {
  const username = `${prefix}_${Date.now().toString(36)}${counter++}`.slice(0, 24);
  const res = await page.request.post('/api/auth/register', { data: { username, password: 'secret123', displayName: 'E2E Teacher' } });
  expect(res.ok(), await res.text()).toBe(true);
  return username;
}

/** Answers waiting in the browser's outbox (localStorage: { owner, items }). */
export function outboxSize(page: Page): Promise<number> {
  return page.evaluate(() => {
    const stored: unknown = JSON.parse(localStorage.getItem('vp_outbox_v1') || '{}');
    return (Array.isArray(stored) ? stored : ((stored as { items?: unknown[] }).items ?? [])).length;
  });
}

/** WCAG 2.2 A and AA problems (target size included) that matter (serious or critical), with where they are. */
export async function a11yProblems(page: Page): Promise<string[]> {
  // Colors caught halfway through a transition (a button turning from primary to ghost) are not what anyone reads.
  // Endless ones (a pulsing play button) never finish, so only finite ones are waited for.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} ${n.html.slice(0, 120)} ${n.failureSummary?.split('\n').slice(1, 2).join('') ?? ''}`)
          .join(' | ')})`,
    );
}

/**
 * Layout problems on the page as it is now: the page scrolling sideways, and
 * controls smaller than `minTarget` px to tap (44 on a phone, WCAG 2.5.5; 24
 * with a mouse, WCAG 2.5.8). Links inside running text are exempt, as WCAG
 * allows; visually hidden inputs (1 px) are skipped.
 */
export async function layoutProblems(page: Page, minTarget: number): Promise<string[]> {
  return page.evaluate((min) => {
    const problems: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) problems.push(`page is ${root.scrollWidth} px wide in a ${root.clientWidth} px window`);
    for (const el of document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [role=button]')) {
      const box = el.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const inText = el.tagName === 'A' && style.display === 'inline' && /^(P|LI|TD|SPAN|SMALL|FOOTER|LABEL|B)$/.test(el.parentElement?.tagName ?? '');
      if (inText) continue;
      if (box.width < min || box.height < min) {
        const name = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('type') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
        problems.push(`${el.tagName.toLowerCase()} "${name}" is ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return problems;
  }, minTarget);
}

/**
 * Practice until the session summary, answering right: the word on screen is
 * looked up in the deck, and the option with its meaning is picked.
 */
export async function practiceToEnd(page: Page, meanings: Map<string, string>, maxSteps = 150) {
  for (let i = 0; i < maxSteps; i++) {
    if (await page.getByText('Session done').isVisible()) return;
    const meet = page.getByRole('button', { name: /Got it, test me soon/ });
    const know = page.getByRole('button', { name: /I know it/ });
    const next = page.getByRole('button', { name: /^Continue/ });
    if (await meet.isVisible()) await meet.click();
    else if (await next.isVisible()) await next.click();
    else if (await know.isVisible()) {
      const term = (await page.locator('.card [lang]').first().textContent())?.trim() ?? '';
      await know.click();
      const meaning = meanings.get(term);
      const option = meaning ? page.locator('.card button', { hasText: meaning }).first() : undefined;
      if (option && (await option.count())) await option.click();
      else await page.getByRole('button', { name: /Not in the list/ }).click();
    } else await page.waitForTimeout(100);
  }
  throw new Error('The session did not finish.');
}
