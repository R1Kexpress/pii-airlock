const SAFE_CODE_RE = /^[\w/-]{1,48}$/;
const SAFE_HOST_RE = /^[a-z0-9][a-z0-9.-]{0,126}$/i;

interface AiErrorCustomData {
  status?: unknown;
  statusText?: unknown;
}

function readCustomData(error: object): AiErrorCustomData | undefined {
  const rec = error as {
    customErrorData?: AiErrorCustomData;
    customData?: AiErrorCustomData;
  };
  return rec.customErrorData ?? rec.customData;
}

/** Parses `Error fetching from https://host/...:` without including response bodies. */
export function parseFetchHostFromMessage(message: string): string | undefined {
  const match = /Error fetching from\s+(https?:\/\/[^\s:]+):/i.exec(message);
  if (!match) return undefined;
  const raw = match[1].trim();
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase();
    return SAFE_HOST_RE.test(host) ? host : undefined;
  } catch {
    const host = raw.split('/')[0]?.toLowerCase();
    return host && SAFE_HOST_RE.test(host) ? host : undefined;
  }
}

function readHttpStatus(error: object): number | undefined {
  const data = readCustomData(error);
  const status = data?.status;
  if (typeof status === 'number' && Number.isFinite(status) && status >= 0 && status <= 999) {
    return Math.trunc(status);
  }
  if (typeof status === 'string' && /^\d{1,3}$/.test(status)) {
    return Number.parseInt(status, 10);
  }
  const bracket = /\[(\d{1,3})\s/.exec((error as Error).message ?? '');
  return bracket ? Number.parseInt(bracket[1], 10) : undefined;
}

function baseCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && SAFE_CODE_RE.test(code)) return code;
  }
  return 'model-call-failed';
}

/**
 * Turns Firebase AI / hybrid SDK errors into a single static code for UI and SW logs.
 * Never includes prompt text or API response bodies.
 */
export function formatModelCallErrorCode(error: unknown): string {
  const code = baseCode(error);
  if (typeof error !== 'object' || error === null) return code;

  const status = readHttpStatus(error);
  const host =
    parseFetchHostFromMessage((error as Error).message ?? '') ??
    (code.includes('app-check') ? 'firebaseappcheck.googleapis.com' : undefined);

  const parts = [code];
  if (status !== undefined) parts.push(`status=${status}`);
  if (host) parts.push(`host=${host}`);

  const combined = parts.join(';');
  return combined.length <= 120 ? combined : code;
}

export type CloudFetchHintCategory =
  | 'api-key-referrer'
  | 'app-check'
  | 'ai-logic-api'
  | 'csp-or-network'
  | 'http-other'
  | 'unknown';

/** Non-sensitive hint bucket for diagnostics copy (not logged with prompt data). */
export function classifyCloudFetchError(errorCode: string): CloudFetchHintCategory {
  if (errorCode.startsWith('api-not-enabled')) return 'ai-logic-api';
  if (errorCode.includes('app-check')) return 'app-check';

  const statusMatch = /status=(\d{1,3})/.exec(errorCode);
  const status = statusMatch ? Number.parseInt(statusMatch[1], 10) : undefined;

  if (errorCode.startsWith('fetch-error')) {
    if (status === 0 || status === undefined) return 'csp-or-network';
    if (status === 401) return 'app-check';
    if (status === 403) {
      const host = /host=([^;]+)/.exec(errorCode)?.[1] ?? '';
      if (host.includes('appcheck') || host.includes('firebaseappcheck')) return 'app-check';
      return 'api-key-referrer';
    }
    if (status === 404) return 'http-other';
    return 'http-other';
  }

  return 'unknown';
}