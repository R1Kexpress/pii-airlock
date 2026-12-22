/**
 * Wires the content-script modules together for one site. Kept out of `content-script.ts` so
 * tests can start and stop it without the entry's side effects.
 */

import { detectPiiRegex } from '../detection/regex';
import { createStatusBus, type AirlockStatusEvent } from '../protocol/events';
import type { SiteConfig } from '../sites/config';
import { createInputAdapter } from './input-adapter';
import { createInterceptor } from './intercept';
import { sendProtectRequest } from './messaging';
import { createOverlay, type Overlay } from './overlay';
import { createResponseObserver } from './response-observer';
import { DEFAULT_SEND_ENV, triggerSend } from './send-trigger';
import { describeStatusEvent } from './status-notices';
import { createTurnController, type TurnController, type TurnUi } from './turn-controller';

export interface AirlockHandle {
  controller: TurnController;
  stop(): void;
}

export interface StartOptions {
  ui?: TurnUi & { destroy?: () => void };
  log?: boolean;
}

/** Static, non-sensitive diagnostics: enum/count fields of status events only. */
function logEvent(event: AirlockStatusEvent): void {
  switch (event.kind) {
    case 'phase':
      console.debug('[airlock] phase', event.phase);
      break;
    case 'degraded':
      console.debug('[airlock] degraded', event.reason);
      break;
    case 'bypassed':
      console.debug('[airlock] bypassed', event.reason);
      break;
    case 'error':
      console.warn('[airlock] error', event.code, event.unchecked ? 'unchecked' : 'checked');
      break;
    case 'protected':
      console.debug('[airlock] protected', event.replaced);
      break;
    case 'restored':
      console.debug('[airlock] restored', event.tokensRestored);
      break;
    default:
      console.debug('[airlock]', event.kind);
  }
}

export function startAirlock(site: SiteConfig, options: StartOptions = {}): AirlockHandle {
  const bus = createStatusBus();
  const ui: TurnUi & { destroy?: () => void } = options.ui ?? (createOverlay() as Overlay);
  bus.subscribe((event) => {
    const notice = describeStatusEvent(event);
    if (notice) ui.notice(notice);
  });
  if (options.log !== false) {
    bus.subscribe(logEvent);
    if (!site.selectorsVerified) {
      console.warn(`[airlock] selectors for ${site.id} are UNVERIFIED; see docs/ARCHITECTURE-interception.md`);
    }
  }

  const rawInput = createInputAdapter(site.input);
  const input: typeof rawInput = {
    ...rawInput,
    async write(text) {
      const result = await rawInput.write(text);
      if (options.log !== false) {
        const matched = rawInput.resolve()?.strategyIndex;
        console.debug(
          '[airlock] input write',
          result.ok ? `ok via ${result.strategy}` : `failed (${result.reason})`,
          `input selector #${matched ?? 'none'}`,
        );
      }
      return result;
    },
  };
  const interceptor = createInterceptor({
    site,
    input,
    controller: { onSendIntent: () => controller.onSendIntent() },
  });

  const controller = createTurnController({
    site,
    input,
    sendProtect: sendProtectRequest,
    detectLocal: detectPiiRegex,
    triggerSend: () =>
      triggerSend(document, site.send, input.resolve()?.element, {
        ...DEFAULT_SEND_ENV,
        wrap: (dispatch) => interceptor.bypassWhile(dispatch),
      }),
    createObserver: (vault, callbacks) => createResponseObserver({ site, vault, callbacks }),
    emit: bus.emit,
    ui,
  });

  const onPageHide = (): void => controller.abort();
  interceptor.install();
  window.addEventListener('pagehide', onPageHide);

  return {
    controller,
    stop() {
      interceptor.uninstall();
      window.removeEventListener('pagehide', onPageHide);
      controller.abort();
      ui.destroy?.();
    },
  };
}
