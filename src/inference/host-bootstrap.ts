import {
  InferenceMessageType,
  isHostDetectRequest,
  isHostDiagnosticsRequest,
  isHostPingRequest,
  isHostSubmitTelemetryRequest,
  isHostSyncPolicyRequest,
} from './host-protocol';
import { isInferenceHostSender } from './host-sender';

type HostHandlers = typeof import('./host-handlers');

let handlersPromise: Promise<HostHandlers> | undefined;

function loadHandlers(): Promise<HostHandlers> {
  handlersPromise ??= import('./host-handlers');
  return handlersPromise;
}

/**
 * Registers the host listener synchronously so chrome.runtime.sendMessage can reach the offscreen
 * document before the heavy Firebase bundle finishes loading.
 */
export function registerInferenceHost(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isInferenceHostSender(sender)) return false;

    if (isHostPingRequest(message)) {
      sendResponse({ ok: true, type: InferenceMessageType.HOST_PONG });
      return true;
    }

    if (isHostDetectRequest(message)) {
      void loadHandlers()
        .then((h) => h.handleDetect(message.text, message.mode))
        .then(sendResponse);
      return true;
    }
    if (isHostDiagnosticsRequest(message)) {
      void loadHandlers().then((h) => h.handleHostDiagnostics()).then(sendResponse);
      return true;
    }
    if (isHostSyncPolicyRequest(message)) {
      void loadHandlers().then((h) => h.handleSyncPolicy()).then(sendResponse);
      return true;
    }
    if (isHostSubmitTelemetryRequest(message)) {
      void loadHandlers()
        .then((h) => h.handleSubmitTelemetry(message.categories, message.mode))
        .then(sendResponse);
      return true;
    }
    return false;
  });
}