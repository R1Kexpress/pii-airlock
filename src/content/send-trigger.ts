/**
 * Recognises "the user is sending" events and re-triggers a send after the prompt was protected.
 * Selectors and key rules come from `SendConfig` in `src/sites/config.ts`.
 */

import type { SendConfig } from '../sites/config';
import { findAllDeep, isVisible } from './dom-utils';

function pathElements(event: Event): Element[] {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const nodes = path.length > 0 ? path : event.target ? [event.target] : [];
  const out: Element[] = [];
  for (const node of nodes) {
    if (node instanceof Element) out.push(node);
  }
  return out;
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function labelHintMatches(el: Element, hints: readonly string[]): boolean {
  const isButtonLike = el.tagName === 'BUTTON' || el.getAttribute('role') === 'button';
  if (!isButtonLike) return false;
  const label = (el.getAttribute('aria-label') ?? '').toLowerCase();
  return label !== '' && hints.some((hint) => label.includes(hint.toLowerCase()));
}

/** The send control a click event landed on (or inside), if any. */
export function matchSendClick(event: Event, config: SendConfig): Element | undefined {
  const elements = pathElements(event);
  for (const el of elements) {
    if (config.buttonSelectors.some((s) => safeMatches(el, s))) return el;
  }
  for (const el of elements) {
    if (labelHintMatches(el, config.buttonLabelHints)) return el;
  }
  return undefined;
}

/** True for a plain Enter (no blocked modifier, not an IME confirmation) inside `input`. */
export function isSendKey(event: KeyboardEvent, config: SendConfig, input: Element | undefined): boolean {
  if (!config.enterSubmits || !input) return false;
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return false;
  if (config.blockedModifiers.some((m) => event[m])) return false;
  return pathElements(event).includes(input);
}

export function findSendButton(root: Document | ShadowRoot, config: SendConfig): HTMLElement | undefined {
  const matches = findAllDeep(root, config.buttonSelectors, isVisible);
  return matches[0] as HTMLElement | undefined;
}

function isEnabled(button: HTMLElement): boolean {
  return (
    !(button as HTMLButtonElement).disabled &&
    button.getAttribute('aria-disabled') !== 'true' &&
    !button.hasAttribute('disabled')
  );
}

export type SendTriggerResult =
  | { ok: true; via: 'click' | 'enter' }
  | { ok: false; reason: 'send-not-found' | 'send-failed' };

export interface SendTriggerEnv {
  /** Wait between checks while the site enables its send button after our write. */
  sleep: (ms: number) => Promise<void>;
  /** Max time to wait for the button to become enabled. */
  enableWaitMs: number;
  /** Runs a synchronous dispatch with the caller's intercept bypass active. */
  wrap: (dispatch: () => void) => void;
}

export const DEFAULT_SEND_ENV: SendTriggerEnv = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  enableWaitMs: 800,
  wrap: (dispatch) => dispatch(),
};

/**
 * Clicks the send button, falling back to an Enter keydown on `input`. The caller must have set
 * its bypass flag first so that its own capture listeners let these events through. Events are
 * untrusted (`isTrusted === false`); whether the site honours them is UNVERIFIED, so callers must
 * confirm the send took effect.
 */
export async function triggerSend(
  root: Document | ShadowRoot,
  config: SendConfig,
  input: HTMLElement | undefined,
  env: SendTriggerEnv = DEFAULT_SEND_ENV,
): Promise<SendTriggerResult> {
  let button = findSendButton(root, config);
  const deadline = env.enableWaitMs;
  let waited = 0;
  while (button && !isEnabled(button) && waited < deadline) {
    await env.sleep(50);
    waited += 50;
    button = findSendButton(root, config) ?? button;
  }
  if (button && isEnabled(button)) {
    env.wrap(() => button.click());
    return { ok: true, via: 'click' };
  }
  if (input && config.enterSubmits) {
    const init: KeyboardEventInit = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    env.wrap(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', init));
      input.dispatchEvent(new KeyboardEvent('keypress', init));
      input.dispatchEvent(new KeyboardEvent('keyup', init));
    });
    return { ok: true, via: 'enter' };
  }
  return { ok: false, reason: button ? 'send-failed' : 'send-not-found' };
}
