import { mergeDetections } from '../detection/merge';
import type { DetectionSpan, PiiType } from '../detection/types';
import type { ModelDetectResponse } from '../inference/messages';
import {
  clampModelTimeoutMs,
  PROTOCOL_VERSION,
  type DetectionReport,
  type ProtectPromptFailure,
  type ProtectPromptRequest,
  type ProtectPromptResponse,
  type ProtectPromptSuccess,
} from '../protocol';
import type { AirlockSettings } from '../settings/types';
import type { SessionLedger } from '../session/ledger';

export interface ProtectPipelineDeps {
  loadSettings: () => Promise<AirlockSettings>;
  detectRegex: (text: string) => DetectionSpan[];
  requestModel: (text: string) => Promise<ModelDetectResponse>;
  recordLedger: (increments: Partial<SessionLedger>) => Promise<void>;
  now: () => number;
  setTimeout: typeof globalThis.setTimeout;
  clearTimeout: typeof globalThis.clearTimeout;
}

const UNAVAILABLE_ERROR_CODES = new Set([
  'host-unreachable',
  'host-bad-response',
  'firebase-config-missing',
  'firebase-init-failed',
]);

export function isUnavailableModelError(errorCode: string): boolean {
  return UNAVAILABLE_ERROR_CODES.has(errorCode) || errorCode.startsWith('on-device-unavailable');
}

export function modelFailureStatus(errorCode: string): Pick<DetectionReport, 'model' | 'modelErrorCode'> {
  return isUnavailableModelError(errorCode)
    ? { model: 'unavailable', modelErrorCode: errorCode }
    : { model: 'failed', modelErrorCode: errorCode };
}

export function filterSpansByPreset(
  spans: readonly DetectionSpan[],
  settings: AirlockSettings,
): DetectionSpan[] {
  const categories = settings.presets[settings.activePreset];
  return spans.filter((s) => categories[s.type]);
}

export function spanCounts(spans: readonly DetectionSpan[]): Partial<SessionLedger> {
  const increments: Partial<Record<PiiType, number>> = {};
  for (const s of spans) {
    increments[s.type] = (increments[s.type] ?? 0) + 1;
  }
  return increments;
}

function failure(requestId: string, errorCode: ProtectPromptFailure['errorCode']): ProtectPromptFailure {
  return { ok: false, v: PROTOCOL_VERSION, requestId, errorCode };
}

function sortSpans(spans: DetectionSpan[]): DetectionSpan[] {
  return [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
}

type ModelRace =
  | { kind: 'timeout' }
  | { kind: 'response'; response: ModelDetectResponse };

async function raceModelDetection(
  text: string,
  budgetMs: number,
  deps: ProtectPipelineDeps,
): Promise<ModelRace> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: ModelRace) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const timer = deps.setTimeout(() => finish({ kind: 'timeout' }), budgetMs);

    void deps.requestModel(text).then(
      (response) => {
        deps.clearTimeout(timer);
        finish({ kind: 'response', response });
      },
      () => {
        deps.clearTimeout(timer);
        finish({
          kind: 'response',
          response: { ok: false, errorCode: 'host-unreachable' },
        });
      },
    );
  });
}

function detectionReportFromRace(race: ModelRace): { report: DetectionReport; modelSpans: DetectionSpan[] } {
  if (race.kind === 'timeout') {
    return {
      report: { regex: true, model: 'timeout', degraded: true },
      modelSpans: [],
    };
  }

  const { response } = race;
  if (!response.ok) {
    const mapped = modelFailureStatus(response.errorCode);
    return {
      report: {
        regex: true,
        ...mapped,
        degraded: true,
      },
      modelSpans: [],
    };
  }

  return {
    report: {
      regex: true,
      model: 'used',
      modelSource: response.run.source,
      degraded: false,
    },
    modelSpans: response.spans,
  };
}

export async function runProtectPipeline(
  request: ProtectPromptRequest,
  deps: ProtectPipelineDeps,
): Promise<ProtectPromptResponse> {
  const started = deps.now();

  let settings: AirlockSettings;
  try {
    settings = await deps.loadSettings();
  } catch {
    return failure(request.requestId, 'internal');
  }

  if (!settings.enabled) {
    const success: ProtectPromptSuccess = {
      ok: true,
      v: PROTOCOL_VERSION,
      requestId: request.requestId,
      outcome: 'disabled',
      spans: [],
      textLength: request.text.length,
      detection: { regex: true, model: 'skipped', degraded: false },
      elapsedMs: Math.max(0, deps.now() - started),
    };
    return success;
  }

  let regexSpans: DetectionSpan[];
  try {
    regexSpans = deps.detectRegex(request.text);
  } catch {
    return failure(request.requestId, 'detection-failed');
  }

  const budgetMs = clampModelTimeoutMs(request.modelTimeoutMs);
  const race = await raceModelDetection(request.text, budgetMs, deps);
  const { report, modelSpans } = detectionReportFromRace(race);

  const merged = mergeDetections(regexSpans, modelSpans);
  const spans = sortSpans(filterSpansByPreset(merged, settings));

  if (spans.length > 0) {
    try {
      await deps.recordLedger(spanCounts(spans));
    } catch {
      return failure(request.requestId, 'internal');
    }
  }

  const success: ProtectPromptSuccess = {
    ok: true,
    v: PROTOCOL_VERSION,
    requestId: request.requestId,
    outcome: 'detected',
    spans,
    textLength: request.text.length,
    detection: report,
    elapsedMs: Math.max(0, deps.now() - started),
  };
  return success;
}