import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_STORAGE_KEY } from '../settings/storage';
import {
  conversationKey,
  isSameConversation,
  watchConversation,
  watchEnabledSetting,
} from './conversation-watch';

describe('conversation identity', () => {
  it('ignores trailing slashes', () => {
    expect(conversationKey('/app/abc/')).toBe('/app/abc');
    expect(conversationKey('/')).toBe('');
  });

  it('treats a new chat receiving its id as the same conversation', () => {
    expect(isSameConversation('/app', '/app/abc')).toBe(true);
    expect(isSameConversation('/u/1/app', '/u/1/app/abc')).toBe(true);
    expect(isSameConversation('', '/chat/abc')).toBe(true);
  });

  it('treats other chats, and going back to a new chat, as a different conversation', () => {
    expect(isSameConversation('/app/abc', '/app/def')).toBe(false);
    expect(isSameConversation('/app/abc', '/app')).toBe(false);
    expect(isSameConversation('/app/ab', '/app/abc')).toBe(false);
  });
});

describe('watchConversation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/app');
  });
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState({}, '', '/');
  });

  it('fires for another conversation but not when the first send adds the chat id', () => {
    const onChange = vi.fn();
    const stop = watchConversation(window, onChange, 100);

    window.history.pushState({}, '', '/app/abc');
    vi.advanceTimersByTime(150);
    expect(onChange).not.toHaveBeenCalled();

    window.history.pushState({}, '', '/app/def');
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(1);

    window.history.pushState({}, '', '/app');
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(2);

    stop();
    window.history.pushState({}, '', '/app/zzz');
    vi.advanceTimersByTime(500);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('ignores query and hash changes', () => {
    const onChange = vi.fn();
    const stop = watchConversation(window, onChange, 100);
    window.history.pushState({}, '', '/app?x=1#top');
    vi.advanceTimersByTime(250);
    expect(onChange).not.toHaveBeenCalled();
    stop();
  });
});

describe('watchEnabledSetting', () => {
  function fakeStorage() {
    const listeners = new Set<(changes: Record<string, { newValue?: unknown }>) => void>();
    return {
      onChanged: {
        addListener: (l: (changes: Record<string, { newValue?: unknown }>) => void) => listeners.add(l),
        removeListener: (l: (changes: Record<string, { newValue?: unknown }>) => void) => listeners.delete(l),
      },
      fire: (changes: Record<string, { newValue?: unknown }>) => listeners.forEach((l) => l(changes)),
      listeners,
    };
  }

  it('fires only when the stored settings are saved with enabled: false', () => {
    const storage = fakeStorage();
    const onDisabled = vi.fn();
    const stop = watchEnabledSetting(onDisabled, storage);

    storage.fire({ other_key: { newValue: { enabled: false } } });
    storage.fire({ [SETTINGS_STORAGE_KEY]: { newValue: { enabled: true } } });
    storage.fire({ [SETTINGS_STORAGE_KEY]: { newValue: undefined } });
    expect(onDisabled).not.toHaveBeenCalled();

    storage.fire({ [SETTINGS_STORAGE_KEY]: { newValue: { enabled: false } } });
    expect(onDisabled).toHaveBeenCalledTimes(1);

    stop();
    expect(storage.listeners.size).toBe(0);
  });

  it('is a no-op without a storage API', () => {
    expect(() => watchEnabledSetting(() => undefined, undefined)()).not.toThrow();
  });
});
