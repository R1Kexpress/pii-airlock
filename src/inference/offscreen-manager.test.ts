import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InferenceMessageType } from './messages';

const createDocument = vi.fn();
const hasDocument = vi.fn();
const sendMessage = vi.fn();
const getURL = vi.fn((path: string) => `chrome-extension://ext/${path}`);

beforeEach(() => {
  createDocument.mockReset().mockResolvedValue(undefined);
  hasDocument.mockReset().mockResolvedValue(false);
  sendMessage.mockReset();
  getURL.mockClear();
  vi.stubGlobal('chrome', {
    runtime: { getURL, sendMessage, id: 'ext' },
    offscreen: {
      hasDocument,
      createDocument,
      Reason: { DOM_PARSER: 'DOM_PARSER' },
    },
  });
});

describe('offscreen manager', () => {
  it('creates the document with a runtime URL', async () => {
    vi.resetModules();
    const { ensureOffscreenDocument, resolveOffscreenDocumentUrl } = await import(
      './offscreen-manager'
    );
    expect(resolveOffscreenDocumentUrl()).toContain('src/inference/offscreen.html');
    await ensureOffscreenDocument();
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'chrome-extension://ext/src/inference/offscreen.html',
        reasons: ['DOM_PARSER'],
      }),
    );
  });

  it('waits for HOST_PONG before resolving', async () => {
    vi.useFakeTimers();
    sendMessage
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ok: true, type: InferenceMessageType.HOST_PONG });
    vi.resetModules();
    const { waitForHostReady } = await import('./offscreen-manager');
    const ready = waitForHostReady(5_000);
    await vi.advanceTimersByTimeAsync(150);
    await expect(ready).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it('times out when the host never pongs', async () => {
    vi.useFakeTimers();
    sendMessage.mockResolvedValue(undefined);
    vi.resetModules();
    const { waitForHostReady } = await import('./offscreen-manager');
    const ready = waitForHostReady(300);
    const expectReject = expect(ready).rejects.toMatchObject({ code: 'host-listener-timeout' });
    await vi.advanceTimersByTimeAsync(400);
    await expectReject;
    vi.useRealTimers();
  });
});