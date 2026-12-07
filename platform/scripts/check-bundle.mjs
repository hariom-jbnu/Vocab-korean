/**
 * Performance budget for what a learner downloads before the first page
 * shows: the JavaScript and CSS that index.html loads directly, measured
 * brotli-compressed (as the server sends them). CI fails when a change makes
 * the first load heavier than the budget; raise it on purpose, not by accident.
 *
 *   npm run build && npm run size
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const WEB = new URL('../dist/web/', import.meta.url).pathname;
/** Kilobytes, brotli. */
export const BUDGET = { firstLoadJs: 95, firstLoadCss: 10, largestLazyChunk: 25 };

const kb = (bytes) => Math.round((bytes / 1024) * 10) / 10;
const brotli = (file) => (existsSync(`${file}.br`) ? readFileSync(`${file}.br`).length : brotliCompressSync(readFileSync(file)).length);

if (!existsSync(join(WEB, 'index.html'))) {
  console.error('No build in dist/web. Run npm run build first.');
  process.exit(1);
}
const html = readFileSync(join(WEB, 'index.html'), 'utf8');
const first = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
const sum = (ext) => first.filter((f) => f.endsWith(ext)).reduce((n, f) => n + brotli(join(WEB, f)), 0);
const lazy = readdirSync(join(WEB, 'assets'))
  .filter((f) => f.endsWith('.js') && !first.includes(`assets/${f}`))
  .map((f) => ({ f, size: brotli(join(WEB, 'assets', f)) }))
  .sort((a, b) => b.size - a.size);

const rows = [
  ['First load: JavaScript', sum('.js'), BUDGET.firstLoadJs],
  ['First load: CSS', sum('.css'), BUDGET.firstLoadCss],
  [`Largest page file (${lazy[0]?.f ?? 'none'})`, lazy[0]?.size ?? 0, BUDGET.largestLazyChunk],
];
let over = false;
for (const [name, bytes, budget] of rows) {
  const ok = kb(bytes) <= budget;
  over ||= !ok;
  console.log(`${ok ? 'ok  ' : 'OVER'}  ${name.padEnd(48)} ${String(kb(bytes)).padStart(6)} KB of ${budget} KB (brotli)`);
}
if (over) {
  console.error('\nOver the performance budget. Load the new code on demand (src/web/pages/lazy.tsx), or raise BUDGET in scripts/check-bundle.mjs on purpose.');
  process.exit(1);
}
