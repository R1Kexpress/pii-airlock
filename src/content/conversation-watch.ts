/**
 * Signals that end the life of the conversation vault: the user moving to another conversation,
 * and the extension being switched off (master toggle or the remote kill switch, both of which
 * end up as `enabled: false` in the stored settings). Page unload is handled by the caller via
 * `pagehide`.
 */

import { SETTINGS_STORAGE_KEY } from '../settings/storage';

/** Path without a trailing slash. Query and hash do not identify a conversation. */
export function conversationKey(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : '';
}

/**
 * A new chat gets its id after the first send (`/app` -> `/app/abc123`). That is the same
 * conversation growing a longer path, not a navigation away, so it must not clear the vault.
 * Everything else that changes the path (another chat, back to a new chat) does.
 */
export function isSameConversation(previousKey: string, nextKey: string): boolean {
  return previousKey === nextKey || nextKey.startsWith(`${previousKey}/`);
}

interface NavigationLike {
  addEventListener(type: 'currententrychange', listener: () => void): void;
  removeEventListener(type: 'currententrychange', listener: () => void): void;
}

/**
 * Calls `onChange` when the page moves to a different conversation. SPAs change the URL without
 * a page load, and the History API calls made by the page are invisible to a content script, so
 * this combines the Navigation API (where present), `popstate` and a cheap URL poll.
 */
export function watchConversation(win: Window, onChange: () => void, pollMs = 1000): () => void {
  let key = conversationKey(win.location.pathname);
  const check = (): void => {
    const next = conversationKey(win.location.pathname);
    if (next === key) return;
    const same = isSameConversation(key, next);
    key = next;
    if (!same) onChange();
  };
  const navigation = (win as unknown as { navigation?: NavigationLike }).navigation;
  navigation?.addEventListener('currententrychange', check);
  win.addEventListener('popstate', check);
  win.addEventListener('hashchange', check);
  const timer = win.setInterval(check, pollMs);
  return () => {
    navigation?.removeEventListener('currententrychange', check);
    win.removeEventListener('popstate', check);
    win.removeEventListener('hashchange', check);
    win.clearInterval(timer);
  };
}

interface StorageChangeLike {
  newValue?: unknown;
}

interface StorageApi {
  onChanged?: {
    addListener(listener: (changes: Record<string, StorageChangeLike>) => void): void;
    removeListener(listener: (changes: Record<string, StorageChangeLike>) => void): void;
  };
}

/** Calls `onDisabled` whenever the stored settings are saved with `enabled: false`. */
export function watchEnabledSetting(
  onDisabled: () => void,
  storage: StorageApi | undefined = (globalThis as { chrome?: { storage?: StorageApi } }).chrome?.storage,
): () => void {
  const onChanged = storage?.onChanged;
  if (!onChanged) return () => {};
  const listener = (changes: Record<string, StorageChangeLike>): void => {
    const value = changes[SETTINGS_STORAGE_KEY]?.newValue;
    if (typeof value === 'object' && value !== null && (value as { enabled?: unknown }).enabled === false) {
      onDisabled();
    }
  };
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
}
