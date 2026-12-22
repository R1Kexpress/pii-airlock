import { describe, expect, it } from 'vitest';
import type { DetectionSpan } from '../detection/types';
import { PlaceholderVault } from '../vault/vault';
import { createRehydrationBuffer } from '../rehydrate';
import {
  AirlockMessageType,
  PROTECT_ERROR_CODES,
  PROTOCOL_VERSION,
  TIMEOUTS,
  TURN_PHASES,
  applyProtection,
  buildProtectRequest,
  canTransition,
  clampModelTimeoutMs,
  contentHardTimeoutMs,
  createStatusBus,
  holdsVault,
  isProtectPromptRequest,
  isProtectPromptResponse,
  isRetryable,
  keepFromDecisions,
  leavesPromptUnchecked,
  looksLikeProtectPrompt,
  restoreSnapshot,
  sanitizeSpans,
  type AirlockStatusEvent,
  type ProtectPromptSuccess,
} from './index';

const span = (
  start: number,
  end: number,
  type: DetectionSpan['type'] = 'email',
  source: DetectionSpan['source'] = 'regex',
): DetectionSpan => ({ type, start, end, confidence: 0.9, source });

describe('request guards', () => {
  it('accepts a built request', () => {
    const req = buildProtectRequest({ siteId: 'gemini', text: 'hi', modelTimeoutMs: 1000 });
    expect(req.type).toBe(AirlockMessageType.PROTECT_PROMPT);
    expect(req.v).toBe(PROTOCOL_VERSION);
    expect(isProtectPromptRequest(req)).toBe(true);
  });

  it('generates distinct request ids', () => {
    const a = buildProtectRequest({ siteId: 'gemini', text: '' });
    const b = buildProtectRequest({ siteId: 'gemini', text: '' });
    expect(a.requestId).not.toBe(b.requestId);
  });

  it('rejects malformed requests', () => {
    const ok = buildProtectRequest({ siteId: 'gemini', text: 'x' });
    expect(isProtectPromptRequest({ ...ok, text: 5 })).toBe(false);
    expect(isProtectPromptRequest({ ...ok, v: 2 })).toBe(false);
    expect(isProtectPromptRequest({ ...ok, siteId: 'unknown-site' })).toBe(false);
    expect(isProtectPromptRequest({ ...ok, requestId: '' })).toBe(false);
    expect(isProtectPromptRequest({ ...ok, requestId: 'x'.repeat(129) })).toBe(false);
    expect(isProtectPromptRequest({ ...ok, modelTimeoutMs: 'fast' })).toBe(false);
    expect(isProtectPromptRequest(null)).toBe(false);
    expect(isProtectPromptRequest('AIRLOCK_PROTECT_PROMPT')).toBe(false);
  });

  it('looksLikeProtectPrompt claims wrong-version messages so the worker can answer them', () => {
    const ok = buildProtectRequest({ siteId: 'gemini', text: 'x' });
    expect(looksLikeProtectPrompt({ ...ok, v: 99 })).toBe(true);
    expect(looksLikeProtectPrompt({ type: 'PING' })).toBe(false);
  });
});

describe('response guards', () => {
  const success: ProtectPromptSuccess = {
    ok: true,
    v: PROTOCOL_VERSION,
    requestId: 'r1',
    outcome: 'detected',
    spans: [span(0, 5)],
    textLength: 10,
    detection: { regex: true, model: 'timeout', degraded: true },
    elapsedMs: 12,
  };

  it('accepts success and failure shapes', () => {
    expect(isProtectPromptResponse(success)).toBe(true);
    expect(
      isProtectPromptResponse({ ok: false, v: 1, requestId: 'r1', errorCode: 'internal' }),
    ).toBe(true);
  });

  it('rejects unknown error codes, bad spans, bad model status and wrong versions', () => {
    expect(
      isProtectPromptResponse({ ok: false, v: 1, requestId: 'r', errorCode: 'sw-unreachable' }),
    ).toBe(false);
    expect(isProtectPromptResponse({ ...success, spans: [{ type: 'email' }] })).toBe(false);
    expect(isProtectPromptResponse({ ...success, spans: [{ ...span(0, 1), type: 'nope' }] })).toBe(
      false,
    );
    expect(
      isProtectPromptResponse({ ...success, detection: { regex: true, model: 'x', degraded: true } }),
    ).toBe(false);
    expect(isProtectPromptResponse({ ...success, v: 2 })).toBe(false);
    expect(isProtectPromptResponse(undefined)).toBe(false);
  });

  it('every protect error code is accepted in a failure response', () => {
    for (const errorCode of PROTECT_ERROR_CODES) {
      expect(isProtectPromptResponse({ ok: false, v: 1, requestId: 'r', errorCode })).toBe(true);
    }
  });
});

describe('timeouts', () => {
  it('clamps and defaults the model budget', () => {
    expect(clampModelTimeoutMs(undefined)).toBe(TIMEOUTS.modelDefaultMs);
    expect(clampModelTimeoutMs(Number.NaN)).toBe(TIMEOUTS.modelDefaultMs);
    expect(clampModelTimeoutMs(1)).toBe(TIMEOUTS.modelMinMs);
    expect(clampModelTimeoutMs(10 ** 9)).toBe(TIMEOUTS.modelMaxMs);
    expect(clampModelTimeoutMs(2000.4)).toBe(2000);
  });

  it('content hard timeout always exceeds the clamped model budget', () => {
    for (const ms of [undefined, 1, 4000, 10 ** 9] as const) {
      expect(contentHardTimeoutMs(ms as number)).toBeGreaterThan(clampModelTimeoutMs(ms));
    }
  });
});

describe('sanitizeSpans', () => {
  it('drops out-of-bounds, empty, inverted and fractional spans and sorts the rest', () => {
    const out = sanitizeSpans(
      [span(5, 9), span(0, 3), span(-1, 2), span(4, 4), span(6, 3), span(8, 11), span(0.5, 2)],
      10,
    );
    expect(out.map((s) => [s.start, s.end])).toEqual([
      [0, 3],
      [5, 9],
    ]);
  });
});

describe('error helpers', () => {
  it('classifies retryable and unchecked errors', () => {
    expect(isRetryable('sw-timeout')).toBe(true);
    expect(isRetryable('input-write-failed')).toBe(false);
    expect(leavesPromptUnchecked('sw-unreachable')).toBe(true);
    expect(leavesPromptUnchecked('preview-cancelled')).toBe(false);
  });
});

describe('turn phases', () => {
  it('allows the happy path in order', () => {
    const path = [
      'idle',
      'capturing',
      'detecting',
      'previewing',
      'rewriting',
      'awaiting-response',
      'streaming',
      'finalizing',
      'done',
      'idle',
    ] as const;
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(canTransition(path[i], path[i + 1])).toBe(true);
    }
  });

  it('forbids skipping capture, going backwards, and leaving done/failed except to idle', () => {
    expect(canTransition('idle', 'detecting')).toBe(false);
    expect(canTransition('streaming', 'detecting')).toBe(false);
    expect(canTransition('done', 'streaming')).toBe(false);
    expect(canTransition('failed', 'rewriting')).toBe(false);
  });

  it('every phase has a transition entry and failed is reachable once a turn is in flight', () => {
    for (const p of TURN_PHASES) {
      expect(() => canTransition(p, 'idle')).not.toThrow();
    }
    for (const p of ['capturing', 'detecting', 'previewing', 'rewriting', 'awaiting-response', 'streaming'] as const) {
      expect(canTransition(p, 'failed')).toBe(true);
    }
  });

  it('the vault is held only between rewrite and finalize', () => {
    expect(holdsVault('detecting')).toBe(false);
    expect(holdsVault('previewing')).toBe(false);
    expect(holdsVault('streaming')).toBe(true);
    expect(holdsVault('done')).toBe(false);
  });
});

describe('status bus', () => {
  it('delivers to subscribers, supports unsubscribe, and isolates faulty listeners', () => {
    const bus = createStatusBus();
    const seen: AirlockStatusEvent[] = [];
    bus.subscribe(() => {
      throw new Error('boom');
    });
    const off = bus.subscribe((e) => seen.push(e));
    bus.emit({ kind: 'phase', turnId: 't', phase: 'capturing' });
    off();
    bus.emit({ kind: 'phase', turnId: 't', phase: 'detecting' });
    expect(seen).toHaveLength(1);
  });
});

describe('protection helpers', () => {
  const text = 'mail a@b.co and c@d.io now';
  const spans = [span(5, 11), span(16, 22)];

  it('rewrites all spans, counts by type, and fills the vault', () => {
    const vault = new PlaceholderVault();
    const res = applyProtection(text, spans, vault);
    expect(res.text).toBe('mail [EMAIL_1] and [EMAIL_2] now');
    expect(res.replaced).toBe(2);
    expect(res.counts).toEqual({ email: 2 });
    expect(vault.lookup('[EMAIL_1]')).toBe('a@b.co');
  });

  it('keepFromDecisions leaves allowed spans untouched', () => {
    const keep = keepFromDecisions(spans, { 0: false, 1: true });
    expect(keep).toEqual([{ start: 5, end: 11 }]);
    const vault = new PlaceholderVault();
    const res = applyProtection(text, spans, vault, keep);
    expect(res.text).toBe('mail a@b.co and [EMAIL_1] now');
    expect(res.replaced).toBe(1);
  });

  it('missing decisions default to redact', () => {
    expect(keepFromDecisions(spans, {})).toEqual([]);
  });

  it('returns the input unchanged when there are no spans', () => {
    const res = applyProtection('hello', [], new PlaceholderVault());
    expect(res).toEqual({ text: 'hello', replaced: 0, counts: {} });
  });

  it('counts only spans that won overlap resolution', () => {
    const vault = new PlaceholderVault();
    const res = applyProtection('1234567890', [span(0, 6, 'phone'), span(3, 9, 'ssn')], vault);
    expect(res.replaced).toBe(1);
  });
});

describe('restoreSnapshot', () => {
  const vault = new PlaceholderVault();
  const token = vault.getOrCreate('email', 'a@b.co');

  it('restores known tokens and reports how many', () => {
    const res = restoreSnapshot(`Write to ${token} or ${token}.`, vault);
    expect(res.text).toBe('Write to a@b.co or a@b.co.');
    expect(res.tokensRestored).toBe(2);
  });

  it('is idempotent on already-restored text', () => {
    const once = restoreSnapshot(`x ${token}`, vault).text;
    const twice = restoreSnapshot(once, vault);
    expect(twice.text).toBe(once);
    expect(twice.tokensRestored).toBe(0);
  });

  it('leaves unknown tokens and partial tokens alone', () => {
    const res = restoreSnapshot('see [PHONE_9] and [EMAIL_', vault);
    expect(res.text).toBe('see [PHONE_9] and [EMAIL_');
    expect(res.tokensRestored).toBe(0);
  });

  it('agrees with the streaming buffer when the text is fed in awkward chunks', () => {
    const full = `Hi ${token}, bye [SSN_3] [unknown] ${token}`;
    const buffer = createRehydrationBuffer(vault);
    let streamed = '';
    for (let i = 0; i < full.length; i += 3) streamed += buffer.push(full.slice(i, i + 3));
    streamed += buffer.flush();
    expect(streamed).toBe(restoreSnapshot(full, vault).text);
  });
});
