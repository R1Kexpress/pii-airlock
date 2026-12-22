import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INFERENCE_HOST_TARGET, InferenceMessageType, type ModelDetectResponse } from './messages';
import type { InferenceRunReport } from './modes';

const run: InferenceRunReport = {
  requestedMode: 'prefer-on-device',
  source: 'on-device',
  attemptSources: ['on-device'],
  ok: true,
  onDeviceViolation: false,
  finishedAt: 1,
};

const sendMessage = vi.fn();
const createDocument = vi.fn(async () => undefined);
const hasDocument = vi.fn(async () => false);
const sessionSet = vi.fn(async () => undefined);
const getURL = vi.fn((path: string) => `chrome-extension://ext/${path}`);
let listener: (m: unknown, s: { id?: string; tab?: unknown }, r: (x: unknown) => void) => boolean | undefined;

beforeEach(() => {
  sendMessage.mockReset();
  createDocument.mockClear();
  hasDocument.mockReset().mockResolvedValue(false);
  sessionSet.mockClear();
  getURL.mockClear();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext',
      getURL,
      sendMessage,
      onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
    },
    offscreen: { hasDocument, createDocument, Reason: { DOM_PARSER: 'DOM_PARSER' } },
    storage: {
      local: { get: async () => ({ inferenceMode: 'only-in-cloud' }) },
      session: { set: sessionSet, get: async () => ({}) },
    },
  });
});

function mockHostPath() {
  sendMessage.mockImplementation(async (message: { type?: string }) => {
    if (message.type === InferenceMessageType.HOST_PING) {
      return { ok: true, type: InferenceMessageType.HOST_PONG };
    }
    if (message.type === InferenceMessageType.HOST_DETECT) {
      return { ok: true, spans: [], run } satisfies ModelDetectResponse;
    }
    return undefined;
  });
}

async function load() {
  vi.resetModules();
  return import('./bridge');
}

describe('inference bridge', () => {
  it('creates the offscreen document, forwards stored mode, and saves the run report only', async () => {
    mockHostPath();
    const { registerInferenceBridge } = await load();
    registerInferenceBridge();

    const respond = vi.fn();
    expect(
      listener({ type: InferenceMessageType.MODEL_DETECT, text: 'hello' }, { id: 'ext' }, respond),
    ).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());

    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'chrome-extension://ext/src/inference/offscreen.html',
        reasons: ['DOM_PARSER'],
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        target: INFERENCE_HOST_TARGET,
        type: InferenceMessageType.HOST_DETECT,
        text: 'hello',
        mode: 'only-in-cloud',
      }),
    );
    expect(sessionSet).toHaveBeenCalledWith({ lastInferenceRun: run });
    expect(sessionSet).toHaveBeenCalledWith({ airlock_inference_mode: 'on-device' });
    expect(JSON.stringify(sessionSet.mock.calls)).not.toContain('hello');
  });

  it('prefers an explicit mode override over the stored setting', async () => {
    mockHostPath();
    const { registerInferenceBridge } = await load();
    registerInferenceBridge();
    const respond = vi.fn();
    listener({ type: InferenceMessageType.MODEL_DETECT, text: 't', mode: 'only-on-device' }, { id: 'ext' }, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    const detectCall = sendMessage.mock.calls.find(
      (c) => (c[0] as { type?: string }).type === InferenceMessageType.HOST_DETECT,
    );
    expect(detectCall?.[0]).toMatchObject({ mode: 'only-on-device' });
  });

  it('skips creating the document when one exists', async () => {
    hasDocument.mockResolvedValue(true);
    mockHostPath();
    const { registerInferenceBridge } = await load();
    registerInferenceBridge();
    const respond = vi.fn();
    listener({ type: InferenceMessageType.MODEL_DETECT, text: 't' }, { id: 'ext' }, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(createDocument).not.toHaveBeenCalled();
  });

  it('reports host-listener-timeout when ping never succeeds', async () => {
    vi.useFakeTimers();
    sendMessage.mockResolvedValue(undefined);
    const { registerInferenceBridge } = await load();
    registerInferenceBridge();
    const respond = vi.fn();
    listener({ type: InferenceMessageType.MODEL_DETECT, text: 't' }, { id: 'ext' }, respond);
    await vi.advanceTimersByTimeAsync(20_000);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(respond).toHaveBeenCalledWith({ ok: false, errorCode: 'host-listener-timeout' });
    vi.useRealTimers();
  });

  it('ignores other extensions and unrelated messages', async () => {
    const { registerInferenceBridge } = await load();
    registerInferenceBridge();
    const respond = vi.fn();
    expect(listener({ type: InferenceMessageType.MODEL_DETECT, text: 't' }, { id: 'other' }, respond)).toBe(false);
    expect(listener({ type: 'PING' }, { id: 'ext' }, respond)).toBe(false);
    expect(listener({ type: InferenceMessageType.MODEL_DETECT, text: 5 }, { id: 'ext' }, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });
});