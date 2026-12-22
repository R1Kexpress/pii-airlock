import { test as base, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOCK_CHAT_SITE, MOCK_CHAT_URL } from './chat-site-fixture';

const repoRoot = path.dirname(
  path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url)))),
);
const userDataDir = path.join(repoRoot, '.playwright-extension-profile');

export type ExtensionFixtures = {
  context: BrowserContext;
  extensionId: string;
  mockChatPage: Page;
};

async function resolveExtensionId(context: BrowserContext): Promise<string> {
  let worker = context.serviceWorkers()[0];
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 30_000 });
  }
  const url = worker.url();
  const match = url.match(/chrome-extension:\/\/([^/]+)/);
  if (!match) {
    throw new Error(`Could not parse extension id from service worker URL: ${url}`);
  }
  return match[1];
}

export const test = base.extend<ExtensionFixtures>({
  context: async ({ playwright }, use) => {
    const extensionPath = path.join(repoRoot, 'dist');
    const context = await playwright.chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });
    await use(context);
    await context.close();
  },

  extensionId: async ({ context }, use) => {
    await use(await resolveExtensionId(context));
  },

  mockChatPage: async ({ context }, use) => {
    const page = await context.newPage();
    await page.goto(MOCK_CHAT_URL);
    await page.waitForSelector(MOCK_CHAT_SITE.customElement);
    await use(page);
    await page.close();
  },
});

export const expect = test.expect;

/** Reads shadow-DOM text via the mock page's test API. */
export async function mockChatApi(page: Page) {
  return page.evaluate(() => window.__MOCK_CHAT_API__);
}

export async function readMockInput(page: Page): Promise<string> {
  return page.locator(`${MOCK_CHAT_SITE.customElement} >>> ${MOCK_CHAT_SITE.input}`).innerText();
}

export async function fillMockInput(page: Page, text: string): Promise<void> {
  const input = page.locator(`${MOCK_CHAT_SITE.customElement} ${MOCK_CHAT_SITE.input}`);
  await input.click();
  await input.evaluate((el, value) => {
    el.textContent = value;
  }, text);
}

export async function clickMockSend(page: Page): Promise<void> {
  await page.locator(`${MOCK_CHAT_SITE.customElement} ${MOCK_CHAT_SITE.sendButton}`).click();
}

export async function getServiceWorker(context: BrowserContext) {
  let worker = context.serviceWorkers()[0];
  if (!worker) {
    worker = await context.waitForEvent('serviceworker');
  }
  return worker;
}

export async function readExtensionStorageSession(
  context: BrowserContext,
): Promise<Record<string, unknown>> {
  const worker = await getServiceWorker(context);
  return worker.evaluate(async () => {
    const data = await chrome.storage.session.get(null);
    return data as Record<string, unknown>;
  });
}

export function collectConsoleText(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    lines.push(msg.text());
  });
  return lines;
}

export function storageJsonContainsSensitive(
  data: Record<string, unknown>,
  needles: string[],
): string[] {
  const blob = JSON.stringify(data);
  return needles.filter((n) => blob.includes(n));
}

declare global {
  interface Window {
    __MOCK_CHAT_API__?: {
      setStreamChunks: (chunks: string[]) => void;
      getLastSentText: () => string;
      getDisplayedResponse: () => string;
      isStreaming: () => boolean;
    };
  }
}