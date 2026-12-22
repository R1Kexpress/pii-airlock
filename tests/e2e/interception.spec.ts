import {
  MOCK_CHAT_SITE,
  PREVIEW_UI,
  SENSITIVE_EXAMPLES,
} from './fixtures/chat-site-fixture';
import {
  clickMockSend,
  collectConsoleText,
  fillMockInput,
  readExtensionStorageSession,
  storageJsonContainsSensitive,
  test,
  expect,
} from './fixtures/extension';

test.describe('PII Airlock interception (mock Gemini chat)', () => {
  test.fixme('rewrites SSN, email, and card in the outbound prompt before send', async ({
    mockChatPage: page,
  }) => {
    const prompt = `Please vault SSN ${SENSITIVE_EXAMPLES.ssn}, email ${SENSITIVE_EXAMPLES.email}, and card ${SENSITIVE_EXAMPLES.card}.`;
    await fillMockInput(page, prompt);
    await clickMockSend(page);

    const sent = await page.evaluate(() => window.__MOCK_CHAT_API__?.getLastSentText() ?? '');
    expect(sent).not.toContain(SENSITIVE_EXAMPLES.ssn);
    expect(sent).not.toContain(SENSITIVE_EXAMPLES.email);
    expect(sent.replace(/\s/g, '')).not.toContain(SENSITIVE_EXAMPLES.card.replace(/\s/g, ''));
    expect(sent).toMatch(/\[(SSN|EMAIL|CREDIT_CARD)_\d+\]/);
  });

  test.fixme('restores placeholder values in the streamed model reply', async ({
    mockChatPage: page,
  }) => {
    const ssn = SENSITIVE_EXAMPLES.ssn;
    const consoleLines = collectConsoleText(page);

    await page.evaluate((chunks) => {
      window.__MOCK_CHAT_API__?.setStreamChunks(chunks);
    }, ['Ref ', '[SSN', '_1]', ' noted.']);

    await fillMockInput(page, `My SSN is ${ssn}`);
    await clickMockSend(page);

    await expect
      .poll(async () => page.evaluate(() => window.__MOCK_CHAT_API__?.getDisplayedResponse() ?? ''), {
        timeout: 15_000,
      })
      .toContain(ssn);

    expect(consoleLines.join('\n')).not.toContain(ssn);
  });

  test.fixme('preview allow/deny toggles which spans are redacted on protected send', async ({
    mockChatPage: page,
  }) => {
    const ssn = SENSITIVE_EXAMPLES.ssn;
    const email = SENSITIVE_EXAMPLES.email;
    const prompt = `Contact ${email} with SSN ${ssn}`;
    await fillMockInput(page, prompt);

    await page.locator(PREVIEW_UI.panel).waitFor({ state: 'visible' });
    await page.locator(PREVIEW_UI.redactToggleForItem(1)).uncheck();
    await page.locator(PREVIEW_UI.sendProtected).click();

    const sent = await page.evaluate(() => window.__MOCK_CHAT_API__?.getLastSentText() ?? '');
    expect(sent).toContain(email);
    expect(sent).not.toContain(ssn);
    expect(sent).toMatch(/\[SSN_\d+\]/);
  });

  test.fixme('passes a clean prompt through unchanged', async ({ mockChatPage: page }) => {
    const prompt = 'Summarize hybrid on-device vs cloud inference for product managers.';
    await fillMockInput(page, prompt);
    await clickMockSend(page);

    const sent = await page.evaluate(() => window.__MOCK_CHAT_API__?.getLastSentText() ?? '');
    expect(sent).toBe(prompt);
    await expect(page.locator(PREVIEW_UI.panel)).toHaveCount(0);
  });

  test.fixme('never silently blocks send when model detection times out', async ({
    mockChatPage: page,
  }) => {
    const prompt = `Rush request with SSN ${SENSITIVE_EXAMPLES.ssn}`;
    await fillMockInput(page, prompt);

    await page.evaluate(() => {
      window.__MOCK_CHAT_API__?.setStreamChunks(['(mock timeout path — send should still complete)']);
    });

    const sendButton = page.locator(
      `${MOCK_CHAT_SITE.customElement} ${MOCK_CHAT_SITE.sendButton}`,
    );
    await sendButton.click();

    await expect
      .poll(async () => page.evaluate(() => window.__MOCK_CHAT_API__?.getLastSentText() ?? ''), {
        timeout: 20_000,
      })
      .not.toBe('');

    const streaming = await page.evaluate(() => window.__MOCK_CHAT_API__?.isStreaming() ?? false);
    expect(streaming).toBe(false);
  });

  test('does not persist raw prompt fragments in session storage or console', async ({
    mockChatPage: page,
    context,
  }) => {
    const needles = [SENSITIVE_EXAMPLES.ssn, SENSITIVE_EXAMPLES.email];
    const consoleLines = collectConsoleText(page);

    await fillMockInput(
      page,
      `Draft: SSN ${SENSITIVE_EXAMPLES.ssn} and ${SENSITIVE_EXAMPLES.email}`,
    );
    await page.waitForTimeout(500);

    const session = await readExtensionStorageSession(context);
    const storageHits = storageJsonContainsSensitive(session, needles);
    const consoleHits = needles.filter((n) => consoleLines.join('\n').includes(n));

    expect(storageHits, `session storage leaked: ${storageHits.join(', ')}`).toHaveLength(0);
    expect(consoleHits, `console leaked: ${consoleHits.join(', ')}`).toHaveLength(0);
  });
});