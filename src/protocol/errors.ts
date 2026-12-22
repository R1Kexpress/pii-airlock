/**
 * Static error codes for chat interception. Codes are the ONLY failure detail that crosses
 * message boundaries or reaches logs: never put prompt text, token values or exception messages
 * derived from page data into an error.
 */

/** Failures reported by the service worker in a PROTECT_PROMPT failure response. */
export const PROTECT_ERROR_CODES = [
  /** Request failed shape validation (missing/ill-typed fields). */
  'invalid-request',
  /** Sender is not one of this extension's content scripts on a configured site. */
  'unsupported-sender',
  /** Request `v` is not a version the service worker speaks. */
  'protocol-version',
  /** Regex detection threw (should be impossible; treated as total failure). */
  'detection-failed',
  /** The whole pipeline exceeded its hard budget (model timeouts alone are NOT errors). */
  'pipeline-timeout',
  /** Anything unexpected in the pipeline. */
  'internal',
] as const;
export type ProtectErrorCode = (typeof PROTECT_ERROR_CODES)[number];

/** Failures that originate in the content script (never sent over the wire). */
export const CLIENT_ERROR_CODES = [
  /** `chrome.runtime.sendMessage` rejected or `lastError` was set. */
  'sw-unreachable',
  /** No response within the content script's hard timeout. */
  'sw-timeout',
  /** Response was not a valid PROTECT_PROMPT response, or spans failed `sanitizeSpans`. */
  'bad-response',
  'input-not-found',
  'input-read-failed',
  /** All configured write strategies failed their read-back check. */
  'input-write-failed',
  /** The user edited the input between capture and write; pipeline must restart. */
  'input-changed',
  'send-not-found',
  /** Programmatic send did not take effect (button disabled, no new turn observed). */
  'send-failed',
  'preview-cancelled',
] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

export type AirlockErrorCode = ProtectErrorCode | ClientErrorCode;

const ALL_CODES: readonly string[] = [...PROTECT_ERROR_CODES, ...CLIENT_ERROR_CODES];

export function isAirlockErrorCode(value: unknown): value is AirlockErrorCode {
  return typeof value === 'string' && ALL_CODES.includes(value);
}

export function isProtectErrorCode(value: unknown): value is ProtectErrorCode {
  return typeof value === 'string' && (PROTECT_ERROR_CODES as readonly string[]).includes(value);
}

const RETRYABLE: ReadonlySet<AirlockErrorCode> = new Set<AirlockErrorCode>([
  'pipeline-timeout',
  'internal',
  'sw-unreachable',
  'sw-timeout',
  'input-changed',
  'send-failed',
]);

/** True when re-running the whole pipeline once is a sensible automatic response. */
export function isRetryable(code: AirlockErrorCode): boolean {
  return RETRYABLE.has(code);
}

/**
 * True when the original prompt was never checked at all. The UI must not silently send in this
 * case: it shows an explicit "send unprotected / cancel" choice (see architecture doc, failure
 * modes). Degraded-but-checked outcomes (model timeout) are NOT in this set.
 */
export function leavesPromptUnchecked(code: AirlockErrorCode): boolean {
  return code !== 'preview-cancelled' && code !== 'input-changed';
}
