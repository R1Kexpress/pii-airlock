import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const extensionDist = path.join(repoRoot, 'dist');
const mockChatPort = Number(process.env.MOCK_CHAT_PORT ?? 4173);

/**
 * Chromium must load the MV3 extension from `dist/` (run `npm run build` first).
 *
 * Headless note: extension APIs are unsupported in the default headless shell.
 * CI runs e2e under xvfb with `headless: false` (see `.github/workflows/ci.yml`).
 */
export default defineConfig({
  testDir: path.join(repoRoot, 'tests/e2e'),
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium-extension',
      use: {
        ...devices['Desktop Chrome'],
        headless: false,
        launchOptions: {
          args: [
            `--disable-extensions-except=${extensionDist}`,
            `--load-extension=${extensionDist}`,
            '--no-first-run',
            '--no-default-browser-check',
          ],
        },
      },
    },
  ],
  webServer: {
    command: `node ${path.join(repoRoot, 'tests/e2e/fixtures/static-server.mjs')}`,
    port: mockChatPort,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});