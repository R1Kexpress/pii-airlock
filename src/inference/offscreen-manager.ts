import { HostBridgeError } from './host-errors';
import {
  INFERENCE_HOST_TARGET,
  InferenceMessageType,
  isHostPong,
} from './host-protocol';

export const OFFSCREEN_DOCUMENT_PATH = 'src/inference/offscreen.html';

export const OFFSCREEN_REASON = 'DOM_PARSER' as const;
export const OFFSCREEN_JUSTIFICATION =
  'Hosts Firebase AI Logic and Remote Config in a hidden DOM context unavailable in service workers.';

const DEFAULT_HOST_READY_TIMEOUT_MS = 15_000;
const HOST_PING_INTERVAL_MS = 120;

let creating: Promise<void> | undefined;

export function resolveOffscreenDocumentUrl(): string {
  return chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
}

export async function ensureOffscreenDocument(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;

  creating ??= (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: resolveOffscreenDocumentUrl(),
        reasons: [chrome.offscreen.Reason[OFFSCREEN_REASON]],
        justification: OFFSCREEN_JUSTIFICATION,
      });
    } catch {
      throw new HostBridgeError('offscreen-create-failed');
    }
  })().finally(() => {
    creating = undefined;
  });

  await creating;
}

async function pingHostOnce(): Promise<boolean> {
  try {
    const response = await chrome.runtime.sendMessage({
      target: INFERENCE_HOST_TARGET,
      type: InferenceMessageType.HOST_PING,
    });
    return isHostPong(response);
  } catch {
    return false;
  }
}

/** Waits until the offscreen bootstrap listener answers HOST_PING (or times out). */
export async function waitForHostReady(
  timeoutMs = DEFAULT_HOST_READY_TIMEOUT_MS,
): Promise<void> {
  await ensureOffscreenDocument();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pingHostOnce()) return;
    await new Promise((resolve) => setTimeout(resolve, HOST_PING_INTERVAL_MS));
  }
  throw new HostBridgeError('host-listener-timeout');
}

export async function ensureOffscreenHostReady(
  timeoutMs = DEFAULT_HOST_READY_TIMEOUT_MS,
): Promise<void> {
  await waitForHostReady(timeoutMs);
}