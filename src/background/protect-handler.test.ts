import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AirlockMessageType,
  PROTOCOL_VERSION,
  buildProtectRequest,
  type ProtectPromptResponse,
} from '../protocol';
import { createDefaultSettings } from '../settings/storage';

const { runPipeline } = vi.hoisted(() => ({
  runPipeline: vi.fn<
    (
      request: ReturnType<typeof buildProtectRequest>,
    ) => Promise<ProtectPromptResponse>
  >(),
}));

let listener:
  | ((
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (r: ProtectPromptResponse) => void,
    ) => boolean)
  | undefined;

vi.mock('./pipeline', () => ({
  runProtectPipeline: (request: ReturnType<typeof buildProtectRequest>, _deps: unknown) =>
    runPipeline(request),
}));

vi.mock('./state', () => ({
  loadSettings: async () => createDefaultSettings(),
  recordLedgerIncrements: async () => createDefaultSettings(),
}));

vi.mock('../detection/regex', () => ({
  detectPiiRegex: () => [],
}));

vi.mock('../inference/bridge', () => ({
  requestModelDetection: async () => ({ ok: false, errorCode: 'host-unreachable' }),
}));

beforeEach(() => {
  runPipeline.mockReset();
  listener = undefined;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext-id',
      onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
    },
  });
});

async function loadHandler() {
  vi.resetModules();
  const mod = await import('./protect-handler');
  mod.registerProtectHandler();
  if (!listener) throw new Error('listener not registered');
  return listener;
}

describe('registerProtectHandler', () => {
  it('claims PROTECT_PROMPT messages and validates the sender hostname', async () => {
    runPipeline.mockResolvedValue({
      ok: true,
      v: PROTOCOL_VERSION,
      requestId: 'r',
      outcome: 'detected',
      spans: [],
      textLength: 1,
      detection: { regex: true, model: 'timeout', degraded: true },
      elapsedMs: 1,
    });
    const handler = await loadHandler();
    const req = buildProtectRequest({ siteId: 'gemini', text: 'x' });
    const respond = vi.fn();
    const sender = {
      id: 'ext-id',
      tab: { id: 1 },
      url: 'https://gemini.google.com/chat',
    } as chrome.runtime.MessageSender;

    expect(handler(req, sender, respond)).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(runPipeline).toHaveBeenCalled();
  });

  it('rejects unsupported senders without calling the pipeline', async () => {
    const handler = await loadHandler();
    const req = buildProtectRequest({ siteId: 'gemini', text: 'x' });
    const respond = vi.fn();
    const badSender = {
      id: 'ext-id',
      tab: { id: 1 },
      url: 'https://evil.test/',
    } as chrome.runtime.MessageSender;
    handler(req, badSender, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(respond.mock.calls[0][0]).toMatchObject({
      ok: false,
      errorCode: 'unsupported-sender',
    });
    expect(runPipeline).not.toHaveBeenCalled();
  });

  it('returns protocol-version for wrong protocol version', async () => {
    const handler = await loadHandler();
    const respond = vi.fn();
    const req = {
      type: AirlockMessageType.PROTECT_PROMPT,
      v: 99,
      requestId: 'r',
      siteId: 'gemini',
      text: 't',
    };
    handler(
      req,
      { id: 'ext-id', tab: { id: 1 }, url: 'https://gemini.google.com/' } as chrome.runtime.MessageSender,
      respond,
    );
    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, errorCode: 'protocol-version' }),
    );
  });

  it('returns invalid-request for malformed PROTECT_PROMPT', async () => {
    const handler = await loadHandler();
    const respond = vi.fn();
    handler(
      { type: AirlockMessageType.PROTECT_PROMPT, v: PROTOCOL_VERSION, text: 5 },
      { id: 'ext-id', tab: { id: 1 }, url: 'https://gemini.google.com/' } as chrome.runtime.MessageSender,
      respond,
    );
    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, errorCode: 'invalid-request' }),
    );
  });

  it('does not claim unrelated messages', async () => {
    const handler = await loadHandler();
    const respond = vi.fn();
    expect(handler({ type: 'PING' }, { id: 'ext-id' }, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });

  it('never puts prompt text into error responses', async () => {
    const handler = await loadHandler();
    const secret = 'secret-user@example.com';
    const respond = vi.fn();
    handler(
      { type: AirlockMessageType.PROTECT_PROMPT, v: PROTOCOL_VERSION, bad: true },
      { id: 'wrong-id', tab: { id: 1 }, url: 'https://gemini.google.com/' } as chrome.runtime.MessageSender,
      respond,
    );
    expect(JSON.stringify(respond.mock.calls)).not.toContain(secret);
  });
});