import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectionSpan } from '../detection/types';
import type { ModelDetectResponse } from '../inference/messages';
import type { InferenceRunReport } from '../inference/modes';
import { buildProtectRequest } from '../protocol';
import { createDefaultSettings } from '../settings/storage';
import type { AirlockSettings } from '../settings/types';
import { createEmptyLedger } from '../session/ledger';
import {
  runProtectPipeline,
  type ProtectPipelineDeps,
} from './pipeline';

const sampleEmail = 'reach ada.lovelace@example.com today';

const modelSpan = (start: number, end: number): DetectionSpan => ({
  type: 'email',
  start,
  end,
  confidence: 0.8,
  source: 'model',
});

const runUsed: InferenceRunReport = {
  requestedMode: 'prefer-on-device',
  source: 'on-device',
  attemptSources: ['on-device'],
  ok: true,
  onDeviceViolation: false,
  finishedAt: 1,
};

function makeDeps(overrides: Partial<ProtectPipelineDeps> = {}): ProtectPipelineDeps {
  const settings = createDefaultSettings();
  return {
    loadSettings: async () => settings,
    detectRegex: (text) => {
      const idx = text.indexOf('@example.com');
      if (idx === -1) return [];
      const at = text.lastIndexOf(' ', idx);
      const start = at === -1 ? 0 : at + 1;
      return [
        {
          type: 'email',
          start,
          end: idx + '@example.com'.length,
          confidence: 0.9,
          source: 'regex',
        },
      ];
    },
    requestModel: async () => ({
      ok: true,
      spans: [],
      run: runUsed,
    } satisfies ModelDetectResponse),
    recordLedger: async () => undefined,
    now: () => 0,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    ...overrides,
  };
}

describe('runProtectPipeline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns disabled without detection when settings.enabled is false', async () => {
    const settings = { ...createDefaultSettings(), enabled: false };
    const deps = makeDeps({
      loadSettings: async () => settings,
      requestModel: vi.fn(),
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail });
    const res = await runProtectPipeline(req, deps);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.outcome).toBe('disabled');
    expect(res.spans).toEqual([]);
    expect(res.detection.model).toBe('skipped');
    expect(res.detection.degraded).toBe(false);
    expect(deps.requestModel).not.toHaveBeenCalled();
  });

  it('merges regex and model spans when the model finishes within the budget', async () => {
    const text = sampleEmail;
    const emailStart = text.indexOf('ada');
    const deps = makeDeps({
      requestModel: async () => ({
        ok: true,
        spans: [modelSpan(emailStart, emailStart + 3)],
        run: runUsed,
      }),
    });
    const req = buildProtectRequest({ siteId: 'gemini', text, modelTimeoutMs: 5000 });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.detection.model).toBe('used');
    expect(res.detection.degraded).toBe(false);
    expect(res.detection.modelSource).toBe('on-device');
    expect(res.spans.length).toBeGreaterThan(0);
    expect(res.textLength).toBe(text.length);
  });

  it('degrades to regex-only on model timeout and discards a late model result', async () => {
    let resolveLate!: (value: ModelDetectResponse) => void;
    const late = new Promise<ModelDetectResponse>((resolve) => {
      resolveLate = resolve;
    });
    const deps = makeDeps({
      requestModel: () => late,
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail, modelTimeoutMs: 500 });
    const pending = runProtectPipeline(req, deps);
    await vi.advanceTimersByTimeAsync(500);
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.detection.model).toBe('timeout');
    expect(res.detection.degraded).toBe(true);
    expect(res.spans.length).toBe(1);

    resolveLate({
      ok: true,
      spans: [modelSpan(0, 4)],
      run: runUsed,
    });
    await vi.runAllTimersAsync();
    expect(res.spans.some((s) => s.start === 0 && s.end === 4)).toBe(false);
  });

  it('maps host unreachable to unavailable with regex-only spans', async () => {
    const deps = makeDeps({
      requestModel: async () => ({ ok: false, errorCode: 'host-unreachable' }),
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail, modelTimeoutMs: 4000 });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.detection.model).toBe('unavailable');
    expect(res.detection.modelErrorCode).toBe('host-unreachable');
    expect(res.detection.degraded).toBe(true);
    expect(res.spans.length).toBe(1);
  });

  it('maps model inference failure to failed with a static error code', async () => {
    const deps = makeDeps({
      requestModel: async () => ({
        ok: false,
        errorCode: 'invalid-output',
        run: {
          ...runUsed,
          ok: false,
          errorCode: 'invalid-output',
        },
      }),
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.detection.model).toBe('failed');
    expect(res.detection.modelErrorCode).toBe('invalid-output');
    expect(res.detection.degraded).toBe(true);
  });

  it('filters spans using the active preset categories', async () => {
    const settings: AirlockSettings = {
      ...createDefaultSettings(),
      activePreset: 'work',
    };
    const text = 'ssn 123-45-6789 and ada.lovelace@example.com';
    const deps = makeDeps({
      loadSettings: async () => settings,
      detectRegex: (t) => {
        const spans: DetectionSpan[] = [];
        const ssn = '123-45-6789';
        const i = t.indexOf(ssn);
        if (i >= 0) {
          spans.push({
            type: 'ssn',
            start: i,
            end: i + ssn.length,
            confidence: 0.9,
            source: 'regex',
          });
        }
        const email = 'ada.lovelace@example.com';
        const j = t.indexOf(email);
        if (j >= 0) {
          spans.push({
            type: 'email',
            start: j,
            end: j + email.length,
            confidence: 0.9,
            source: 'regex',
          });
        }
        return spans;
      },
    });
    const req = buildProtectRequest({ siteId: 'gemini', text });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.spans.every((s) => s.type !== 'ssn')).toBe(true);
    expect(res.spans.some((s) => s.type === 'email')).toBe(true);
  });

  it('records ledger increments for filtered span types only', async () => {
    const recordLedger = vi.fn(async () => undefined);
    const deps = makeDeps({ recordLedger });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    await pending;
    expect(recordLedger).toHaveBeenCalledWith({ email: 1 });
  });

  it('clamps model timeout to configured bounds', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const deps = makeDeps();
    const reqLow = buildProtectRequest({ siteId: 'gemini', text: 'x', modelTimeoutMs: 10 });
    const reqHigh = buildProtectRequest({ siteId: 'gemini', text: 'y', modelTimeoutMs: 99_999 });
    void runProtectPipeline(reqLow, deps);
    void runProtectPipeline(reqHigh, deps);
    await vi.runAllTimersAsync();
    const delays = setTimeoutSpy.mock.calls.map((c) => c[1]);
    expect(delays).toContain(500);
    expect(delays).toContain(10_000);
    setTimeoutSpy.mockRestore();
  });

  it('handles large input without embedding text in the response', async () => {
    const text = `${'z'.repeat(200_000)} ada.lovelace@example.com ${'q'.repeat(200_000)}`;
    const deps = makeDeps();
    const req = buildProtectRequest({ siteId: 'gemini', text, modelTimeoutMs: 100 });
    const pending = runProtectPipeline(req, deps);
    await vi.advanceTimersByTimeAsync(100);
    const res = await pending;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.textLength).toBe(text.length);
    expect(JSON.stringify(res)).not.toContain('zzzz');
    expect(JSON.stringify(res)).not.toContain('qqqq');
  });

  it('returns detection-failed when regex throws', async () => {
    const deps = makeDeps({
      detectRegex: () => {
        throw new Error('boom with sensitive@example.com');
      },
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: sampleEmail });
    const res = await runProtectPipeline(req, deps);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errorCode).toBe('detection-failed');
    expect(JSON.stringify(res)).not.toContain('sensitive');
  });
});

describe('ledger helper', () => {
  it('leaves ledger untouched when there are no spans', async () => {
    vi.useFakeTimers();
    const recordLedger = vi.fn(async () => undefined);
    const deps = makeDeps({
      recordLedger,
      detectRegex: () => [],
    });
    const req = buildProtectRequest({ siteId: 'gemini', text: 'no pii here' });
    const pending = runProtectPipeline(req, deps);
    await vi.runAllTimersAsync();
    await pending;
    expect(recordLedger).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('starts from an empty ledger shape in tests', () => {
    expect(createEmptyLedger().email).toBe(0);
  });
});