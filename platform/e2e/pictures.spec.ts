import { test, expect, a11yProblems, signUp } from './fixtures';
import { exifTiff, pngWithMetadata, SECRET } from '../src/server/media/testing';

test.describe('pictures on words', () => {
  test('a teacher adds a picture to a word; it is shrunk to WebP without metadata, and learners see it', async ({ page }) => {
    await signUp(page);
    const res = await page.request.post('/api/studio/decks', { data: { title: 'Picture deck', targetLang: 'ko', sourceLang: 'en', cardText: '물 | water' } });
    const { deck } = await res.json();
    await page.goto(`/studio/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Words', exact: true }).click();
    await page.getByText('Audio and pictures (optional)').click();
    await page.getByLabel('Picture for 물').setInputFiles({ name: 'water.png', mimeType: 'image/png', buffer: Buffer.from(pngWithMetadata(64, [30, 90, 200])) });
    const thumb = page.getByRole('img', { name: 'Picture for 물' });
    await expect(thumb).toBeVisible();
    expect(await thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64);
    expect(await a11yProblems(page)).toEqual([]);

    const practice = await (await page.request.get(`/api/decks/code/${deck.code}`)).json();
    const id: string = practice.cards[0].imageMediaId;
    expect(id).toMatch(/\.webp$/); // re-encoded by the browser
    const file = await page.request.get(`/media/${id}`);
    expect(file.headers()['content-type']).toBe('image/webp');
    expect((await file.body()).includes(SECRET)).toBe(false);

    // The learner meets the word with its picture, and sees it again with the answer.
    await page.goto(`/p/${deck.code}/vocab`);
    await expect(page.getByText('New word')).toBeVisible();
    const picture = page.getByTestId('card-picture');
    await expect(picture).toBeVisible();
    expect(await picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    expect(await a11yProblems(page)).toEqual([]);

    // Removing it takes it off the card.
    await page.goto(`/studio/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Words', exact: true }).click();
    await page.getByText('Audio and pictures (optional)').click();
    await page.getByRole('button', { name: 'Remove picture' }).click();
    await expect(page.getByLabel('Picture for 물')).toBeVisible();
  });

  test('a phone photo uploaded as is loses its location data but stays upright', async ({ page }) => {
    await signUp(page);
    await page.goto('/studio');
    // A 40×20 JPEG from the browser's own encoder, with EXIF saying "rotate 90°" and a place name, as phones write it.
    const exif = [...exifTiff(6)];
    const uploaded = await page.evaluate(async (exif) => {
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 20;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#c33';
      ctx.fillRect(0, 0, 40, 20);
      const jpeg = new Uint8Array(await (await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.9))).arrayBuffer());
      const body = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(exif);
      const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
      const withExif = new Uint8Array([0xff, 0xd8, ...app1, ...jpeg.subarray(2)]);
      const fd = new FormData();
      fd.append('file', new Blob([withExif], { type: 'image/jpeg' }), 'photo.jpg');
      const r = await fetch('/api/media', { method: 'POST', body: fd });
      return (await r.json()) as { id: string };
    }, exif);
    expect(uploaded.id).toMatch(/\.jpg$/);
    const file = await page.request.get(`/media/${uploaded.id}`);
    expect((await file.body()).includes(SECRET)).toBe(false);
    // Shown rotated, as the EXIF orientation asks: 20 wide, 40 high.
    const size = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, `/media/${uploaded.id}`);
    expect(size).toEqual([20, 40]);
  });
});
