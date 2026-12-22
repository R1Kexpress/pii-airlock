import { MessageType } from '../messaging/types';
import type { ProtectPromptRequest } from '../protocol/messages';

/** Sends the request to the service worker. Rejects when the worker cannot be reached. */
export function sendProtectRequest(request: ProtectPromptRequest): Promise<unknown> {
  try {
    return chrome.runtime.sendMessage(request);
  } catch {
    return Promise.reject(new Error('sw-unreachable'));
  }
}

export function pingBackground(): void {
  try {
    void chrome.runtime
      .sendMessage({ type: MessageType.PING })
      .then(() => undefined)
      .catch(() => undefined);
  } catch {
    // Extension context invalidated (extension reloaded): nothing to do.
  }
}
