/**
 * Turn lifecycle and status events. These are content-script-internal: the interception
 * controller emits them and the in-page UI (badge, notices, preview) consumes them, so the two
 * halves of the Frontend work can be built independently. They are never sent to the service
 * worker and never contain prompt text, token values or restored values.
 */

import type { PiiType } from '../detection/types';
import type { AirlockErrorCode } from './errors';

/** One user send = one turn. The vault belongs to the conversation, not the turn. */
export const TURN_PHASES = [
  'idle',
  /** Send intercepted; input text read; sends are swallowed until the turn ends. */
  'capturing',
  /** Waiting on PROTECT_PROMPT (or the local regex fallback). */
  'detecting',
  /** Preview open, waiting for the user's allow/deny decision. */
  'previewing',
  /** Writing placeholders into the input and re-triggering send. */
  'rewriting',
  /** Protected prompt submitted; waiting for the first response DOM. */
  'awaiting-response',
  /** Observing the response DOM and rehydrating. */
  'streaming',
  /** Stream ended; final sweep running. The observer keeps restoring re-rendered answers. */
  'finalizing',
  'done',
  'failed',
] as const;
export type TurnPhase = (typeof TURN_PHASES)[number];

const TRANSITIONS: Record<TurnPhase, readonly TurnPhase[]> = {
  idle: ['capturing'],
  capturing: ['detecting', 'failed', 'done'],
  detecting: ['previewing', 'rewriting', 'done', 'failed'],
  previewing: ['rewriting', 'done', 'failed'],
  rewriting: ['awaiting-response', 'done', 'failed'],
  'awaiting-response': ['streaming', 'finalizing', 'failed'],
  streaming: ['finalizing', 'failed'],
  finalizing: ['done'],
  done: ['idle'],
  failed: ['idle'],
};

export function canTransition(from: TurnPhase, to: TurnPhase): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Phases in which this turn has put mappings in the vault (forgotten if the prompt is not sent). */
export function holdsVault(phase: TurnPhase): boolean {
  return (
    phase === 'rewriting' ||
    phase === 'awaiting-response' ||
    phase === 'streaming' ||
    phase === 'finalizing'
  );
}

/** Why the model did not contribute although the prompt was still checked by regex. */
export const DEGRADED_REASONS = [
  'model-timeout',
  'model-unavailable',
  'model-failed',
  /** Service worker unreachable; content script ran regex locally. */
  'worker-unreachable',
] as const;
export type DegradedReason = (typeof DEGRADED_REASONS)[number];

/** Why a send went out without rewriting. */
export const BYPASS_REASONS = [
  'disabled',
  'nothing-detected',
  'user-allowed-all',
  'user-sent-original',
] as const;
export type BypassReason = (typeof BYPASS_REASONS)[number];

interface TurnScoped {
  /** Local, random, per-turn id (not derived from the text). */
  turnId: string;
}

export type AirlockStatusEvent =
  | (TurnScoped & { kind: 'phase'; phase: TurnPhase })
  | (TurnScoped & { kind: 'degraded'; reason: DegradedReason })
  | (TurnScoped & { kind: 'preview-open'; spanCount: number })
  | (TurnScoped & { kind: 'bypassed'; reason: BypassReason })
  | (TurnScoped & {
      kind: 'protected';
      replaced: number;
      /** Per-type replaced counts, for the ledger and the badge. */
      counts: Partial<Record<PiiType, number>>;
    })
  | (TurnScoped & { kind: 'restored'; tokensRestored: number })
  | (TurnScoped & { kind: 'error'; code: AirlockErrorCode; unchecked: boolean })
  | (TurnScoped & { kind: 'vault-cleared' });

export type StatusListener = (event: AirlockStatusEvent) => void;

/** Minimal synchronous emitter so the controller and UI need no shared framework. */
export function createStatusBus(): {
  emit: StatusListener;
  subscribe: (listener: StatusListener) => () => void;
} {
  const listeners = new Set<StatusListener>();
  return {
    emit(event) {
      for (const l of [...listeners]) {
        try {
          l(event);
        } catch {
          // A faulty UI listener must never break interception; swallow without logging.
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
