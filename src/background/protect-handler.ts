import { detectPiiRegex } from '../detection/regex';
import { requestModelDetection } from '../inference/bridge';
import {
  isProtectPromptRequest,
  looksLikeProtectPrompt,
  PROTOCOL_VERSION,
  type ProtectPromptFailure,
  type ProtectPromptRequest,
  type ProtectPromptResponse,
} from '../protocol';
import { matchSite } from '../sites/config';
import { loadSettings, recordLedgerIncrements } from './state';
import { runProtectPipeline, type ProtectPipelineDeps } from './pipeline';

function failure(requestId: string, errorCode: ProtectPromptFailure['errorCode']): ProtectPromptFailure {
  return { ok: false, v: PROTOCOL_VERSION, requestId, errorCode };
}

function requestIdFromMessage(message: unknown): string {
  if (typeof message === 'object' && message !== null) {
    const id = (message as { requestId?: unknown }).requestId;
    if (typeof id === 'string' && id.length > 0 && id.length <= 128) return id;
  }
  return 'unknown';
}

function hostnameFromSender(sender: chrome.runtime.MessageSender): string | undefined {
  if (typeof sender.url !== 'string') return undefined;
  try {
    return new URL(sender.url).hostname;
  } catch {
    return undefined;
  }
}

function isSupportedContentSender(
  sender: chrome.runtime.MessageSender,
  request: ProtectPromptRequest,
): boolean {
  if (sender.id !== chrome.runtime.id) return false;
  if (!sender.tab) return false;
  const hostname = hostnameFromSender(sender);
  if (!hostname) return false;
  const site = matchSite(hostname);
  if (!site || site.id !== request.siteId) return false;
  return true;
}

function defaultDeps(): ProtectPipelineDeps {
  return {
    loadSettings,
    detectRegex: detectPiiRegex,
    requestModel: requestModelDetection,
    recordLedger: async (increments) => {
      await recordLedgerIncrements(increments);
    },
    now: () => Date.now(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

export function registerProtectHandler(deps: ProtectPipelineDeps = defaultDeps()): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!looksLikeProtectPrompt(message)) return false;

    const requestId = requestIdFromMessage(message);

    const respond = (response: ProtectPromptResponse): void => {
      sendResponse(response);
    };

    if (!isRecord(message)) {
      respond(failure(requestId, 'invalid-request'));
      return true;
    }

    if (message.v !== PROTOCOL_VERSION) {
      respond(failure(requestId, 'protocol-version'));
      return true;
    }

    if (!isProtectPromptRequest(message)) {
      respond(failure(requestId, 'invalid-request'));
      return true;
    }

    if (!isSupportedContentSender(sender, message)) {
      respond(failure(message.requestId, 'unsupported-sender'));
      return true;
    }

    void runProtectPipeline(message, deps)
      .then(respond)
      .catch(() => {
        respond(failure(message.requestId, 'internal'));
      });

    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}