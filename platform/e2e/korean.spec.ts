import { convertHangulToQwerty } from 'es-hangul';
import type { Page } from '@playwright/test';
import { test, expect, a11yProblems, signUp } from './fixtures';

/** Move through "meet the word" screens until a writing prompt shows; return the expected Korean word. */
async function nextWritingPrompt(page: Page, termOf: Map<string, string>): Promise<string> {
  const prompt = page.getByText('Write the word for');
  for (let i = 0; i < 20 && !(await prompt.isVisible()); i++) {
    const meet = page.getByRole('button', { name: /Got it, test me soon/ });
    if (await meet.isVisible()) await meet.click();
    else await page.waitForTimeout(100);
  }
  await expect(prompt).toBeVisible();
  const meaning = (await prompt.locator('xpath=following-sibling::div[1]').textContent())!.trim();
  const term = termOf.get(meaning);
  expect(term, `no word for "${meaning}"`).toBeTruthy();
  return term!;
}

test.describe('Korean writing help', () => {
  test('a wrong spelling is explained letter by letter; English-keyboard typing is read as Hangul', async ({ page }) => {
    const deck = await (await page.request.get('/api/decks/code/KR24')).json();
    const termOf = new Map<string, string>(deck.cards.map((c: { term: string; meaning: string }) => [c.meaning, c.term]));
    await page.goto('/p/KR24/writing');

    // 1. An extra syllable: marked, and named in plain words.
    const first = await nextWritingPrompt(page, termOf);
    await page.getByRole('textbox').fill(`${first}요`);
    await page.getByRole('button', { name: /^Check/ }).click();
    const feedback = page.getByTestId('spelling-feedback');
    await expect(feedback).toBeVisible();
    await expect(feedback).toContainText('Not in the word: 요.');
    await expect(feedback).toContainText('struck out: not in the word');
    expect(await a11yProblems(page)).toEqual([]);
    await page.getByRole('button', { name: /^Continue/ }).click();

    // 2. The right word typed with the keyboard on English letters counts, and says so.
    const second = await nextWritingPrompt(page, termOf);
    await page.getByRole('textbox').fill(convertHangulToQwerty(second));
    await page.getByRole('button', { name: /^Check/ }).click();
    await expect(page.getByText('Right!')).toBeVisible();
    await expect(page.getByText(`(read as ${second}: your keyboard was on English letters)`)).toBeVisible();
    await page.getByRole('button', { name: /^Continue/ }).click();

    // 3. Romanization instead of Hangul: wrong, with a hint to switch keyboards.
    await nextWritingPrompt(page, termOf);
    await page.getByRole('textbox').fill('zzqqxx');
    await page.getByRole('button', { name: /^Check/ }).click();
    await expect(page.getByText(/This word is written in Korean letters \(Hangul\)/)).toBeVisible();
  });

  test('a teacher adds romanization to pasted Korean words in one click', async ({ page }) => {
    await signUp(page, 'kor');
    await page.goto('/studio/new');
    await page.getByLabel('Title').fill('Romanize me');
    await page.getByLabel('Words, one per line').fill('물 | पानी\n학교 | स्कूल | hakgyo\n백마 | सफ़ेद घोड़ा');
    await expect(page.getByText('2 words have no romanization.')).toBeVisible();
    await page.getByRole('button', { name: 'Add it automatically' }).click();
    await expect(page.getByLabel('Words, one per line')).toHaveValue('물 | पानी | mul\n학교 | स्कूल | hakgyo\n백마 | सफ़ेद घोड़ा | baengma');
    await expect(page.getByRole('status')).toContainText('Added romanization to 2 words.');
    expect(await a11yProblems(page)).toEqual([]);
    await page.getByRole('button', { name: 'Create deck and get a code' }).click();
    await expect(page).toHaveURL(/created=1/);
    const id = new URL(page.url()).pathname.split('/').pop();
    const saved = await (await page.request.get(`/api/studio/decks/${id}`)).json();
    expect(saved.cards.map((c: { reading?: string }) => c.reading)).toEqual(['mul', 'hakgyo', 'baengma']);
  });
});
