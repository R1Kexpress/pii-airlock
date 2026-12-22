/**
 * The in-memory vault for one conversation (architecture doc decision 4, resolved O1).
 *
 * One `PlaceholderVault` is shared by every turn of the conversation, so placeholder numbers
 * continue instead of restarting and a value that comes back in a later prompt reuses its token.
 * It lives only in this content script's memory and is cleared on conversation navigation, page
 * unload, the master toggle / kill switch, and by the limits below. Nothing here is persisted,
 * logged or sent anywhere.
 *
 * Keeping it longer means restored values stay on the page, and recoverable from memory, for
 * longer: that is the privacy trade for old answers that survive a re-render. The limits bound it.
 */

import type { SiteConfig } from '../sites/config';
import { PlaceholderVault } from '../vault/vault';
import { createMessageEpoch, type MessageEpoch } from './message-epoch';

export type ClearReason = 'navigation' | 'unload' | 'disabled' | 'expired' | 'stopped';

export interface SessionLimits {
  /** Most token mappings kept; the oldest are forgotten first when a turn begins. */
  maxEntries: number;
  /** Most characters of original values kept (sum over all mappings); oldest forgotten first. */
  maxValueChars: number;
  /** Cleared after this long without a send. */
  idleMs: number;
  /** Cleared this long after the vault first held a value, however active. */
  maxLifetimeMs: number;
}

export const DEFAULT_SESSION_LIMITS: SessionLimits = {
  maxEntries: 500,
  maxValueChars: 100_000,
  idleMs: 60 * 60_000,
  maxLifetimeMs: 4 * 60 * 60_000,
};

export interface TurnScope {
  /** Forgets the mappings this turn added (the prompt was never sent). Older ones stay. */
  rollback(): void;
  /** The turn is over. Until every turn is released the vault does not expire. Idempotent. */
  release(): void;
}

export interface ConversationSession {
  readonly vault: PlaceholderVault;
  /** Baseline for restoring older answers; undefined while the vault is not in use. */
  readonly epoch: MessageEpoch | undefined;
  /** Starts a turn: arms the lifetime timers, takes the DOM baseline once, enforces size caps. */
  beginTurn(): TurnScope;
  /** Resets the idle timer. */
  touch(): void;
  /** Forgets everything. `expired` keeps the counters (numbers only) so numbering never repeats. */
  clear(reason: ClearReason): void;
  onClear(listener: (info: { reason: ClearReason; hadValues: boolean }) => void): () => void;
}

export interface ConversationSessionDeps {
  site: SiteConfig;
  root?: Document;
  limits?: Partial<SessionLimits>;
}

const RETRY_WHILE_ACTIVE_MS = 60_000;

export function createConversationSession(deps: ConversationSessionDeps): ConversationSession {
  const limits: SessionLimits = { ...DEFAULT_SESSION_LIMITS, ...deps.limits };
  const vault = new PlaceholderVault();
  const listeners = new Set<(info: { reason: ClearReason; hadValues: boolean }) => void>();
  let epoch: MessageEpoch | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;
  let activeTurns = 0;
  let generation = 0;

  const stopTimers = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (lifetimeTimer !== undefined) clearTimeout(lifetimeTimer);
    idleTimer = undefined;
    lifetimeTimer = undefined;
  };

  const clear = (reason: ClearReason): void => {
    const hadValues = vault.size > 0;
    stopTimers();
    epoch = undefined;
    generation += 1;
    activeTurns = 0;
    if (reason === 'expired') vault.clearValues();
    else vault.clear();
    for (const listener of [...listeners]) {
      try {
        listener({ reason, hadValues });
      } catch {
        // A faulty listener must not keep values alive.
      }
    }
  };

  // A turn in flight keeps its mappings: expiry waits for it and is checked again afterwards.
  const expireIdle = (): void => {
    if (activeTurns > 0) touch();
    else clear('expired');
  };

  const expireLifetime = (): void => {
    if (activeTurns > 0) lifetimeTimer = setTimeout(expireLifetime, RETRY_WHILE_ACTIVE_MS);
    else clear('expired');
  };

  function touch(): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(expireIdle, limits.idleMs);
  }

  const prune = (): void => {
    const tokens = vault.tokens();
    let chars = 0;
    for (const token of tokens) chars += vault.lookup(token)?.length ?? 0;
    let count = tokens.length;
    for (const token of tokens) {
      if (count <= limits.maxEntries && chars <= limits.maxValueChars) break;
      chars -= vault.lookup(token)?.length ?? 0;
      count -= 1;
      vault.forget(token);
    }
  };

  return {
    vault,
    get epoch() {
      return epoch;
    },
    beginTurn() {
      if (!epoch) {
        epoch = createMessageEpoch(deps.root ?? document, deps.site);
        lifetimeTimer = setTimeout(expireLifetime, limits.maxLifetimeMs);
      }
      prune();
      touch();
      const before = new Set(vault.tokens());
      activeTurns += 1;
      const born = generation;
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          if (born !== generation) return;
          activeTurns -= 1;
          if (vault.size > 0) touch();
        },
        rollback() {
          for (const token of vault.tokens()) {
            if (!before.has(token)) vault.forget(token);
          }
          if (vault.size === 0) {
            stopTimers();
            epoch = undefined;
          }
        },
      };
    },
    touch,
    clear,
    onClear(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
