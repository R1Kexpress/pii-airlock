import { afterEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_SITE } from '../sites/config';
import { findSendButton, isSendKey, matchSendClick, triggerSend, type SendTriggerEnv } from './send-trigger';

const send = GEMINI_SITE.send;

afterEach(() => {
  document.body.innerHTML = '';
});

function click(target: Element): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
  vi.spyOn(event, 'composedPath').mockReturnValue(pathOf(target));
  return event;
}

function pathOf(el: Element): EventTarget[] {
  const out: EventTarget[] = [];
  let cur: Node | null = el;
  while (cur) {
    out.push(cur);
    cur = cur.parentNode instanceof ShadowRoot ? cur.parentNode.host : cur.parentNode;
  }
  return out;
}

function key(init: KeyboardEventInit, target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init });
  vi.spyOn(event, 'composedPath').mockReturnValue(pathOf(target));
  return event;
}

const env = (overrides: Partial<SendTriggerEnv> = {}): SendTriggerEnv => ({
  sleep: () => Promise.resolve(),
  enableWaitMs: 200,
  wrap: (d) => d(),
  ...overrides,
});

describe('matchSendClick', () => {
  it('matches the button or an element inside it by selector', () => {
    document.body.innerHTML = '<button aria-label="Send message"><span id="icon">i</span></button>';
    const icon = document.getElementById('icon')!;
    expect(matchSendClick(click(icon), send)?.tagName).toBe('BUTTON');
  });

  it('falls back to aria-label hints on buttons only', () => {
    document.body.innerHTML =
      '<div aria-label="Resend"><button id="b" aria-label="Submit now, send it">x</button></div>';
    expect(matchSendClick(click(document.getElementById('b')!), send)).toBeDefined();
    document.body.innerHTML = '<div id="d" aria-label="send">x</div>';
    expect(matchSendClick(click(document.getElementById('d')!), send)).toBeUndefined();
  });

  it('ignores unrelated clicks', () => {
    document.body.innerHTML = '<button aria-label="Copy">x</button>';
    expect(matchSendClick(click(document.querySelector('button')!), send)).toBeUndefined();
  });

  it('sees through open shadow roots via the composed path', () => {
    document.body.innerHTML = '<chat-app></chat-app>';
    const shadow = document.querySelector('chat-app')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button aria-label="Send message"><b id="in">x</b></button>';
    const inner = shadow.getElementById('in')!;
    expect(matchSendClick(click(inner), send)).toBeDefined();
  });
});

describe('isSendKey', () => {
  const input = (): HTMLElement => {
    document.body.innerHTML = '<div id="ed" contenteditable="true"></div>';
    return document.getElementById('ed')!;
  };

  it('accepts plain Enter inside the input', () => {
    const el = input();
    expect(isSendKey(key({ key: 'Enter' }, el), send, el)).toBe(true);
  });

  it('rejects Shift+Enter, other keys, IME composition and keyCode 229', () => {
    const el = input();
    expect(isSendKey(key({ key: 'Enter', shiftKey: true }, el), send, el)).toBe(false);
    expect(isSendKey(key({ key: 'a' }, el), send, el)).toBe(false);
    expect(isSendKey(key({ key: 'Enter', isComposing: true }, el), send, el)).toBe(false);
    expect(isSendKey(key({ key: 'Enter', keyCode: 229 }, el), send, el)).toBe(false);
  });

  it('rejects Enter outside the input and when the input is unknown', () => {
    const el = input();
    document.body.insertAdjacentHTML('beforeend', '<input id="other">');
    const other = document.getElementById('other')!;
    expect(isSendKey(key({ key: 'Enter' }, other), send, el)).toBe(false);
    expect(isSendKey(key({ key: 'Enter' }, el), send, undefined)).toBe(false);
  });

  it('respects enterSubmits=false', () => {
    const el = input();
    expect(isSendKey(key({ key: 'Enter' }, el), { ...send, enterSubmits: false }, el)).toBe(false);
  });
});

describe('triggerSend', () => {
  it('clicks the enabled send button under the bypass wrapper', async () => {
    document.body.innerHTML = '<button aria-label="Send message"></button>';
    const button = document.querySelector('button')!;
    const order: string[] = [];
    button.addEventListener('click', () => order.push('click'));
    const result = await triggerSend(document, send, undefined, env({ wrap: (d) => (order.push('wrap'), d()) }));
    expect(result).toEqual({ ok: true, via: 'click' });
    expect(order).toEqual(['wrap', 'click']);
  });

  it('waits for a disabled button to become enabled', async () => {
    document.body.innerHTML = '<button aria-label="Send message" disabled></button>';
    const button = document.querySelector('button')!;
    let clicked = false;
    button.addEventListener('click', () => (clicked = true));
    let slept = 0;
    const result = await triggerSend(
      document,
      send,
      undefined,
      env({
        sleep: () => {
          slept += 1;
          if (slept === 2) button.removeAttribute('disabled');
          return Promise.resolve();
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(clicked).toBe(true);
  });

  it('falls back to Enter on the input when the button never enables', async () => {
    document.body.innerHTML =
      '<button aria-label="Send message" disabled></button><div id="ed" contenteditable="true"></div>';
    const ed = document.getElementById('ed')!;
    const keys: string[] = [];
    ed.addEventListener('keydown', (e) => keys.push(e.key));
    const result = await triggerSend(document, send, ed, env());
    expect(result).toEqual({ ok: true, via: 'enter' });
    expect(keys).toEqual(['Enter']);
  });

  it('reports send-not-found without button or input', async () => {
    document.body.innerHTML = '<div></div>';
    expect(await triggerSend(document, send, undefined, env())).toEqual({ ok: false, reason: 'send-not-found' });
  });

  it('finds the button through :has() or skips it safely when unsupported', () => {
    document.body.innerHTML = '<button><mat-icon fonticon="send"></mat-icon></button>';
    expect(() => findSendButton(document, send)).not.toThrow();
  });
});
