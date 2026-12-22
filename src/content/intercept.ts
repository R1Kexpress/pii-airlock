/**
 * Capture-phase interception of the send click and Enter key. The decision (swallow or pass) is
 * made synchronously by the turn controller; swallowed events never reach the site's handlers.
 * Events we dispatch ourselves (re-send after protection) run under `bypassWhile` and pass.
 */

import type { SiteConfig } from '../sites/config';
import type { InputAdapter } from './input-adapter';
import { isSendKey, matchSendClick } from './send-trigger';
import type { TurnController } from './turn-controller';

export interface Interceptor {
  install(): void;
  uninstall(): void;
  /** Runs `dispatch` synchronously with interception disabled (our own send events). */
  bypassWhile(dispatch: () => void): void;
}

export interface InterceptDeps {
  site: SiteConfig;
  controller: Pick<TurnController, 'onSendIntent'>;
  input: Pick<InputAdapter, 'resolve'>;
  target?: Window;
}

const OVERLAY_ATTR = 'data-airlock-overlay';

function fromOverlay(event: Event): boolean {
  return event
    .composedPath()
    .some((node) => node instanceof Element && node.hasAttribute(OVERLAY_ATTR));
}

export function createInterceptor(deps: InterceptDeps): Interceptor {
  const target = deps.target ?? window;
  let bypass = 0;

  const swallowIfNeeded = (event: Event): void => {
    if (deps.controller.onSendIntent() === 'swallow') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  const onClick = (event: Event): void => {
    if (bypass > 0 || fromOverlay(event)) return;
    if (!matchSendClick(event, deps.site.send)) return;
    swallowIfNeeded(event);
  };

  const onKeyDown = (event: Event): void => {
    if (bypass > 0 || fromOverlay(event)) return;
    const input = deps.input.resolve()?.element;
    if (!isSendKey(event as KeyboardEvent, deps.site.send, input)) return;
    swallowIfNeeded(event);
  };

  return {
    install() {
      target.addEventListener('click', onClick, { capture: true });
      target.addEventListener('keydown', onKeyDown, { capture: true });
    },
    uninstall() {
      target.removeEventListener('click', onClick, { capture: true });
      target.removeEventListener('keydown', onKeyDown, { capture: true });
    },
    bypassWhile(dispatch) {
      bypass += 1;
      try {
        dispatch();
      } finally {
        bypass -= 1;
      }
    },
  };
}
