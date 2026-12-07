/**
 * How fast a first visit is on a slow phone: Slow 4G (150 ms round trip,
 * 1.6 Mbps down) and a CPU 4 times slower, empty cache, no service worker.
 * Prints the median of 3 runs per page: when the page's content shows
 * ("ready"), Largest Contentful Paint, and kilobytes transferred.
 *
 *   npm run build && npm start          # in one terminal
 *   npm run perf                        # in another (or: node scripts/measure-first-load.mjs <url> /,/p/KR24)
 */
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:8787';
const paths = (process.argv[3] ?? '/,/p/KR24,/p/KR24/vocab').split(',');
const browser = await chromium.launch();
const rows = [];
for (const path of paths) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 412, height: 915 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const types = {};
    let bytes = 0;
    let js = 0;
    cdp.on('Network.responseReceived', (e) => (types[e.requestId] = e.type));
    cdp.on('Network.loadingFinished', (e) => {
      bytes += e.encodedDataLength;
      if (types[e.requestId] === 'Script') js += e.encodedDataLength;
    });
    await page.addInitScript(() => {
      window.__lcp = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__lcp = e.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    });
    const started = Date.now();
    await page.goto(base + path);
    await page.waitForSelector('main h1, main h2, main .card', { timeout: 30_000 });
    const ready = Date.now() - started;
    await page.waitForLoadState('networkidle');
    runs.push({ ready, lcp: Math.round(await page.evaluate(() => window.__lcp)), kb: Math.round(bytes / 1024), scriptsKb: Math.round(js / 1024) });
    await ctx.close();
  }
  runs.sort((a, b) => a.lcp - b.lcp);
  rows.push({ page: path, ...runs[1] });
}
await browser.close();
console.table(rows);
