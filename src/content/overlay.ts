/**
 * In-page UI: preview dialog, "could not check" dialog and toasts. Everything is rendered inside
 * a closed shadow root on a dedicated host element, so page scripts cannot reach the preview
 * (which shows the raw prompt) with `querySelector`. Stylesheets are injected into the root.
 *
 * Builds made with `VITE_AIRLOCK_OPEN_SHADOW=1` use an open root so Playwright can pierce it;
 * never ship such a build.
 */

import type { DetectionSpan } from '../detection/types';
import { createPreviewPanel, defaultRedactMap } from '../preview/preview-panel';
import previewCss from '../preview/preview-panel.css?inline';
import themeCss from '../ui/theme.css?inline';
import overlayCss from './overlay.css?inline';
import { describeUncheckedCode } from './status-notices';
import type {
  NoticeRequest,
  PreviewDecision,
  TurnUi,
  UncheckedChoice,
  UncheckedContext,
} from './turn-controller';

export interface Overlay extends TurnUi {
  destroy(): void;
}

const TOAST_MS: Record<NoticeRequest['level'], number> = { info: 4000, warn: 9000, error: 15000 };

interface OpenDialog {
  close(): void;
}

function openShadowRequested(): boolean {
  const env = import.meta.env as unknown as Record<string, string | undefined>;
  return env.VITE_AIRLOCK_OPEN_SHADOW === '1';
}

export function createOverlay(doc: Document = document): Overlay {
  let host: HTMLElement | undefined;
  let layer: HTMLElement | undefined;
  let toasts: HTMLElement | undefined;
  let dialog: OpenDialog | undefined;

  const ensureMounted = (): { layer: HTMLElement; toasts: HTMLElement } => {
    if (host && layer && toasts && host.isConnected) return { layer, toasts };
    host?.remove();
    host = doc.createElement('div');
    host.setAttribute('data-airlock-overlay', '');
    const root = host.attachShadow({ mode: openShadowRequested() ? 'open' : 'closed' });
    const style = doc.createElement('style');
    style.textContent = `${themeCss.replaceAll(':root', ':host')}\n${previewCss}\n${overlayCss}`;
    layer = doc.createElement('div');
    layer.className = 'airlock-layer';
    toasts = doc.createElement('div');
    toasts.className = 'airlock-toasts';
    toasts.setAttribute('role', 'status');
    toasts.setAttribute('aria-live', 'polite');
    layer.append(toasts);
    root.append(style, layer);
    (doc.body ?? doc.documentElement).append(host);
    return { layer, toasts };
  };

  const closeDialog = (): void => {
    dialog?.close();
    dialog = undefined;
  };

  const openDialog = (
    build: (content: HTMLElement, done: () => void) => void,
    onClose: () => void,
  ): void => {
    closeDialog();
    const { layer: l } = ensureMounted();
    const backdrop = doc.createElement('div');
    backdrop.className = 'airlock-backdrop';
    const box = doc.createElement('div');
    box.className = 'airlock-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.tabIndex = -1;
    backdrop.append(box);
    l.append(backdrop);
    let closed = false;
    const handle: OpenDialog = {
      close() {
        if (closed) return;
        closed = true;
        backdrop.remove();
        onClose();
      },
    };
    dialog = handle;
    build(box, () => {
      if (dialog === handle) dialog = undefined;
      handle.close();
    });
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        handle.close();
      }
    });
    (box.querySelector('button.primary, button') as HTMLElement | null)?.focus();
  };

  return {
    preview({ text, spans }: { text: string; spans: DetectionSpan[] }): Promise<PreviewDecision> {
      return new Promise<PreviewDecision>((resolve) => {
        const redactByIndex = defaultRedactMap(spans);
        let settled = false;
        const settle = (decision: PreviewDecision, done?: () => void): void => {
          if (settled) return;
          settled = true;
          resolve(decision);
          done?.();
        };
        openDialog(
          (box, done) => {
            createPreviewPanel(box, {
              text,
              spans,
              redactByIndex,
              onRedactChange: (index, redact) => {
                redactByIndex[index] = redact;
              },
              onSendProtected: () => settle({ kind: 'protect', redactByIndex: { ...redactByIndex } }, done),
              onSendOriginal: () => settle({ kind: 'send-original' }, done),
              onCancel: () => settle({ kind: 'cancel' }, done),
            });
          },
          () => settle({ kind: 'cancel' }),
        );
      });
    },

    askUnchecked(ctx: UncheckedContext): Promise<UncheckedChoice> {
      return new Promise<UncheckedChoice>((resolve) => {
        let settled = false;
        const settle = (choice: UncheckedChoice, done?: () => void): void => {
          if (settled) return;
          settled = true;
          resolve(choice);
          done?.();
        };
        openDialog(
          (box, done) => {
            const wrap = doc.createElement('div');
            wrap.className = 'airlock-ask';
            const title = doc.createElement('h2');
            title.textContent = 'Airlock could not protect this prompt';
            const body = doc.createElement('p');
            body.textContent = `${describeUncheckedCode(ctx.code)} ${
              ctx.canSendUnprotected
                ? 'You can cancel and edit it, or send it exactly as written, unprotected.'
                : 'The message box no longer holds your original prompt, so it was not sent. Check it before sending.'
            }`;
            const actions = doc.createElement('div');
            actions.className = 'preview-actions';
            const cancel = doc.createElement('button');
            cancel.type = 'button';
            cancel.className = 'btn primary';
            cancel.textContent = 'Cancel';
            cancel.addEventListener('click', () => settle('cancel', done));
            actions.append(cancel);
            if (ctx.canSendUnprotected) {
              const send = doc.createElement('button');
              send.type = 'button';
              send.className = 'btn danger';
              send.dataset.action = 'send-unprotected';
              send.textContent = 'Send unprotected';
              send.addEventListener('click', () => settle('send-unprotected', done));
              actions.append(send);
            }
            wrap.append(title, body, actions);
            box.append(wrap);
          },
          () => settle('cancel'),
        );
      });
    },

    notice({ level, text }: NoticeRequest): void {
      const { toasts: t } = ensureMounted();
      const toast = doc.createElement('div');
      toast.className = 'airlock-toast';
      toast.dataset.level = level;
      const label = doc.createElement('span');
      label.textContent = text;
      const close = doc.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '\u00d7';
      const remove = (): void => toast.remove();
      close.addEventListener('click', remove);
      toast.append(label, close);
      t.append(toast);
      setTimeout(remove, TOAST_MS[level]);
    },

    dismissAll(): void {
      closeDialog();
      toasts?.replaceChildren();
    },

    destroy(): void {
      closeDialog();
      host?.remove();
      host = layer = toasts = undefined;
    },
  };
}
