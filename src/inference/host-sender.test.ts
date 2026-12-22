import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isInferenceHostSender } from './host-sender';

beforeEach(() => {
  vi.stubGlobal('chrome', { runtime: { id: 'ext' } });
});

describe('isInferenceHostSender', () => {
  it('accepts service worker and extension pages', () => {
    expect(isInferenceHostSender({ id: 'ext' } as chrome.runtime.MessageSender)).toBe(true);
    expect(isInferenceHostSender({ id: 'ext', tab: undefined } as chrome.runtime.MessageSender)).toBe(
      true,
    );
  });

  it('rejects foreign extensions and content scripts', () => {
    expect(isInferenceHostSender({ id: 'other' } as chrome.runtime.MessageSender)).toBe(false);
    expect(isInferenceHostSender({ id: 'ext', tab: { id: 1 } } as chrome.runtime.MessageSender)).toBe(
      false,
    );
  });
});