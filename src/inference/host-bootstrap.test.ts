import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INFERENCE_HOST_TARGET,
  InferenceMessageType,
  type HostPingRequest,
} from './messages';

let listener: (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (value: unknown) => void,
) => boolean | undefined;

beforeEach(() => {
  listener = undefined as never;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext',
      onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
    },
  });
});

describe('registerInferenceHost bootstrap', () => {
  it('answers HOST_PING before heavy handlers load', async () => {
    vi.resetModules();
    const { registerInferenceHost } = await import('./host-bootstrap');
    registerInferenceHost();
    const respond = vi.fn();
    const ping: HostPingRequest = {
      target: INFERENCE_HOST_TARGET,
      type: InferenceMessageType.HOST_PING,
    };
    expect(listener(ping, { id: 'ext' }, respond)).toBe(true);
    expect(respond).toHaveBeenCalledWith({
      ok: true,
      type: InferenceMessageType.HOST_PONG,
    });
  });

  it('ignores content-script senders', async () => {
    vi.resetModules();
    const { registerInferenceHost } = await import('./host-bootstrap');
    registerInferenceHost();
    const respond = vi.fn();
    expect(
      listener(
        { target: INFERENCE_HOST_TARGET, type: InferenceMessageType.HOST_PING },
        { id: 'ext', tab: { id: 1 } } as chrome.runtime.MessageSender,
        respond,
      ),
    ).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });
});