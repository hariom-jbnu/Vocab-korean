/**
 * Renders the app icons (PNG) from public/icons/icon.svg with the bundled
 * Chromium, so the home-screen icons match the favicon. Run after changing
 * the SVG: node scripts/make-icons.mjs
 *
 * "maskable" icons get a full-bleed background with the mark inside the
 * central 80 % safe zone, as Android crops them into circles or squircles.
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const svg = readFileSync('public/icons/icon.svg', 'utf8');
const mark = svg.replace(/<rect[^>]*\/>/, '').replace(/<svg[^>]*>|<\/svg>/g, '');
const icons = [
  { file: 'icon-192.png', size: 192, html: svg },
  { file: 'icon-512.png', size: 512, html: svg },
  { file: 'apple-touch-icon.png', size: 180, html: svg.replace('rx="8"', 'rx="0"') },
  {
    file: 'icon-maskable-512.png',
    size: 512,
    html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#0f766e"/><g transform="translate(3.2 3.2) scale(0.8)">${mark}</g></svg>`,
  },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const { file, size, html } of icons) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${html}`);
  await page.screenshot({ path: `public/icons/${file}`, omitBackground: true });
  console.log(`public/icons/${file}`);
}
await browser.close();
