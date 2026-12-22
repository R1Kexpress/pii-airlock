/**
 * Messages to the inference host must only be handled in extension-owned contexts (service worker,
 * offscreen document, options/diagnostics). Content scripts set `sender.tab`.
 */
export function isInferenceHostSender(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && sender.tab === undefined;
}