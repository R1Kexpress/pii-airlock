import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPiiRegex } from '../detection/regex';
import type { DetectionSpan } from '../detection/types';
import type { AirlockStatusEvent } from '../protocol/events';
import {
  PROTOCOL_VERSION,
  type ProtectPromptRequest,
  type ProtectPromptSuccess,
} from '../protocol/messages';
import { GEMINI_SITE } from '../sites/config';
import { createConversationSession } from './conversation-session';
import type { MessageEpoch } from './message-epoch';
import type { PlaceholderVault } from '../vault/vault';
import type { ResponseObserver, ResponseObserverCallbacks } from './response-observer';
import type { SendTriggerResult } from './send-trigger';
import {
  createTurnController,
  type PreviewDecision,
  type TurnControllerDeps,
  type TurnUi,
  type UncheckedChoice,
} from './turn-controller';

const SSN = '123-45-6789';
const EMAIL = 'ada@example.test';
const PROMPT = `Mail ${EMAIL} about ${SSN} please`;

function success(request: ProtectPromptRequest, overrides: Partial<ProtectPromptSuccess> = {}): ProtectPromptSuccess {
  return {
    ok: true,
    v: PROTOCOL_VERSION,
    requestId: request.requestId,
    outcome: 'detected',
    spans: detectPiiRegex(request.text),
    textLength: request.text.length,
    detection: { regex: true, model: 'used', degraded: false },
    elapsedMs: 3,
    ...overrides,
  };
}

interface Harness {
  deps: TurnControllerDeps;
  controller: ReturnType<typeof createTurnController>;
  events: AirlockStatusEvent[];
  input: { text: string | undefined; writes: string[]; resolved: boolean; writeOk: boolean; restoreOk: boolean };
  sends: number;
  sendResult: SendTriggerResult;
  /** What happens to the input when send fires. */
  onSend: () => void;
  vault?: PlaceholderVault;
  observer: ResponseObserver & { callbacks?: ResponseObserverCallbacks; started: boolean; disposed: boolean };
  ui: { preview: PreviewDecision; unchecked: UncheckedChoice; notices: string[]; asked: unknown[]; previews: number };
  requests: ProtectPromptRequest[];
}

function setup(overrides: Partial<TurnControllerDeps> = {}): Harness {
  const events: AirlockStatusEvent[] = [];
  const h = {
    events,
    sends: 0,
    sendResult: { ok: true, via: 'click' } as SendTriggerResult,
    onSend: () => undefined,
    requests: [] as ProtectPromptRequest[],
    input: { text: PROMPT as string | undefined, writes: [] as string[], resolved: true, writeOk: true, restoreOk: true },
    ui: {
      preview: { kind: 'protect', redactByIndex: {} } as PreviewDecision,
      unchecked: 'cancel' as UncheckedChoice,
      notices: [] as string[],
      asked: [] as unknown[],
      previews: 0,
    },
    observer: { started: false, disposed: false } as Harness['observer'],
  } as unknown as Harness;

  const observer: Harness['observer'] = {
    started: false,
    disposed: false,
    start() {
      observer.started = true;
    },
    hasResponse: () => false,
    isStreaming: () => false,
    stop: () => undefined,
    dispose() {
      observer.disposed = true;
    },
  };
  h.observer = observer;

  const ui: TurnUi = {
    preview: async () => {
      h.ui.previews += 1;
      return h.ui.preview;
    },
    askUnchecked: async (ctx) => {
      h.ui.asked.push(ctx);
      return h.ui.unchecked;
    },
    notice: (n) => h.ui.notices.push(n.text),
    dismissAll: () => undefined,
  };

  const deps: TurnControllerDeps = {
    site: GEMINI_SITE,
    input: {
      resolve: () => (h.input.resolved ? { element: document.body, strategyIndex: 0 } : undefined),
      read: () => h.input.text,
      write: async (text) => {
        if (h.input.writeOk) {
          h.input.writes.push(text);
          h.input.text = text;
          return { ok: true, strategy: 'exec-command' };
        }
        if (text === PROMPT && h.input.restoreOk) {
          h.input.text = text;
          return { ok: true, strategy: 'exec-command' };
        }
        h.input.text = `${PROMPT}${text}`;
        return { ok: false, reason: 'read-back-mismatch' };
      },
      focus: vi.fn(),
    },
    sendProtect: async (request) => {
      h.requests.push(request);
      return success(request);
    },
    detectLocal: detectPiiRegex,
    triggerSend: async () => {
      h.sends += 1;
      h.onSend();
      return h.sendResult;
    },
    createObserver: (vault, callbacks) => {
      h.vault = vault;
      observer.callbacks = callbacks;
      return observer;
    },
    emit: (event) => events.push(event),
    ui,
    sleep: () => Promise.resolve(),
    sendConfirmMs: 300,
    ...overrides,
  };
  h.deps = deps;
  h.controller = createTurnController(deps);
  return h;
}

const phases = (h: Harness): string[] =>
  h.events.filter((e) => e.kind === 'phase').map((e) => (e as { phase: string }).phase);

const kinds = (h: Harness): string[] => h.events.map((e) => e.kind);

async function settle(_h?: Harness): Promise<void> {
  for (let i = 0; i < 30; i += 1) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  vi.useRealTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('protected send', () => {
  it('detects, previews, rewrites with verified write, sends, restores, then keeps the conversation vault', async () => {
    const h = setup();
    expect(h.controller.onSendIntent()).toBe('swallow');
    await settle(h);

    expect(h.requests).toHaveLength(1);
    expect(h.requests[0].text).toBe(PROMPT);
    expect(h.input.writes).toHaveLength(1);
    const written = h.input.writes[0];
    expect(written).not.toContain(SSN);
    expect(written).not.toContain(EMAIL);
    expect(written).toMatch(/\[EMAIL_1\].*\[SSN_1\]/);
    expect(h.sends).toBe(1);
    expect(h.observer.started).toBe(true);
    expect(h.vault?.lookup('[SSN_1]')).toBe(SSN);
    expect(phases(h)).toEqual(['capturing', 'detecting', 'previewing', 'rewriting', 'awaiting-response']);

    h.observer.callbacks!.onFirstResponse!();
    expect(phases(h).at(-1)).toBe('streaming');

    h.observer.callbacks!.onEnd({ tokensRestored: 2, reason: 'idle' });
    expect(phases(h).slice(-4)).toEqual(['streaming', 'finalizing', 'done', 'idle']);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'restored', tokensRestored: 2 }));
    expect(h.events).not.toContainEqual(expect.objectContaining({ kind: 'vault-cleared' }));
    expect(h.vault?.lookup('[SSN_1]')).toBe(SSN);
    expect(h.controller.busy).toBe(false);
    expect(h.observer.disposed).toBe(false);

    h.controller.abort();
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'vault-cleared' }));
    expect(h.vault?.lookup('[SSN_1]')).toBeUndefined();
    expect(h.observer.disposed).toBe(true);
  });

  it('starts the response observer before triggering the send', async () => {
    const order: string[] = [];
    const h = setup();
    h.observer.start = () => order.push('observe');
    h.onSend = () => order.push('send');
    h.controller.onSendIntent();
    await settle(h);
    expect(order).toEqual(['observe', 'send']);
  });

  it('emits only counts and enums, never prompt text', async () => {
    const h = setup();
    h.controller.onSendIntent();
    await settle(h);
    h.observer.callbacks!.onEnd({ tokensRestored: 1, reason: 'idle' });
    const blob = JSON.stringify(h.events) + h.ui.notices.join('|');
    expect(blob).not.toContain(SSN);
    expect(blob).not.toContain(EMAIL);
    const protectedEvent = h.events.find((e) => e.kind === 'protected');
    expect(protectedEvent).toMatchObject({ replaced: 2, counts: { email: 1, ssn: 1 } });
  });

  it('honours per-span allow decisions from the preview', async () => {
    const h = setup();
    const spans = detectPiiRegex(PROMPT);
    const emailIdx = spans.findIndex((s) => s.type === 'email');
    h.ui.preview = { kind: 'protect', redactByIndex: { [emailIdx]: false } };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.input.writes[0]).toContain(EMAIL);
    expect(h.input.writes[0]).not.toContain(SSN);
  });

  it('sends the original unchanged when the user allows every span', async () => {
    const h = setup();
    const spans = detectPiiRegex(PROMPT);
    h.ui.preview = { kind: 'protect', redactByIndex: Object.fromEntries(spans.map((_, i) => [i, false])) };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.input.writes).toHaveLength(0);
    expect(h.sends).toBe(1);
    expect(h.observer.started).toBe(false);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'bypassed', reason: 'user-allowed-all' }));
  });

  it('does not record the ledger itself (the service worker does)', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const h = setup();
    h.controller.onSendIntent();
    await settle(h);
    expect(sendMessage).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('no protection needed', () => {
  it('sends untouched when nothing is detected, without a preview', async () => {
    const h = setup();
    h.input.text = 'Summarize the plan for me.';
    h.deps.sendProtect = async (r) => success(r, { spans: [] });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.previews).toBe(0);
    expect(h.sends).toBe(1);
    expect(h.input.writes).toHaveLength(0);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'bypassed', reason: 'nothing-detected' }));
    expect(phases(h)).toEqual(['capturing', 'detecting', 'done', 'idle']);
  });

  it('sends untouched when Airlock is disabled', async () => {
    const h = setup();
    h.deps.sendProtect = async (r) => success(r, { outcome: 'disabled', spans: [] });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(1);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'bypassed', reason: 'disabled' }));
  });

  it('lets an empty prompt through without a turn', () => {
    const h = setup();
    h.input.text = '';
    expect(h.controller.onSendIntent()).toBe('pass');
    expect(h.requests).toHaveLength(0);
    expect(h.controller.busy).toBe(false);
  });

  it('lets the send through with a visible error when the input cannot be found', () => {
    const h = setup();
    h.input.text = undefined;
    h.input.resolved = false;
    expect(h.controller.onSendIntent()).toBe('pass');
    expect(h.ui.notices.join(' ')).toContain('NOT checked');
  });
});

describe('degraded detection', () => {
  it('shows model degradation but still protects', async () => {
    const h = setup();
    h.deps.sendProtect = async (r) =>
      success(r, { detection: { regex: true, model: 'timeout', degraded: true } });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'degraded', reason: 'model-timeout' }));
    expect(h.input.writes).toHaveLength(1);
  });

  it('falls back to local regex when the worker is unreachable', async () => {
    const h = setup();
    h.deps.sendProtect = async () => {
      throw new Error('no worker');
    };
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'degraded', reason: 'worker-unreachable' }));
    expect(h.input.writes[0]).toMatch(/\[SSN_1\]/);
  });

  it('falls back to local regex on a non-total worker error code', async () => {
    const h = setup();
    h.deps.sendProtect = async (r) => ({
      ok: false,
      v: PROTOCOL_VERSION,
      requestId: r.requestId,
      errorCode: 'pipeline-timeout',
    });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.input.writes).toHaveLength(1);
  });

  it('falls back after the hard timeout when the worker never answers', async () => {
    vi.useFakeTimers();
    const h = setup({ hardTimeoutMs: 6000 });
    h.deps.sendProtect = () => new Promise(() => undefined);
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await vi.advanceTimersByTimeAsync(5900);
    expect(h.input.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'degraded', reason: 'worker-unreachable' }));
    expect(h.input.writes).toHaveLength(1);
  });
});

describe('total detection failure asks explicitly', () => {
  it.each([
    ['bad shape', async () => ({ nonsense: true })],
    [
      'detection-failed code',
      async (r: ProtectPromptRequest) => ({
        ok: false,
        v: PROTOCOL_VERSION,
        requestId: r.requestId,
        errorCode: 'detection-failed',
      }),
    ],
    ['wrong request id', async (r: ProtectPromptRequest) => success({ ...r, requestId: 'other' })],
    ['text length drift', async (r: ProtectPromptRequest) => success(r, { textLength: 3 })],
  ])('%s: asks, and cancel does not send', async (_name, reply) => {
    const h = setup();
    h.deps.sendProtect = reply as TurnControllerDeps['sendProtect'];
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.asked).toHaveLength(1);
    expect(h.sends).toBe(0);
    expect(h.input.writes).toHaveLength(0);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'error', unchecked: true }));
    expect(h.controller.busy).toBe(false);
  });

  it('sends exactly when the user picks "send unprotected"', async () => {
    const h = setup();
    h.deps.sendProtect = async () => ({ nonsense: true });
    h.ui.unchecked = 'send-unprotected';
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(1);
    expect(h.input.writes).toHaveLength(0);
  });

  it('asks when the local fallback itself throws', async () => {
    const h = setup();
    h.deps.sendProtect = async () => {
      throw new Error('x');
    };
    h.deps.detectLocal = () => {
      throw new Error('regex broke');
    };
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.asked).toHaveLength(1);
    expect(h.sends).toBe(0);
  });

  it('asks when the input cannot be read although it exists', async () => {
    const h = setup();
    h.input.text = undefined;
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.asked[0]).toMatchObject({ code: 'input-read-failed' });
    expect(h.requests).toHaveLength(0);
  });
});

describe('preview choices', () => {
  it('cancel focuses the input and does not send', async () => {
    const h = setup();
    h.ui.preview = { kind: 'cancel' };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(0);
    expect(h.deps.input.focus).toHaveBeenCalled();
    expect(h.vault).toBeUndefined();
    expect(h.controller.busy).toBe(false);
  });

  it('send-original sends without rewriting', async () => {
    const h = setup();
    h.ui.preview = { kind: 'send-original' };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(1);
    expect(h.input.writes).toHaveLength(0);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'bypassed', reason: 'user-sent-original' }));
  });
});

describe('input edits during the turn', () => {
  it('restarts once with the new text when the input changed during detection', async () => {
    const h = setup();
    let first = true;
    h.deps.sendProtect = async (r) => {
      h.requests.push(r);
      if (first) {
        first = false;
        h.input.text = `${PROMPT} extra`;
      }
      return success(r);
    };
    h.controller = createTurnController(h.deps);
    h.ui.preview = { kind: 'send-original' };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.requests).toHaveLength(2);
    expect(h.requests[1].text).toBe(`${PROMPT} extra`);
    expect(h.sends).toBe(1);
  });

  it('gives up with a notice when the input keeps changing', async () => {
    const h = setup();
    h.deps.sendProtect = async (r) => {
      h.requests.push(r);
      h.input.text = `${r.text}!`;
      return success(r);
    };
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.requests).toHaveLength(2);
    expect(h.sends).toBe(0);
    expect(h.input.writes).toHaveLength(0);
    expect(h.ui.notices.join(' ')).toContain('changed');
    expect(h.controller.busy).toBe(false);
  });
});

describe('write and send failures', () => {
  it('asks when the write cannot be verified, restoring a garbled input first', async () => {
    const h = setup();
    h.input.writeOk = false;
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(0);
    expect(h.ui.asked[0]).toMatchObject({ code: 'input-write-failed', canSendUnprotected: true });
    expect(h.input.text).toBe(PROMPT);
    expect(h.vault?.lookup('[SSN_1]')).toBeUndefined();
  });

  it('does not rewrite the input when a failed write left the original untouched', async () => {
    const h = setup();
    h.deps.input.write = vi.fn(async () => ({ ok: false as const, reason: 'no-strategy-applied' as const }));
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.deps.input.write).toHaveBeenCalledTimes(1);
    expect(h.ui.asked[0]).toMatchObject({ canSendUnprotected: true });
  });

  it('offers only Cancel when the original cannot be restored', async () => {
    const h = setup();
    h.input.writeOk = false;
    h.input.restoreOk = false;
    h.ui.unchecked = 'send-unprotected';
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.asked[0]).toMatchObject({ canSendUnprotected: false });
    expect(h.sends).toBe(0);
  });

  it('keeps the turn alive for a manual send when the programmatic send has no effect', async () => {
    const h = setup();
    h.controller.onSendIntent();
    await settle(h);
    expect(h.sends).toBe(1);
    expect(h.ui.notices.join(' ')).toContain('press send yourself');
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'error', code: 'send-failed', unchecked: false }));
    expect(h.controller.busy).toBe(true);
    expect(h.vault?.lookup('[SSN_1]')).toBe(SSN);

    expect(h.controller.onSendIntent()).toBe('pass');

    h.observer.callbacks!.onFirstResponse!();
    h.observer.callbacks!.onEnd({ tokensRestored: 1, reason: 'idle' });
    expect(h.controller.busy).toBe(false);
  });

  it('starts a fresh turn when the user edits the protected text instead of sending it', async () => {
    const h = setup();
    h.controller.onSendIntent();
    await settle(h);
    const oldVault = h.vault!;
    h.input.text = 'a different prompt';
    expect(h.controller.onSendIntent()).toBe('swallow');
    expect(oldVault.lookup('[SSN_1]')).toBeUndefined();
    await settle(h);
    expect(h.requests).toHaveLength(2);
  });

  it('treats a missing send button as a failed send, not a silent success', async () => {
    const h = setup();
    h.sendResult = { ok: false, reason: 'send-not-found' };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'error', code: 'send-not-found' }));
    expect(h.ui.notices.join(' ')).toContain('press send yourself');
  });

  it('considers the send effective once the input clears', async () => {
    const h = setup();
    h.onSend = () => {
      h.input.text = '';
    };
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.notices).toHaveLength(0);
  });
});

describe('concurrency and teardown', () => {
  it('swallows a second send while a turn is in flight and says so', async () => {
    const h = setup();
    let release: () => void = () => undefined;
    h.deps.sendProtect = (r) =>
      new Promise((resolve) => {
        release = () => resolve(success(r));
      });
    h.controller = createTurnController(h.deps);
    expect(h.controller.onSendIntent()).toBe('swallow');
    expect(h.controller.onSendIntent()).toBe('swallow');
    expect(h.ui.notices.join(' ')).toContain('still protecting');
    release();
    await settle(h);
    expect(h.requests.length + h.input.writes.length).toBeGreaterThan(0);
  });

  it('abort clears the vault, disconnects the observer and ignores late results', async () => {
    const h = setup();
    h.controller.onSendIntent();
    await settle(h);
    h.controller.abort();
    expect(h.vault?.lookup('[SSN_1]')).toBeUndefined();
    expect(h.observer.disposed).toBe(true);
    expect(h.controller.busy).toBe(false);
    expect(h.controller.phase).toBe('idle');
  });

  it('abort during detection prevents any later write or send', async () => {
    const h = setup();
    let release: () => void = () => undefined;
    h.deps.sendProtect = (r) =>
      new Promise((resolve) => {
        release = () => resolve(success(r));
      });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    h.controller.abort();
    release();
    await settle(h);
    expect(h.sends).toBe(0);
    expect(h.input.writes).toHaveLength(0);
    expect(h.ui.previews).toBe(0);
  });

  it('only sanitised spans are used', async () => {
    const h = setup();
    const bogus: DetectionSpan = { type: 'ssn', start: 5, end: 9999, confidence: 1, source: 'regex' };
    h.deps.sendProtect = async (r) => success(r, { spans: [bogus] });
    h.controller = createTurnController(h.deps);
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.previews).toBe(0);
    expect(h.sends).toBe(1);
    expect(kinds(h)).toContain('bypassed');
  });
});

describe('conversation vault across turns', () => {
  const OTHER = 'bob@example.test';

  function multi() {
    const session = createConversationSession({ site: GEMINI_SITE });
    const observers: (ResponseObserver & { callbacks: ResponseObserverCallbacks; disposed: boolean; epoch?: MessageEpoch })[] = [];
    const vaults: PlaceholderVault[] = [];
    const h = setup({
      session,
      createObserver: (vault, callbacks, epoch) => {
        const o = {
          callbacks,
          epoch,
          disposed: false,
          start: () => undefined,
          hasResponse: () => false,
          isStreaming: () => false,
          stop: () => undefined,
          dispose() {
            o.disposed = true;
          },
        };
        vaults.push(vault);
        observers.push(o);
        return o;
      },
    });
    const finishTurn = async (): Promise<void> => {
      observers.at(-1)!.callbacks.onFirstResponse?.();
      observers.at(-1)!.callbacks.onEnd({ tokensRestored: 1, reason: 'idle' });
      await settle(h);
    };
    return { h, session, observers, vaults, finishTurn };
  }

  it('keeps the vault after the turn ends and hands the live observer over to the next turn', async () => {
    const { h, session, observers, vaults, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();
    expect(session.vault.lookup('[SSN_1]')).toBe(SSN);
    expect(observers[0].disposed).toBe(false);
    expect(observers[0].epoch).toBeDefined();

    h.input.text = `Also cc ${OTHER} and ${EMAIL}`;
    h.controller.onSendIntent();
    await settle(h);

    expect(observers[0].disposed).toBe(true);
    expect(observers).toHaveLength(2);
    expect(vaults[1]).toBe(vaults[0]);
    expect(observers[1].epoch).toBe(observers[0].epoch);
    expect(h.input.writes.at(-1)).toBe('Also cc [EMAIL_2] and [EMAIL_1]');
    expect(session.vault.lookup('[EMAIL_1]')).toBe(EMAIL);
    expect(session.vault.lookup('[EMAIL_2]')).toBe(OTHER);
    expect(session.vault.lookup('[SSN_1]')).toBe(SSN);
  });

  it('does not clear the vault or emit vault-cleared when a turn ends', async () => {
    const { h, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();
    expect(h.events.some((e) => e.kind === 'vault-cleared')).toBe(false);
  });

  it('a failed write in a later turn forgets only that turn and keeps earlier mappings', async () => {
    const { h, session, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();

    h.input.text = `Contact ${OTHER}`;
    h.input.writeOk = false;
    h.input.restoreOk = true;
    h.controller.onSendIntent();
    await settle(h);
    expect(h.ui.asked).toHaveLength(1);
    expect(session.vault.lookup('[EMAIL_2]')).toBeUndefined();
    expect(session.vault.lookup('[EMAIL_1]')).toBe(EMAIL);
  });

  it('conversation navigation clears the vault and stops restoring', async () => {
    const { h, session, observers, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();

    session.clear('navigation');
    expect(observers[0].disposed).toBe(true);
    expect(session.vault.size).toBe(0);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'vault-cleared' }));
    expect(h.controller.busy).toBe(false);
  });

  it('navigation mid-turn aborts the turn and clears its vault', async () => {
    const { h, session, observers } = multi();
    h.controller.onSendIntent();
    await settle(h);
    expect(h.controller.busy).toBe(true);

    session.clear('navigation');
    expect(observers[0].disposed).toBe(true);
    expect(session.vault.size).toBe(0);
    expect(h.controller.busy).toBe(false);
    expect(h.controller.phase).toBe('idle');
  });

  it('turning Airlock off clears the vault without cancelling a turn that is sending the original', async () => {
    const { h, session, observers, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();

    h.deps.sendProtect = async (request) => success(request, { outcome: 'disabled', spans: [] });
    h.controller = createTurnController(h.deps);
    h.input.text = `Mail ${OTHER}`;
    h.controller.onSendIntent();
    await settle(h);
    expect(session.vault.size).toBe(0);
    expect(observers[0].disposed).toBe(true);
    expect(h.sends).toBe(2);
    expect(h.events).toContainEqual(expect.objectContaining({ kind: 'bypassed', reason: 'disabled' }));
  });

  it('expiry clears the vault but does not cancel a prompt that is still being previewed', async () => {
    const { h, session, observers, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();

    let resolvePreview: (d: PreviewDecision) => void = () => undefined;
    h.deps.ui.preview = () => new Promise((r) => (resolvePreview = r));
    h.input.text = `Mail ${OTHER}`;
    h.controller.onSendIntent();
    await settle(h);
    expect(h.controller.phase).toBe('previewing');

    session.clear('expired');
    expect(observers[0].disposed).toBe(true);
    expect(h.controller.phase).toBe('previewing');
    resolvePreview({ kind: 'protect', redactByIndex: {} });
    await settle(h);
    expect(h.input.writes.at(-1)).toBe('Mail [EMAIL_2]');
  });

  it('abort() (page unload) clears the conversation vault', async () => {
    const { h, session, observers, finishTurn } = multi();
    h.controller.onSendIntent();
    await settle(h);
    await finishTurn();
    h.controller.abort('unload');
    expect(session.vault.size).toBe(0);
    expect(observers[0].disposed).toBe(true);
  });
});
