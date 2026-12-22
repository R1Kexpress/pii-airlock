/**
 * Integration test of the whole content-script pipeline against a DOM modelled on the QA mock chat
 * fixture (tests/e2e/fixtures/mock-chat.html in PR #10): a custom element with an OPEN shadow
 * root, a contenteditable composer, a send button that reads the composer at click time, and a
 * response element that is reused for every turn and rewritten with the accumulated text.
 * The service worker is replaced by a stub that runs the real regex detector.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPiiRegex } from '../detection/regex';
import { PROTOCOL_VERSION, type ProtectPromptRequest } from '../protocol/messages';
import { GEMINI_SITE, type SiteConfig } from '../sites/config';
import { startAirlock, type AirlockHandle } from './airlock';
import { createOverlay } from './overlay';

const SSN = '123-45-6789';
const EMAIL = 'ada.lovelace@example.co.uk';

const MOCK_SITE: SiteConfig = {
  ...GEMINI_SITE,
  input: { ...GEMINI_SITE.input, selectors: ['[data-testid="mock-chat-input"]'] },
  send: { ...GEMINI_SITE.send, buttonSelectors: ['[data-testid="mock-chat-send"]'] },
  response: {
    messageSelectors: ['[data-testid="mock-chat-response"]'],
    userMessageSelectors: [],
    streamingIndicatorSelectors: [],
  },
};

class MockGeminiChat extends HTMLElement {
  chunks: string[] = ['Sure, ', '[SSN', '_1]', ' is on file for ', '[EMAIL_1]', '.'];
  streaming = false;
  sent = '';
  sendClicks = 0;

  connectedCallback(): void {
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <div class="composer" contenteditable="true" role="textbox" data-testid="mock-chat-input"></div>
      <button type="button" data-testid="mock-chat-send">Send</button>
      <div data-testid="mock-chat-response"></div>`;
    shadow.querySelector('button')!.addEventListener('click', () => void this.handleSend());
  }

  get input(): HTMLElement {
    return this.shadowRoot!.querySelector('[data-testid="mock-chat-input"]')!;
  }
  get response(): HTMLElement {
    return this.shadowRoot!.querySelector('[data-testid="mock-chat-response"]')!;
  }

  private async handleSend(): Promise<void> {
    this.sendClicks += 1;
    this.sent = this.input.innerText.replace(/\n+$/, '');
    this.input.textContent = '';
    this.response.textContent = '';
    this.streaming = true;
    let acc = '';
    for (const chunk of this.chunks) {
      await new Promise((r) => setTimeout(r, 8));
      acc += chunk;
      this.response.textContent = acc;
    }
    this.streaming = false;
  }
}
customElements.define('mock-gemini-chat', MockGeminiChat);

function stubChrome(options: { workerDown?: boolean } = {}): ReturnType<typeof vi.fn> {
  const sendMessage = vi.fn(async (message: unknown) => {
    const m = message as ProtectPromptRequest;
    if (options.workerDown) throw new Error('Could not establish connection');
    return {
      ok: true,
      v: PROTOCOL_VERSION,
      requestId: m.requestId,
      outcome: 'detected',
      spans: detectPiiRegex(m.text),
      textLength: m.text.length,
      detection: { regex: true, model: 'used', degraded: false },
      elapsedMs: 1,
    };
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  return sendMessage;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until<T>(fn: () => T | undefined | null | false, timeout = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('timeout waiting for condition');
    await wait(10);
  }
}

function overlayRoot(): ShadowRoot | null {
  return document.querySelector('[data-airlock-overlay]')?.shadowRoot ?? null;
}

describe('content script against the mock chat fixture', () => {
  let chat: MockGeminiChat;
  let handle: AirlockHandle;

  beforeEach(() => {
    vi.stubEnv('VITE_AIRLOCK_OPEN_SHADOW', '1');
    // happy-dom has no execCommand; emulate insertText on the contenteditable.
    (document as unknown as { execCommand: unknown }).execCommand = (cmd: string, _ui: boolean, value?: string) => {
      const input = chat.input;
      if (cmd === 'insertText') input.textContent = (input.textContent ?? '') + (value ?? '');
      return true;
    };
    document.body.innerHTML = '<mock-gemini-chat></mock-gemini-chat>';
    chat = document.querySelector('mock-gemini-chat') as MockGeminiChat;
    stubChrome();
    handle = startAirlock(MOCK_SITE, { ui: createOverlay(), log: false });
  });

  afterEach(() => {
    handle.stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    delete (document as unknown as { execCommand?: unknown }).execCommand;
    document.body.innerHTML = '';
  });

  const clickSend = (): void => chat.shadowRoot!.querySelector('button')!.click();

  it('rewrites the prompt before it is sent, restores the streamed reply, and clears the vault', async () => {
    chat.input.textContent = `Please keep ${SSN} and ${EMAIL} safe.`;
    clickSend();

    expect(chat.sendClicks).toBe(0);
    const panel = await until(() => overlayRoot()?.querySelector('article.preview-panel'));
    expect(panel.querySelectorAll('.detection-item')).toHaveLength(2);
    (overlayRoot()!.querySelector('.preview-actions .btn.primary') as HTMLElement).click();

    await until(() => chat.sendClicks === 1);
    expect(chat.sent).not.toContain(SSN);
    expect(chat.sent).not.toContain(EMAIL);
    expect(chat.sent).toBe('Please keep [SSN_1] and [EMAIL_1] safe.');

    await until(() => !chat.streaming && chat.response.textContent === `Sure, ${SSN} is on file for ${EMAIL}.`);
    await until(() => !handle.controller.busy);
    expect(handle.controller.phase).toBe('idle');
  });

  it('passes a clean prompt through untouched and shows no preview', async () => {
    chat.input.textContent = 'Summarize hybrid inference for product managers.';
    clickSend();
    await until(() => chat.sendClicks === 1);
    expect(chat.sent).toBe('Summarize hybrid inference for product managers.');
    expect(overlayRoot()?.querySelector('article.preview-panel')).toBeNull();
  });

  it('keeps allowed spans in the outbound prompt', async () => {
    chat.input.textContent = `Contact ${EMAIL} with SSN ${SSN}`;
    clickSend();
    await until(() => overlayRoot()?.querySelector('article.preview-panel'));
    const toggles = overlayRoot()!.querySelectorAll<HTMLInputElement>('.detection-item .redact-toggle input');
    const emailIdx = Array.from(overlayRoot()!.querySelectorAll('.detection-item strong')).findIndex(
      (el) => el.textContent === 'Email',
    );
    toggles[emailIdx].checked = false;
    toggles[emailIdx].dispatchEvent(new Event('change'));
    (overlayRoot()!.querySelector('.preview-actions .btn.primary') as HTMLElement).click();
    await until(() => chat.sendClicks === 1);
    expect(chat.sent).toBe(`Contact ${EMAIL} with SSN [SSN_1]`);
  });

  it('cancel leaves the prompt in the box and does not send', async () => {
    chat.input.textContent = `SSN ${SSN}`;
    clickSend();
    await until(() => overlayRoot()?.querySelector('article.preview-panel'));
    (overlayRoot()!.querySelector('.preview-actions .btn.cancel') as HTMLElement).click();
    await wait(50);
    expect(chat.sendClicks).toBe(0);
    expect(chat.input.textContent).toBe(`SSN ${SSN}`);
    expect(overlayRoot()?.querySelector('article.preview-panel')).toBeNull();
    expect(handle.controller.busy).toBe(false);
  });

  it('intercepts Enter in the composer the same way', async () => {
    chat.input.textContent = `SSN ${SSN}`;
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true });
    chat.input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await until(() => overlayRoot()?.querySelector('article.preview-panel'));
  });

  it('does not intercept Shift+Enter', () => {
    chat.input.textContent = `SSN ${SSN}`;
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    chat.input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('worker down', () => {
  it('still protects the prompt with the local regex fallback and says so', async () => {
    vi.stubEnv('VITE_AIRLOCK_OPEN_SHADOW', '1');
    document.body.innerHTML = '<mock-gemini-chat></mock-gemini-chat>';
    const chat = document.querySelector('mock-gemini-chat') as MockGeminiChat;
    (document as unknown as { execCommand: unknown }).execCommand = (cmd: string, _ui: boolean, value?: string) => {
      if (cmd === 'insertText') chat.input.textContent = (chat.input.textContent ?? '') + (value ?? '');
      return true;
    };
    stubChrome({ workerDown: true });
    const handle = startAirlock(MOCK_SITE, { ui: createOverlay(), log: false });
    try {
      chat.input.textContent = `SSN ${SSN}`;
      chat.shadowRoot!.querySelector('button')!.click();
      await until(() => overlayRoot()?.querySelector('article.preview-panel'));
      expect(overlayRoot()!.textContent).toContain('pattern matching only');
      (overlayRoot()!.querySelector('.preview-actions .btn.primary') as HTMLElement).click();
      await until(() => chat.sendClicks === 1);
      expect(chat.sent).toBe('SSN [SSN_1]');
    } finally {
      handle.stop();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      delete (document as unknown as { execCommand?: unknown }).execCommand;
      document.body.innerHTML = '';
    }
  });
});
