import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPiiRegex } from '../detection/regex';
import { createOverlay, type Overlay } from './overlay';
import { describeStatusEvent, describeUncheckedCode } from './status-notices';

const SSN = '123-45-6789';
const TEXT = `my ssn ${SSN}`;

let overlay: Overlay;
const root = (): ShadowRoot => document.querySelector('[data-airlock-overlay]')!.shadowRoot!;
const click = (selector: string): void => (root().querySelector(selector) as HTMLElement).click();

beforeEach(() => {
  vi.stubEnv('VITE_AIRLOCK_OPEN_SHADOW', '1');
  overlay = createOverlay();
});
afterEach(() => {
  overlay.destroy();
  vi.unstubAllEnvs();
  document.body.innerHTML = '';
});

describe('overlay shadow root', () => {
  it('is closed by default so page scripts cannot query the preview', () => {
    vi.unstubAllEnvs();
    const closed = createOverlay();
    closed.notice({ level: 'info', text: 'hello' });
    const host = document.querySelector('[data-airlock-overlay]')!;
    expect(host.shadowRoot).toBeNull();
    closed.destroy();
  });
});

describe('preview dialog', () => {
  const spans = detectPiiRegex(TEXT);

  it('resolves protect with the per-span decisions', async () => {
    const result = overlay.preview({ text: TEXT, spans });
    const toggle = root().querySelector('.redact-toggle input') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    click('.preview-actions .btn.primary');
    await expect(result).resolves.toEqual({ kind: 'protect', redactByIndex: { 0: true } });
    expect(root().querySelector('article.preview-panel')).toBeNull();
  });

  it('records an allow toggle', async () => {
    const result = overlay.preview({ text: TEXT, spans });
    const toggle = root().querySelector('.redact-toggle input') as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    click('.preview-actions .btn.primary');
    await expect(result).resolves.toEqual({ kind: 'protect', redactByIndex: { 0: false } });
  });

  it('resolves send-original and cancel, and Escape cancels', async () => {
    let result = overlay.preview({ text: TEXT, spans });
    click('.preview-actions .btn.ghost');
    await expect(result).resolves.toEqual({ kind: 'send-original' });

    result = overlay.preview({ text: TEXT, spans });
    click('.preview-actions .btn.cancel');
    await expect(result).resolves.toEqual({ kind: 'cancel' });

    result = overlay.preview({ text: TEXT, spans });
    root()
      .querySelector('.airlock-dialog')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(result).resolves.toEqual({ kind: 'cancel' });
  });

  it('dismissAll cancels a pending preview', async () => {
    const result = overlay.preview({ text: TEXT, spans });
    overlay.dismissAll();
    await expect(result).resolves.toEqual({ kind: 'cancel' });
  });

  it('shows the raw prompt only inside the overlay root', () => {
    void overlay.preview({ text: TEXT, spans });
    expect(document.body.textContent).not.toContain(SSN);
    expect(root().textContent).toContain(SSN);
  });
});

describe('unchecked dialog', () => {
  it('offers Cancel and Send unprotected', async () => {
    const result = overlay.askUnchecked({ code: 'detection-failed', canSendUnprotected: true });
    expect(root().textContent).toContain('could not check');
    click('[data-action="send-unprotected"]');
    await expect(result).resolves.toBe('send-unprotected');
  });

  it('offers only Cancel when the original prompt is gone', async () => {
    const result = overlay.askUnchecked({ code: 'input-write-failed', canSendUnprotected: false });
    expect(root().querySelector('[data-action="send-unprotected"]')).toBeNull();
    click('.btn.primary');
    await expect(result).resolves.toBe('cancel');
  });
});

describe('notices', () => {
  it('renders a dismissible toast', () => {
    overlay.notice({ level: 'warn', text: 'careful' });
    const toast = root().querySelector('.airlock-toast') as HTMLElement;
    expect(toast.dataset.level).toBe('warn');
    (toast.querySelector('button') as HTMLElement).click();
    expect(root().querySelector('.airlock-toast')).toBeNull();
  });

  it('maps status events to static text', () => {
    expect(describeStatusEvent({ kind: 'degraded', turnId: 't', reason: 'model-timeout' })?.text).toContain(
      'timed out',
    );
    expect(describeStatusEvent({ kind: 'bypassed', turnId: 't', reason: 'nothing-detected' })?.text).toBe(
      'No sensitive data found.',
    );
    expect(describeStatusEvent({ kind: 'bypassed', turnId: 't', reason: 'disabled' })).toBeUndefined();
    expect(
      describeStatusEvent({ kind: 'protected', turnId: 't', replaced: 1, counts: { ssn: 1 } })?.text,
    ).toBe('Protected 1 value before sending.');
    expect(describeStatusEvent({ kind: 'restored', turnId: 't', tokensRestored: 0 })).toBeUndefined();
    expect(describeStatusEvent({ kind: 'error', turnId: 't', code: 'send-failed', unchecked: false })).toBeUndefined();
    expect(describeUncheckedCode('internal')).toContain('unexpected');
  });
});
