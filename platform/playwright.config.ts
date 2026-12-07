/**
 * Browser tests: the production build, a fresh seeded database, real Chromium.
 * Run with `npm run e2e` (it builds the site first).
 */
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 8799);
const ci = !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  // Tests share one server and database; each signs up its own users, so order does not matter.
  workers: 1,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: ci ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: ci ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: {
    command: 'npx vite build --logLevel warn && node scripts/build-server.mjs && npx tsx e2e/server.ts',
    url: `http://localhost:${port}/api/ready`,
    env: { E2E_PORT: String(port) },
    reuseExistingServer: !ci,
    timeout: 120_000,
    stdout: 'pipe',
  },
});
