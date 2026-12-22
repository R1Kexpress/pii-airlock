/**
 * One user send = one turn; the vault belongs to the conversation (architecture doc sections 2
 * and 4, decision O1), not to the turn.
 *
 * The controller is the state machine over `TURN_PHASES`. It borrows the conversation's vault
 * from the `ConversationSession`, asks the service worker for detection spans (falling back to local regex), shows the preview, rewrites the input
 * with verified read-back, re-triggers the send and hands the response DOM to the observer.
 *
 * Privacy: prompt text lives only in local variables of one turn. Nothing here logs, persists or
 * emits it: status events carry counts, enums and static codes. The session ledger is recorded by
 * the service worker when it detects spans; the content script must NOT also record it.
 */

import type { DetectionSpan } from '../detection/types';
import {
  TIMEOUTS,
  buildProtectRequest,
  contentHardTimeoutMs,
  isProtectPromptResponse,
  sanitizeSpans,
  type ProtectPromptSuccess,
} from '../protocol/messages';
import type { AirlockErrorCode } from '../protocol/errors';
import {
  canTransition,
  type AirlockStatusEvent,
  type BypassReason,
  type DegradedReason,
  type TurnPhase,
} from '../protocol/events';
import { applyProtection, keepFromDecisions } from '../protocol/protect';
import type { SiteConfig } from '../sites/config';
import type { PlaceholderVault } from '../vault/vault';
import {
  createConversationSession,
  type ClearReason,
  type ConversationSession,
  type TurnScope,
} from './conversation-session';
import type { MessageEpoch } from './message-epoch';
import { sameInputText, type InputAdapter } from './input-adapter';
import type { ResponseObserver, ResponseObserverCallbacks } from './response-observer';
import type { SendTriggerResult } from './send-trigger';

export type PreviewDecision =
  | { kind: 'protect'; redactByIndex: Record<number, boolean> }
  | { kind: 'send-original' }
  | { kind: 'cancel' };

export type UncheckedChoice = 'send-unprotected' | 'cancel';

export interface UncheckedContext {
  /** Why the prompt could not be protected. Static code only. */
  code: AirlockErrorCode;
  /** False when the input no longer holds the original prompt (only Cancel is safe). */
  canSendUnprotected: boolean;
}

export interface NoticeRequest {
  level: 'info' | 'warn' | 'error';
  text: string;
}

/** User-facing side of a turn. Implemented by the overlay; faked in tests. */
export interface TurnUi {
  preview(ctx: { text: string; spans: DetectionSpan[] }): Promise<PreviewDecision>;
  askUnchecked(ctx: UncheckedContext): Promise<UncheckedChoice>;
  notice(notice: NoticeRequest): void;
  /** Closes any open dialog; pending promises resolve as cancel. */
  dismissAll(): void;
}

export interface TurnControllerDeps {
  site: SiteConfig;
  input: Pick<InputAdapter, 'resolve' | 'read' | 'write' | 'focus'>;
  /** Sends the request to the service worker. Resolves with the raw reply or rejects. */
  sendProtect: (request: ReturnType<typeof buildProtectRequest>) => Promise<unknown>;
  detectLocal: (text: string) => DetectionSpan[];
  /** Re-triggers the site's send. The wiring sets the intercept bypass flag around it. */
  triggerSend: () => Promise<SendTriggerResult>;
  createObserver: (
    vault: PlaceholderVault,
    callbacks: ResponseObserverCallbacks,
    epoch: MessageEpoch | undefined,
  ) => ResponseObserver;
  /** The conversation's vault holder. A private one is created when omitted (tests). */
  session?: ConversationSession;
  emit: (event: AirlockStatusEvent) => void;
  ui: TurnUi;
  makeId?: () => string;
  /** Hard wait for the service worker reply. Defaults to `contentHardTimeoutMs`. */
  hardTimeoutMs?: number;
  /** How long to wait for evidence that a programmatic send took effect. */
  sendConfirmMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type SendIntent = 'swallow' | 'pass';

export interface TurnController {
  readonly phase: TurnPhase;
  readonly busy: boolean;
  /**
   * Called synchronously from the capture-phase listener when the user tries to send. `swallow`
   * means the caller must cancel the event; the controller then runs the turn asynchronously.
   */
  onSendIntent(): SendIntent;
  /** Page teardown: end the turn, stop restoring, clear the conversation vault, close dialogs. */
  abort(reason?: ClearReason): void;
}

interface Turn {
  id: string;
  aborted: boolean;
  restarts: number;
  scope?: TurnScope;
  /** True once the protected prompt was answered; its vault entries then belong to the conversation. */
  committed?: boolean;
  observer?: ResponseObserver;
  /** Set when the programmatic send failed and the user has to press send themselves. */
  manualSend?: { protectedText: string };
}

class Unchecked extends Error {
  constructor(readonly code: AirlockErrorCode) {
    super(code);
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function degradedReason(response: ProtectPromptSuccess): DegradedReason | undefined {
  if (!response.detection.degraded) return undefined;
  switch (response.detection.model) {
    case 'timeout':
      return 'model-timeout';
    case 'unavailable':
      return 'model-unavailable';
    default:
      return 'model-failed';
  }
}

/** Errors for which the local regex fallback is a sound answer (total failure is excluded). */
const TOTAL_FAILURE_CODES: ReadonlySet<AirlockErrorCode> = new Set(['detection-failed', 'bad-response']);

export function createTurnController(deps: TurnControllerDeps): TurnController {
  const makeId = deps.makeId ?? ((): string => globalThis.crypto.randomUUID());
  const sleep = deps.sleep ?? defaultSleep;
  const hardTimeoutMs = deps.hardTimeoutMs ?? contentHardTimeoutMs(TIMEOUTS.modelDefaultMs);
  const sendConfirmMs = deps.sendConfirmMs ?? 2000;

  const session = deps.session ?? createConversationSession({ site: deps.site });
  let phase: TurnPhase = 'idle';
  let current: Turn | undefined;
  let lastTurnId = '';
  /** Observer of the last answered turn; keeps restoring re-rendered answers until cleared. */
  let watcher: ResponseObserver | undefined;

  const emit = (turn: Turn, event: DistributiveOmit<AirlockStatusEvent, 'turnId'>): void => {
    deps.emit({ ...event, turnId: turn.id } as AirlockStatusEvent);
  };

  const setPhase = (turn: Turn, next: TurnPhase): void => {
    if (!canTransition(phase, next)) return;
    phase = next;
    emit(turn, { kind: 'phase', phase });
  };

  const disposeWatcher = (): void => {
    watcher?.dispose();
    watcher = undefined;
  };

  /** The prompt never made it out protected: forget the mappings this turn added. */
  const rollbackTurn = (turn: Turn): void => {
    turn.scope?.rollback();
    turn.scope?.release();
    turn.scope = undefined;
  };

  const endTurn = (turn: Turn, outcome: 'done' | 'failed'): void => {
    if (turn.observer) {
      turn.observer.dispose();
      turn.observer = undefined;
    }
    if (turn.committed) {
      turn.scope?.release();
      turn.scope = undefined;
    } else {
      rollbackTurn(turn);
    }
    if (phase !== 'idle') {
      if (phase !== 'done' && phase !== 'failed') {
        setPhase(turn, canTransition(phase, outcome) ? outcome : 'failed');
      }
      setPhase(turn, 'idle');
    }
    if (current === turn) current = undefined;
  };

  const isLive = (turn: Turn): boolean => !turn.aborted && current === turn;

  const sendOriginal = async (turn: Turn, reason: BypassReason, text: string): Promise<void> => {
    emit(turn, { kind: 'bypassed', reason });
    const result = await deps.triggerSend();
    if (!isLive(turn)) return;
    if (!result.ok || !(await confirmSendEffect(turn, text))) {
      deps.ui.notice({ level: 'error', text: 'Airlock could not send automatically. Press send again.' });
    }
  };

  const askUnchecked = async (turn: Turn, code: AirlockErrorCode, canSend: boolean): Promise<void> => {
    emit(turn, { kind: 'error', code, unchecked: true });
    const choice = await deps.ui.askUnchecked({ code, canSendUnprotected: canSend });
    if (!isLive(turn)) return;
    if (choice === 'send-unprotected' && canSend) {
      await sendOriginal(turn, 'user-sent-original', deps.input.read() ?? '');
      endTurn(turn, 'done');
      return;
    }
    deps.input.focus();
    endTurn(turn, 'failed');
  };

  const detect = async (
    turn: Turn,
    text: string,
  ): Promise<{ spans: DetectionSpan[]; disabled: boolean }> => {
    const request = buildProtectRequest({ siteId: deps.site.id, text });
    let reply: unknown;
    let workerCode: AirlockErrorCode | undefined;
    try {
      reply = await withTimeout(deps.sendProtect(request), hardTimeoutMs);
    } catch (error) {
      workerCode = error instanceof TimeoutError ? 'sw-timeout' : 'sw-unreachable';
    }
    if (!isLive(turn)) throw new Aborted();

    if (workerCode === undefined) {
      if (!isProtectPromptResponse(reply) || reply.requestId !== request.requestId) {
        throw new Unchecked('bad-response');
      }
      if (reply.ok) {
        if (reply.textLength !== text.length) throw new Unchecked('bad-response');
        const reason = degradedReason(reply);
        if (reason) emit(turn, { kind: 'degraded', reason });
        if (reply.outcome === 'disabled') return { spans: [], disabled: true };
        return { spans: sanitizeSpans(reply.spans, text.length), disabled: false };
      }
      if (TOTAL_FAILURE_CODES.has(reply.errorCode)) throw new Unchecked(reply.errorCode);
      workerCode = reply.errorCode;
    }

    // Worker failed for a non-total reason: the prompt can still be checked locally.
    emit(turn, { kind: 'degraded', reason: 'worker-unreachable' });
    let local: DetectionSpan[];
    try {
      local = deps.detectLocal(text);
    } catch {
      throw new Unchecked('detection-failed');
    }
    return { spans: sanitizeSpans(local, text.length), disabled: false };
  };

  const inputUnchanged = (text: string): boolean => {
    const now = deps.input.read();
    return now !== undefined && sameInputText(now, text);
  };

  const confirmSendEffect = async (turn: Turn, written: string): Promise<boolean> => {
    const step = 100;
    for (let waited = 0; waited <= sendConfirmMs; waited += step) {
      if (!isLive(turn)) return true;
      const now = deps.input.read();
      if (now !== undefined && !sameInputText(now, written)) return true;
      if (turn.observer?.hasResponse() || turn.observer?.isStreaming()) return true;
      await sleep(step);
    }
    return false;
  };

  /**
   * Gate before any write or send: the input must still hold the text that was checked. On a
   * mismatch the turn is restarted once with the new text; the second time it ends with a notice.
   * Returns true when the caller may continue.
   */
  const verifyInput = (turn: Turn, text: string): boolean => {
    if (inputUnchanged(text)) return true;
    rollbackTurn(turn);
    if (turn.restarts < 1) {
      const next: Turn = { id: makeId(), aborted: false, restarts: turn.restarts + 1 };
      endTurn(turn, 'done');
      current = next;
      void runTurn(next);
      return false;
    }
    emit(turn, { kind: 'error', code: 'input-changed', unchecked: false });
    deps.ui.notice({
      level: 'warn',
      text: 'The prompt changed while it was being checked. Press send again.',
    });
    endTurn(turn, 'failed');
    return false;
  };

  const protectAndSend = async (
    turn: Turn,
    text: string,
    spans: DetectionSpan[],
    redactByIndex: Record<number, boolean>,
  ): Promise<void> => {
    setPhase(turn, 'rewriting');
    turn.scope = session.beginTurn();
    const vault = session.vault;
    const keep = keepFromDecisions(spans, redactByIndex);
    const result = applyProtection(text, spans, vault, keep);

    if (!verifyInput(turn, text)) return;

    if (result.replaced === 0) {
      rollbackTurn(turn);
      setPhase(turn, 'done');
      await sendOriginal(turn, 'user-allowed-all', text);
      endTurn(turn, 'done');
      return;
    }

    const written = await deps.input.write(result.text);
    if (!isLive(turn)) return;
    if (!written.ok) {
      rollbackTurn(turn);
      // A failed strategy may have left partial or duplicated text; only offer to send the
      // original when the box verifiably holds it again.
      const restored = inputUnchanged(text) || (await deps.input.write(text)).ok;
      if (!isLive(turn)) return;
      await askUnchecked(turn, 'input-write-failed', restored);
      return;
    }

    emit(turn, { kind: 'protected', replaced: result.replaced, counts: result.counts });

    const callbacks: ResponseObserverCallbacks = {
      onFirstResponse: () => {
        if (isLive(turn)) setPhase(turn, 'streaming');
      },
      onEnd: ({ tokensRestored }) => {
        if (!isLive(turn)) return;
        setPhase(turn, 'finalizing');
        emit(turn, { kind: 'restored', tokensRestored });
        turn.committed = true;
        watcher = turn.observer;
        turn.observer = undefined;
        endTurn(turn, 'done');
      },
    };
    disposeWatcher();
    const observer = deps.createObserver(vault, callbacks, session.epoch);
    turn.observer = observer;
    observer.start();
    setPhase(turn, 'awaiting-response');

    const sent = await deps.triggerSend();
    if (!isLive(turn)) return;
    const took = sent.ok && (await confirmSendEffect(turn, result.text));
    if (!isLive(turn)) return;
    if (!took) {
      turn.manualSend = { protectedText: result.text };
      emit(turn, { kind: 'error', code: sent.ok ? 'send-failed' : sent.reason, unchecked: false });
      deps.ui.notice({
        level: 'warn',
        text: 'Airlock protected your prompt but could not press send. Review it and press send yourself.',
      });
    }
  };

  const runTurn = async (turn: Turn): Promise<void> => {
    try {
      setPhase(turn, 'capturing');
      const text = deps.input.read();
      if (text === undefined) throw new Unchecked('input-read-failed');
      if (text === '') {
        endTurn(turn, 'done');
        return;
      }

      setPhase(turn, 'detecting');
      const detection = await detect(turn, text);
      if (!isLive(turn)) return;

      if (detection.disabled) session.clear('disabled');
      if (detection.disabled || detection.spans.length === 0) {
        if (!verifyInput(turn, text)) return;
        setPhase(turn, 'done');
        await sendOriginal(turn, detection.disabled ? 'disabled' : 'nothing-detected', text);
        endTurn(turn, 'done');
        return;
      }

      setPhase(turn, 'previewing');
      emit(turn, { kind: 'preview-open', spanCount: detection.spans.length });
      const decision = await deps.ui.preview({ text, spans: detection.spans });
      if (!isLive(turn)) return;

      if (decision.kind === 'cancel') {
        emit(turn, { kind: 'error', code: 'preview-cancelled', unchecked: false });
        deps.input.focus();
        endTurn(turn, 'done');
        return;
      }
      if (decision.kind === 'send-original') {
        if (!verifyInput(turn, text)) return;
        setPhase(turn, 'done');
        await sendOriginal(turn, 'user-sent-original', text);
        endTurn(turn, 'done');
        return;
      }
      await protectAndSend(turn, text, detection.spans, decision.redactByIndex);
    } catch (error) {
      if (error instanceof Aborted) return;
      if (!isLive(turn)) return;
      const code: AirlockErrorCode = error instanceof Unchecked ? error.code : 'internal';
      rollbackTurn(turn);
      await askUnchecked(turn, code, true);
    }
  };

  /** Ends the in-flight turn without touching the conversation's earlier mappings. */
  const abortTurn = (): void => {
    const turn = current;
    if (!turn) return;
    turn.aborted = true;
    deps.ui.dismissAll();
    turn.observer?.dispose();
    turn.observer = undefined;
    if (!turn.committed) rollbackTurn(turn);
    phase = 'idle';
    current = undefined;
  };

  session.onClear(({ reason, hadValues }) => {
    disposeWatcher();
    if (hadValues) deps.emit({ kind: 'vault-cleared', turnId: current?.id ?? lastTurnId });
    // Expiry is time-based and says nothing about the turn; `disabled` lets a turn that is
    // already sending the original finish.
    if (reason === 'navigation' || reason === 'unload' || reason === 'stopped') abortTurn();
  });

  const abort = (reason: ClearReason = 'unload'): void => {
    abortTurn();
    session.clear(reason);
  };

  return {
    get phase() {
      return phase;
    },
    get busy() {
      return current !== undefined;
    },

    onSendIntent() {
      if (current) {
        const manual = current.manualSend;
        if (!manual) {
          deps.ui.notice({
            level: 'info',
            text: 'Airlock is still protecting your previous message.',
          });
          return 'swallow';
        }
        const now = deps.input.read();
        if (now !== undefined && sameInputText(now, manual.protectedText)) {
          current.manualSend = undefined;
          return 'pass';
        }
        abortTurn();
      }

      const text = deps.input.read();
      if (text === '') return 'pass';
      if (text === undefined && deps.input.resolve() === undefined) {
        deps.ui.notice({
          level: 'error',
          text: 'Airlock could not find the prompt box, so this message was NOT checked.',
        });
        return 'pass';
      }
      const turn: Turn = { id: makeId(), aborted: false, restarts: 0 };
      lastTurnId = turn.id;
      current = turn;
      void runTurn(turn);
      return 'swallow';
    },

    abort,
  };
}

class Aborted extends Error {}

class TimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
