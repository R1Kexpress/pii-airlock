/** Static inference-host bridge error codes (safe for logs and UI; never include prompt text). */
export const HOST_BRIDGE_ERROR_CODES = [
  'offscreen-create-failed',
  'host-listener-timeout',
  'host-no-response',
  'host-message-failed',
  'host-bad-response',
  /** Legacy aggregate; prefer specific codes above when known. */
  'host-unreachable',
] as const;

export type HostBridgeErrorCode = (typeof HOST_BRIDGE_ERROR_CODES)[number];

export class HostBridgeError extends Error {
  readonly code: HostBridgeErrorCode;

  constructor(code: HostBridgeErrorCode) {
    super(code);
    this.name = 'HostBridgeError';
    this.code = code;
  }
}

export function isHostBridgeErrorCode(value: unknown): value is HostBridgeErrorCode {
  return (
    typeof value === 'string' &&
    (HOST_BRIDGE_ERROR_CODES as readonly string[]).includes(value)
  );
}

/** Codes treated as model unavailable (regex-only fallback) in the protect pipeline. */
export const HOST_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'offscreen-create-failed',
  'host-listener-timeout',
  'host-no-response',
  'host-message-failed',
  'host-bad-response',
  'host-unreachable',
  'firebase-config-missing',
  'firebase-init-failed',
]);

export function logHostBridgeCode(code: string): void {
  console.info(`[PII Airlock] inference-host ${code}`);
}

/** Model / Firebase AI failures from the offscreen host (codes only; never prompt text). */
export function logInferenceModelCode(code: string): void {
  console.info(`[PII Airlock] inference-model ${code}`);
}