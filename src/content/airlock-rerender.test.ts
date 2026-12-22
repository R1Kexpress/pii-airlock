/**
 * Pipeline test for the re-render problem seen on signed-in Gemini: the answer is restored while
 * it streams, the stream ends, and later the site replaces the finished message with fresh nodes
 * built from its own state (placeholders again, placeholders in inline code). The DOM here is
 * Gemini-shaped (light DOM, user and model message elements, a composer, a send button).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPiiRegex } from '../detection/regex';
import { PROTOCOL_VERSION, type ProtectPromptRequest } from '../protocol/messages';
import { SETTINGS_STORAGE_KEY } from '../settings/storage';
import { GEMINI_SITE, type SiteConfig } from '../sites/config';
import { startAirlock, type AirlockHandle } from './airlock';
import { createOverlay } from './overlay';

const EMAIL = 'ada.lovelace@example.co.uk';
const OTHER = 'grace.hopper@example.co.uk';
const SSN = '123-45-6789';

const SITE: SiteConfig = {
  ...GEMINI_SITE,
  input: { ...GEMINI_SITE.input, selectors: ['[data-testid="composer"]'] },
  send: { ...GEMINI_SITE.send, buttonSelectors: ['[data-testid="send"]'] },
  response: {
    messageSelectors: ['model-response'],
    userMessageSelectors: ['user-query'],
    streamingIndicatorSelectors: ['[data-testid="stop"]'],
  },
};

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

const overlayRoot = (): ShadowRoot | null => document.querySelector('[data-airlock-overlay]')?.shadowRoot ?? null;

let storageListeners: ((changes: Record<string, { newValue?: unknown }>) => void)[] = [];

function stubChrome(): void {
  const sendMessage = vi.fn(async (message: unknown) => {
    const m = message as ProtectPromptRequest;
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
  storageListeners = [];
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      onChanged: {
        addListener: (l: (typeof storageListeners)[number]) => storageListeners.push(l),
        removeListener: (l: (typeof storageListeners)[number]) => {
          storageListeners = storageListeners.filter((x) => x !== l);
        },
      },
    },
  });
}

class FakeGemini {
  readonly thread = document.createElement('div');
  readonly composer = document.createElement('div');
  readonly send = document.createElement('button');
  sent: string[] = [];
  /** Final text per model-response, as the site's own state holds it (placeholders). */
  readonly state: string[] = [];

  constructor() {
    this.composer.setAttribute('contenteditable', 'true');
    this.composer.setAttribute('role', 'textbox');
    this.composer.dataset.testid = 'composer';
    this.send.dataset.testid = 'send';
    this.send.type = 'button';
    this.send.textContent = 'Send';
    document.body.append(this.thread, this.composer, this.send);
    this.send.addEventListener('click', () => void this.handleSend());
  }

  private async handleSend(): Promise<void> {
    const text = (this.composer.textContent ?? '').trim();
    this.sent.push(text);
    this.composer.textContent = '';
    const user = document.createElement('user-query');
    user.textContent = text;
    this.thread.append(user);

    const tokens = text.match(/\[[A-Z_]+_\d+\]/g) ?? [];
    const finalText = `Noted: ${tokens.join(' and ')}.`;
    this.state.push(finalText);
    const response = document.createElement('model-response');
    const p = document.createElement('p');
    response.append(p);
    this.thread.append(response);
    const stop = document.createElement('button');
    stop.dataset.testid = 'stop';
    stop.textContent = 'Stop';
    document.body.append(stop);
    for (const end of [8, 14, finalText.length]) {
      await wait(8);
      p.textContent = finalText.slice(0, end);
    }
    stop.remove();
  }

  /** What Gemini does when a response completes: rebuild it from state; tokens in inline code. */
  rerender(index: number): HTMLElement {
    const old = this.thread.querySelectorAll('model-response')[index];
    const fresh = document.createElement('model-response');
    fresh.innerHTML = `<p>${this.state[index].replace(/\[[A-Z_]+_\d+\]/g, (t) => `<code class="inline-code">${t}</code>`)}</p>`;
    old.replaceWith(fresh);
    return fresh;
  }

  response(index: number): HTMLElement {
    return this.thread.querySelectorAll('model-response')[index] as HTMLElement;
  }
}

describe('restoration after the stream ends', () => {
  let gemini: FakeGemini;
  let handle: AirlockHandle;

  beforeEach(() => {
    vi.stubEnv('VITE_AIRLOCK_OPEN_SHADOW', '1');
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/app');
    (document as unknown as { execCommand: unknown }).execCommand = (cmd: string, _ui: boolean, value?: string) => {
      if (cmd === 'insertText') gemini.composer.textContent = (gemini.composer.textContent ?? '') + (value ?? '');
      return true;
    };
    stubChrome();
    gemini = new FakeGemini();
    handle = startAirlock(SITE, {
      ui: createOverlay(),
      log: false,
      timings: { idleMs: 60, throttleMs: 0, pollMs: 20, watchPollMs: 20 },
    });
  });

  afterEach(() => {
    handle.stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    delete (document as unknown as { execCommand?: unknown }).execCommand;
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
  });

  async function sendPrompt(text: string, sentCount: number): Promise<void> {
    gemini.composer.textContent = text;
    gemini.send.click();
    (await until(() => overlayRoot()?.querySelector('.preview-actions .btn.primary')) as HTMLElement).click();
    await until(() => gemini.sent.length === sentCount);
    await until(() => !handle.controller.busy);
  }

  it('restores the reply while streaming, and again after the finished message is re-rendered', async () => {
    await sendPrompt(`Mail ${EMAIL} about ${SSN}`, 1);
    expect(gemini.sent[0]).toBe('Mail [EMAIL_1] about [SSN_1]');
    expect(gemini.response(0).textContent).toBe(`Noted: ${EMAIL} and ${SSN}.`);

    await wait(150);
    const fresh = gemini.rerender(0);
    expect(fresh.querySelector('code')!.textContent).toBe('[EMAIL_1]');
    await until(() => fresh.textContent === `Noted: ${EMAIL} and ${SSN}.`);
    expect(fresh.querySelectorAll('code')[0].textContent).toBe(EMAIL);
    expect(fresh.querySelectorAll('code')[1].textContent).toBe(SSN);

    await wait(100);
    const again = gemini.rerender(0);
    await until(() => again.textContent === `Noted: ${EMAIL} and ${SSN}.`);
  });

  it('keeps the user message as sent', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    await wait(100);
    gemini.rerender(0);
    await wait(60);
    expect(document.querySelector('user-query')!.textContent).toBe('Mail [EMAIL_1]');
  });

  it('continues numbering in the next prompt, reuses tokens, and restores both answers', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    await wait(100);
    await sendPrompt(`Cc ${OTHER} and ${EMAIL}`, 2);
    expect(gemini.sent[1]).toBe('Cc [EMAIL_2] and [EMAIL_1]');
    expect(gemini.response(1).textContent).toBe(`Noted: ${OTHER} and ${EMAIL}.`);

    await wait(100);
    const first = gemini.rerender(0);
    const second = gemini.rerender(1);
    await until(() => first.textContent === `Noted: ${EMAIL}.` && second.textContent === `Noted: ${OTHER} and ${EMAIL}.`);
  });

  it('goes back to placeholders after the user opens another conversation', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    window.history.pushState({}, '', '/app/abc123');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await wait(100);
    window.history.pushState({}, '', '/app/other-chat');
    window.dispatchEvent(new PopStateEvent('popstate'));
    const fresh = gemini.rerender(0);
    await wait(80);
    expect(fresh.textContent).toBe('Noted: [EMAIL_1].');
  });

  it('keeps the vault when a new chat gets its id after the first send', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    window.history.pushState({}, '', '/app/abc123');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await wait(100);
    const fresh = gemini.rerender(0);
    await until(() => fresh.textContent === `Noted: ${EMAIL}.`);
  });

  it('forgets the vault on pagehide', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    await wait(100);
    window.dispatchEvent(new Event('pagehide'));
    const fresh = gemini.rerender(0);
    await wait(80);
    expect(fresh.textContent).toBe('Noted: [EMAIL_1].');
  });

  it('forgets the vault when Airlock is switched off (toggle or remote kill switch)', async () => {
    await sendPrompt(`Mail ${EMAIL}`, 1);
    await wait(100);
    storageListeners.forEach((l) => l({ [SETTINGS_STORAGE_KEY]: { newValue: { enabled: false } } }));
    const fresh = gemini.rerender(0);
    await wait(80);
    expect(fresh.textContent).toBe('Noted: [EMAIL_1].');
  });

  it('forgets the vault after the idle lifetime and restarts without reusing numbers', async () => {
    handle.stop();
    document.body.innerHTML = '';
    gemini = new FakeGemini();
    handle = startAirlock(SITE, {
      ui: createOverlay(),
      log: false,
      timings: { idleMs: 60, throttleMs: 0, pollMs: 20, watchPollMs: 20 },
      limits: { idleMs: 200 },
    });
    await sendPrompt(`Mail ${EMAIL}`, 1);
    await wait(350);
    const fresh = gemini.rerender(0);
    await wait(60);
    expect(fresh.textContent).toBe('Noted: [EMAIL_1].');

    await sendPrompt(`Cc ${OTHER}`, 2);
    expect(gemini.sent[1]).toBe('Cc [EMAIL_2]');
  });
});
