import { test, expect, a11yProblems, signUp } from './fixtures';

test.describe('teacher', () => {
  test('creates a deck from pasted words, shares the code, and a guest opens it', async ({ page, browser }) => {
    await signUp(page);
    await page.goto('/studio/new');
    await page.getByLabel('Title').fill('E2E food words');
    await page.getByRole('button', { name: 'Fill a sample' }).click();
    await expect(page.getByText('5 words ready')).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
    await page.getByRole('button', { name: 'Create deck and get a code' }).click();
    await expect(page).toHaveURL(/\/studio\/decks\/.+created=1/);
    const code = (await page
      .locator('.font-mono')
      .filter({ hasText: /^[A-Z2-9]{4}$/ })
      .first()
      .textContent())!.trim();
    expect(code).toMatch(/^[A-Z2-9]{4}$/);

    const guest = await browser.newContext();
    const learner = await guest.newPage();
    await learner.goto(`/p/${code}`);
    await expect(learner.getByText('E2E food words')).toBeVisible();
    await guest.close();
  });

  test('imports a CSV with a column mapping, then downloads the deck as CSV', async ({ page }) => {
    await signUp(page);
    await page.goto('/studio/new');
    const csv = '﻿English,Korean,Example\nwater,물,물 좀 주세요.\nrice,밥,밥을 먹어요.\nfriend,친구,\n';
    await page.locator('#import-file').setInputFiles({ name: 'my_words.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.getByText('What each column holds')).toBeVisible();
    await expect(page.getByLabel('Title')).toHaveValue('my words');
    await expect(page.getByText('3 words ready')).toBeVisible();
    // The guess: Korean is the word, English the meaning; switch the example column off and on again.
    const exampleSelect = page.locator('#import-col-2');
    await expect(exampleSelect).toHaveValue('example');
    await exampleSelect.selectOption('ignore');
    await exampleSelect.selectOption('example');
    // No romanization column: it is added automatically (on by default for Korean).
    await expect(page.getByLabel(/Add romanization to the 3 words without it/)).toBeChecked();
    await expect(page.getByText('Added to 3.')).toBeVisible();
    await expect(page.getByText('· mul')).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
    await page.getByRole('button', { name: 'Create deck and get a code' }).click();
    await expect(page).toHaveURL(/created=1/);

    await page.getByRole('button', { name: 'Words', exact: true }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^my-words-[A-Z2-9]{4}\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'));
    expect(text).toContain('물,water,mul,,,,물 좀 주세요.');
    expect(text).toContain('친구,friend,chingu');
  });

  test('imports a package exported by Anki, with its audio and pictures: only the used files are uploaded and land on the cards', async ({ page }) => {
    await signUp(page);
    await page.goto('/studio/new');
    const uploads: number[] = [];
    page.on('request', (r) => r.url().includes('/api/studio/import/') && uploads.push(r.postDataBuffer()?.length ?? 0));
    // Written by Anki's own exporter: zstd collection, WAL header, unicase collation, zstd-packed media, one unused file.
    await page.locator('#import-file').setInputFiles('src/server/importers/fixtures/anki-modern.apkg');
    await expect(page.getByText('3 words ready')).toBeVisible();
    await expect(page.getByLabel(/Import the audio of 2 words and the pictures of 1 word/)).toBeChecked();
    await expect(page.getByText('3 files will be uploaded when you create the deck.')).toBeVisible();
    expect(await a11yProblems(page)).toEqual([]);
    await page.getByRole('button', { name: 'Create deck and get a code' }).click();
    await expect(page).toHaveURL(/created=1&audio=2&pictures=1&mediaSkipped=0/);
    await expect(page.getByRole('status')).toContainText('Came along: 2 recordings and 1 picture.');
    // The preview sent the collection and the media list; one batch held the three used files.
    expect(uploads).toHaveLength(2);

    const code = (await page
      .locator('.font-mono')
      .filter({ hasText: /^[A-Z2-9]{4}$/ })
      .first()
      .textContent())!.trim();
    const deck = await (await page.request.get(`/api/decks/code/${code}`)).json();
    const school = deck.cards.find((c: { term: string }) => c.term === '학교');
    expect(school.audioMediaId).toMatch(/\.wav$/);
    const water = deck.cards.find((c: { term: string }) => c.term === '물');
    expect(water.audioMediaId).toBeUndefined();
    expect(water.imageMediaId).toMatch(/\.png$/);
    const audio = await page.request.get(`/media/${school.audioMediaId}`);
    expect(audio.headers()['content-type']).toBe('audio/wav');
  });

  test('sets a deck memory rule', async ({ page }) => {
    await signUp(page);
    const res = await page.request.post('/api/studio/decks', { data: { title: 'Rules deck', targetLang: 'ko', sourceLang: 'en', cardText: '물 | water\n밥 | rice' } });
    const { deck } = await res.json();
    await page.goto(`/studio/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Rules', exact: true }).click();
    const memory = page.locator('section', { has: page.getByRole('heading', { name: 'Memory' }) });
    await memory.locator('input').first().fill('95');
    await page.getByRole('button', { name: /Save rules/ }).click();
    await expect.poll(async () => (await (await page.request.get(`/api/studio/decks/${deck.id}`)).json()).deck.ruleOverrides).toEqual({ memory: { retention: 0.95 } });
  });
});
