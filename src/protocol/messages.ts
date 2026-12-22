/**
 * Wire protocol between the content script (chat page) and the service worker.
 *
 * Rules:
 * - The request carries the raw prompt (the worker must read it to detect). It is the ONLY field
 *   anywhere in this protocol that may contain prompt text. Never log it, never store it.
 * - Responses carry indices, counts and static codes only. No prompt text, no vault values.
 * - The vault (token -> original value) is created, used and cleared in the content script. It
 *   never travels over this protocol and the service worker never holds one.
 * - Type-only imports from other modules: the content script bundle must not pull in
 *   `src/inference/**` or `src/firebase/**` at runtime.
 */

import type { DetectionSpan } from '../detection/types';
import { PII_TYPES, DETECTION_SOURCES } from '../detection/types';
import type { RunSource } from '../inference/modes';
import type { SiteId } from '../sites/config';
import { SITE_IDS } from '../sites/config';
import { PROTECT_ERROR_CODES, type ProtectErrorCode } from './errors';

export const PROTOCOL_VERSION = 1 as const;

/** Prefixed like the inference messages so they never collide with `MessageType` in messaging/. */
export const AirlockMessageType = {
  PROTECT_PROMPT: 'AIRLOCK_PROTECT_PROMPT',
} as const;

/**
 * Time budgets (ms). TODO(tune): the numbers are unmeasured guesses; first on-device model call
 * may include offscreen-document creation and model session setup and can be much slower than
 * steady state. Measure on a real machine before the demo.
 */
export const TIMEOUTS = {
  /** Default wait for model detection in the service worker before regex-only fallback. */
  modelDefaultMs: 4000,
  modelMinMs: 500,
  modelMaxMs: 10000,
  /** Extra time the content script grants the service worker beyond the model budget. */
  contentGraceMs: 2000,
} as const;

export function clampModelTimeoutMs(requested: number | undefined): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return TIMEOUTS.modelDefaultMs;
  }
  return Math.min(TIMEOUTS.modelMaxMs, Math.max(TIMEOUTS.modelMinMs, Math.round(requested)));
}

/** Content script gives up on the service worker after this long (it then falls back locally). */
export function contentHardTimeoutMs(modelTimeoutMs: number): number {
  return clampModelTimeoutMs(modelTimeoutMs) + TIMEOUTS.contentGraceMs;
}

export interface ProtectPromptRequest {
  type: typeof AirlockMessageType.PROTECT_PROMPT;
  v: typeof PROTOCOL_VERSION;
  /** Random per-request id for correlating the response. Not derived from the text. */
  requestId: string;
  siteId: SiteId;
  /** Raw prompt exactly as read from the input. Span indices refer to this string (UTF-16). */
  text: string;
  /** Requested model budget; the worker clamps it with `clampModelTimeoutMs`. */
  modelTimeoutMs?: number;
}

/** What happened to the model half of detection. Regex always runs. */
export const MODEL_STATUSES = [
  /** Model ran and its spans were merged. */
  'used',
  /** Not attempted: disabled by setting/policy. */
  'skipped',
  /** Did not finish within the budget; late result discarded. */
  'timeout',
  /** Ran and failed (host unreachable, bad output, ...). See `errorCode`. */
  'failed',
  /** Model not available (offline in only-on-device mode, no Prompt API, ...). */
  'unavailable',
] as const;
export type ModelStatus = (typeof MODEL_STATUSES)[number];

export interface DetectionReport {
  /** Always true on success: regex detection ran. */
  regex: true;
  model: ModelStatus;
  /** What actually ran for the model, from `inferenceSource` only; absent unless model ran. */
  modelSource?: RunSource;
  /** Static code from the inference layer when `model` is `failed`/`unavailable`. */
  modelErrorCode?: string;
  /** True when the model did not contribute (anything other than `used`/`skipped`-by-setting). */
  degraded: boolean;
}

export interface ProtectPromptSuccess {
  ok: true;
  v: typeof PROTOCOL_VERSION;
  requestId: string;
  /**
   * - `detected`: detection ran; `spans` may be empty (clean prompt).
   * - `disabled`: Airlock is turned off in settings; content script sends the prompt untouched.
   */
  outcome: 'detected' | 'disabled';
  /**
   * Merged (`mergeDetections`) and preset-filtered spans, sorted by start. Indices refer to the
   * request text. Content script MUST run `sanitizeSpans` before using them.
   */
  spans: DetectionSpan[];
  /** Echo of `request.text.length` so the client can detect accidental text drift. */
  textLength: number;
  detection: DetectionReport;
  elapsedMs: number;
}

export interface ProtectPromptFailure {
  ok: false;
  v: typeof PROTOCOL_VERSION;
  requestId: string;
  errorCode: ProtectErrorCode;
}

export type ProtectPromptResponse = ProtectPromptSuccess | ProtectPromptFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isProtectPromptRequest(value: unknown): value is ProtectPromptRequest {
  return (
    isRecord(value) &&
    value.type === AirlockMessageType.PROTECT_PROMPT &&
    value.v === PROTOCOL_VERSION &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    value.requestId.length <= 128 &&
    typeof value.siteId === 'string' &&
    (SITE_IDS as readonly string[]).includes(value.siteId) &&
    typeof value.text === 'string' &&
    (value.modelTimeoutMs === undefined || typeof value.modelTimeoutMs === 'number')
  );
}

/** True for a message that claims to be a PROTECT_PROMPT, even if malformed or wrong version. */
export function looksLikeProtectPrompt(value: unknown): boolean {
  return isRecord(value) && value.type === AirlockMessageType.PROTECT_PROMPT;
}

function isSpan(value: unknown): value is DetectionSpan {
  return (
    isRecord(value) &&
    typeof value.type === 'string' &&
    (PII_TYPES as readonly string[]).includes(value.type) &&
    typeof value.start === 'number' &&
    typeof value.end === 'number' &&
    typeof value.confidence === 'number' &&
    typeof value.source === 'string' &&
    (DETECTION_SOURCES as readonly string[]).includes(value.source)
  );
}

export function isProtectPromptResponse(value: unknown): value is ProtectPromptResponse {
  if (!isRecord(value) || value.v !== PROTOCOL_VERSION || typeof value.requestId !== 'string') {
    return false;
  }
  if (value.ok === false) {
    return (
      typeof value.errorCode === 'string' &&
      (PROTECT_ERROR_CODES as readonly string[]).includes(value.errorCode)
    );
  }
  if (value.ok !== true) return false;
  const detection = value.detection;
  return (
    (value.outcome === 'detected' || value.outcome === 'disabled') &&
    Array.isArray(value.spans) &&
    value.spans.every(isSpan) &&
    typeof value.textLength === 'number' &&
    typeof value.elapsedMs === 'number' &&
    isRecord(detection) &&
    detection.regex === true &&
    typeof detection.model === 'string' &&
    (MODEL_STATUSES as readonly string[]).includes(detection.model) &&
    typeof detection.degraded === 'boolean'
  );
}

export function makeRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export function buildProtectRequest(args: {
  siteId: SiteId;
  text: string;
  requestId?: string;
  modelTimeoutMs?: number;
}): ProtectPromptRequest {
  return {
    type: AirlockMessageType.PROTECT_PROMPT,
    v: PROTOCOL_VERSION,
    requestId: args.requestId ?? makeRequestId(),
    siteId: args.siteId,
    text: args.text,
    ...(args.modelTimeoutMs === undefined ? {} : { modelTimeoutMs: args.modelTimeoutMs }),
  };
}

/**
 * Validates spans from an untrusted/buggy response against the text they index. Drops anything
 * non-integer, empty, inverted or out of bounds, and returns the rest sorted by start. Never
 * throws; the content script uses the result for slicing, so it must be defensive.
 */
export function sanitizeSpans(spans: readonly DetectionSpan[], textLength: number): DetectionSpan[] {
  return spans
    .filter(
      (s) =>
        Number.isInteger(s.start) &&
        Number.isInteger(s.end) &&
        s.start >= 0 &&
        s.end > s.start &&
        s.end <= textLength,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
}
