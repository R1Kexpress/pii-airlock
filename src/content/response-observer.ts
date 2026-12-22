/**
 * Watches assistant message elements of the current turn and restores placeholders with the
 * turn's vault. Strategy (architecture doc section 5): idempotent per-text-node snapshot restore.
 * Restored text contains no tokens, so repeating the pass is safe whether the site appends to a
 * text node or replaces it. Tokens split across adjacent inline text nodes are joined per block.
 *
 * Only message elements that did NOT exist when the observer started, or whose content changed
 * since (a site reusing one container), are touched: older answers keep their placeholders,
 * because the vault of a previous turn is gone and token numbers restart.
 * Never logs or stores text.
 */

import { restoreSnapshot } from '../protocol/protect';
import { findPlaceholderTokens } from '../vault/placeholder';
import type { SiteConfig } from '../sites/config';
import type { PlaceholderVault } from '../vault/vault';
import { closestMatchesAny, findAllDeep, findFirstDeep } from './dom-utils';
import { hashText, type MessageEpoch } from './message-epoch';

const INLINE_TAGS = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD',
  'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR',
]);

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA']);

const TOKEN_RE = /\[[A-Z][A-Z0-9_]*_\d+\]/g;

function collectTextNodes(root: Node, out: Text[]): void {
  for (let child = root.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.push(child as Text);
    } else if (child instanceof Element && !SKIP_TAGS.has(child.tagName)) {
      collectTextNodes(child, out);
    }
  }
}

function blockOf(node: Text): Node {
  let cur: Node | null = node.parentNode;
  while (cur && cur instanceof Element && INLINE_TAGS.has(cur.tagName)) cur = cur.parentNode;
  return cur ?? node;
}

/**
 * Restores every token the vault knows inside `root`. Returns the number of tokens restored.
 * Exported for tests and for the final sweep.
 */
export function restoreInSubtree(
  root: Node,
  vault: PlaceholderVault,
  restoredTokens: Set<string> = new Set(),
): number {
  const nodes: Text[] = [];
  if (root.nodeType === Node.TEXT_NODE) nodes.push(root as Text);
  else collectTextNodes(root, nodes);

  let restored = 0;
  const remaining: Text[] = [];
  for (const node of nodes) {
    const before = node.data;
    if (!before.includes('[')) {
      remaining.push(node);
      continue;
    }
    for (const token of findPlaceholderTokens(before)) {
      if (vault.lookup(token) !== undefined) restoredTokens.add(token);
    }
    const result = restoreSnapshot(before, vault);
    if (result.text !== before) node.data = result.text;
    restored += result.tokensRestored;
    remaining.push(node);
  }

  // Tokens spanning several text nodes of one block (e.g. markup splitting `[SSN` and `_1]`).
  const groups = new Map<Node, Text[]>();
  for (const node of remaining) {
    const block = blockOf(node);
    const group = groups.get(block);
    if (group) group.push(node);
    else groups.set(block, [node]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    restored += restoreAcrossNodes(group, vault, restoredTokens);
  }
  return restored;
}

function restoreAcrossNodes(group: Text[], vault: PlaceholderVault, restoredTokens: Set<string>): number {
  const starts: number[] = [];
  let joined = '';
  for (const node of group) {
    starts.push(joined.length);
    joined += node.data;
  }
  if (!joined.includes('[')) return 0;

  const hits: { start: number; end: number; value: string }[] = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(joined)) !== null) {
    const value = vault.lookup(m[0]);
    if (value !== undefined) {
      hits.push({ start: m.index, end: m.index + m[0].length, value });
    }
  }

  const nodeIndexAt = (offset: number): number => {
    let idx = 0;
    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] <= offset) idx = i;
    }
    return idx;
  };

  let restored = 0;
  for (let h = hits.length - 1; h >= 0; h -= 1) {
    const { start, end, value } = hits[h];
    const first = nodeIndexAt(start);
    const last = nodeIndexAt(end - 1);
    if (first === last) continue;
    restoredTokens.add(joined.slice(start, end));
    const firstNode = group[first];
    const lastNode = group[last];
    const startOff = start - starts[first];
    const endOff = end - starts[last];
    firstNode.data = firstNode.data.slice(0, startOff) + value;
    for (let i = first + 1; i < last; i += 1) group[i].data = '';
    lastNode.data = lastNode.data.slice(endOff);
    restored += 1;
  }
  return restored;
}

export interface ResponseObserverTimings {
  /** No relevant mutation for this long (and no streaming indicator) ends the turn. TODO(tune). */
  idleMs: number;
  /** Absolute cap from `start()`; the turn is finalized and the vault cleared. TODO(tune). */
  hardCapMs: number;
  /** Trailing throttle for restore passes; 0 runs a pass synchronously per mutation batch. */
  throttleMs: number;
  /**
   * Safety-net rescan interval. A MutationObserver cannot see inside shadow roots it was never
   * attached to, so new roots are only discovered by rescanning. 0 or undefined disables it.
   */
  pollMs?: number;
  /** Rescan interval once the turn has ended and the observer only keeps restoring. */
  watchPollMs?: number;
}

export const DEFAULT_OBSERVER_TIMINGS: ResponseObserverTimings = {
  idleMs: 1500,
  hardCapMs: 120_000,
  throttleMs: 50,
  pollMs: 250,
  watchPollMs: 1000,
};

export type ObserverEndReason = 'idle' | 'hard-cap' | 'stopped';

export interface ResponseObserverCallbacks {
  /** First new assistant message element received content. */
  onFirstResponse?: () => void;
  /** Stream ended (after the final sweep). */
  onEnd: (summary: { tokensRestored: number; reason: ObserverEndReason }) => void;
}

export interface ResponseObserver {
  start(): void;
  /** True once a new assistant message element has appeared. */
  hasResponse(): boolean;
  /** True while a streaming indicator is visible. */
  isStreaming(): boolean;
  /** Final sweep + `onEnd`; then disconnect, or keep watching when an epoch was given. Idempotent. */
  stop(reason?: ObserverEndReason): void;
  /** Disconnect without sweeping or calling `onEnd` (page teardown, vault cleared). */
  dispose(): void;
}

export interface ResponseObserverDeps {
  site: SiteConfig;
  vault: PlaceholderVault;
  root?: Document;
  timings?: ResponseObserverTimings;
  callbacks: ResponseObserverCallbacks;
  /**
   * When set, the observer does not disconnect at turn end: it keeps restoring every assistant
   * message the epoch accepts (older answers too) for as long as the vault holds mappings, so a
   * site re-rendering a finished answer from its own state does not bring placeholders back.
   * Only `dispose()` ends it.
   */
  epoch?: MessageEpoch;
}

export function createResponseObserver(deps: ResponseObserverDeps): ResponseObserver {
  const { site, vault, callbacks } = deps;
  const root = deps.root ?? document;
  const timings = deps.timings ?? DEFAULT_OBSERVER_TIMINGS;

  const baseline = new WeakMap<Element, number>();
  const adopted = new WeakSet<Element>();
  const watchedRoots = new Set<Node>();
  let observer: MutationObserver | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  let throttleTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let started = false;
  let ended = false;
  let watching = false;
  let responded = false;
  const restoredTokens = new Set<string>();

  // A message element that existed at start belongs to an earlier turn, unless the site reuses
  // it for this answer, which shows as its content changing while the turn is running.
  const isOurMessage = (el: Element): boolean => {
    if (closestMatchesAny(el, site.response.userMessageSelectors)) return false;
    // Fresh nodes that merely re-render history from before the vault was in use are not ours.
    if (deps.epoch && !deps.epoch.accepts(el)) return false;
    const before = baseline.get(el);
    if (before === undefined || adopted.has(el)) return true;
    if (hashText(el.textContent ?? '') === before) return false;
    adopted.add(el);
    return true;
  };

  const currentMessages = (): Element[] => findAllDeep(root, site.response.messageSelectors, isOurMessage);

  const indicatorVisible = (): boolean =>
    findFirstDeep(root, site.response.streamingIndicatorSelectors) !== undefined;

  const epochMessages = (): Element[] => {
    const epoch = deps.epoch;
    return epoch ? findAllDeep(root, site.response.messageSelectors, (el) => epoch.accepts(el)) : [];
  };

  const ensureWatching = (messages: readonly Element[]): void => {
    if (!observer) return;
    const targets: Node[] = [root];
    for (const el of messages) {
      const rootNode = el.getRootNode();
      if (rootNode !== root) targets.push(rootNode);
    }
    for (const target of targets) {
      if (watchedRoots.has(target)) continue;
      watchedRoots.add(target);
      observer.observe(target, { childList: true, characterData: true, subtree: true });
    }
  };

  /**
   * Restores this turn's messages (counted for the end-of-turn notice) and, with an epoch, every
   * other message of the conversation too. Returns the elements that were swept.
   */
  const sweep = (turnMessages: readonly Element[]): Element[] => {
    for (const el of turnMessages) restoreInSubtree(el, vault, restoredTokens);
    const others = epochMessages().filter((el) => !turnMessages.includes(el));
    for (const el of others) restoreInSubtree(el, vault, new Set());
    return [...turnMessages, ...others];
  };

  const watchPass = (): void => {
    if (!watching || vault.size === 0) return;
    const swept = sweep([]);
    ensureWatching(swept);
    observer?.takeRecords?.();
  };

  const armIdle = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(onIdle, timings.idleMs);
  };

  const onIdle = (): void => {
    idleTimer = undefined;
    if (ended) return;
    if (!responded || indicatorVisible()) {
      armIdle();
      return;
    }
    finish('idle');
  };

  const process = (activity: boolean): void => {
    if (ended) return;
    const messages = currentMessages();
    let firstResponse = false;
    if (messages.length > 0 && !responded) {
      responded = true;
      firstResponse = true;
      callbacks.onFirstResponse?.();
    }
    const swept = sweep(messages);
    ensureWatching(swept);
    // Our own writes queue mutation records; drop them so they neither re-trigger a pass nor count
    // as site activity. Records from the site cannot interleave inside this synchronous call.
    observer?.takeRecords?.();
    if (responded && (activity || firstResponse)) armIdle();
  };

  const pass = (): void => {
    if (ended) watchPass();
    else process(true);
  };

  const schedule = (): void => {
    if (ended && !watching) return;
    if (timings.throttleMs <= 0) {
      pass();
      return;
    }
    if (throttleTimer !== undefined) return;
    throttleTimer = setTimeout(() => {
      throttleTimer = undefined;
      pass();
    }, timings.throttleMs);
  };

  const finish = (reason: ObserverEndReason): void => {
    if (ended) return;
    if (started) sweep(currentMessages());
    const tokensRestored = restoredTokens.size;
    if (deps.epoch && vault.size > 0) enterWatch();
    else teardown();
    callbacks.onEnd({ tokensRestored, reason });
  };

  /** The turn is over but the vault is not: keep restoring, with no idle or hard-cap timers. */
  const enterWatch = (): void => {
    ended = true;
    watching = true;
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (capTimer !== undefined) clearTimeout(capTimer);
    if (throttleTimer !== undefined) clearTimeout(throttleTimer);
    if (pollTimer !== undefined) clearInterval(pollTimer);
    idleTimer = undefined;
    capTimer = undefined;
    throttleTimer = undefined;
    pollTimer = timings.watchPollMs ? setInterval(watchPass, timings.watchPollMs) : undefined;
  };

  const teardown = (): void => {
    ended = true;
    watching = false;
    observer?.disconnect();
    observer = undefined;
    watchedRoots.clear();
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (capTimer !== undefined) clearTimeout(capTimer);
    if (throttleTimer !== undefined) clearTimeout(throttleTimer);
    if (pollTimer !== undefined) clearInterval(pollTimer);
    pollTimer = undefined;
    idleTimer = undefined;
    capTimer = undefined;
    throttleTimer = undefined;
  };

  return {
    start() {
      if (started || ended) return;
      started = true;
      for (const el of findAllDeep(root, site.response.messageSelectors)) {
        baseline.set(el, hashText(el.textContent ?? ''));
      }
      observer = new MutationObserver(schedule);
      ensureWatching([]);
      capTimer = setTimeout(() => finish('hard-cap'), timings.hardCapMs);
      if (timings.pollMs) pollTimer = setInterval(() => process(false), timings.pollMs);
      process(true);
    },
    hasResponse: () => responded,
    isStreaming: indicatorVisible,
    stop(reason = 'stopped') {
      finish(reason);
    },
    dispose() {
      teardown();
    },
  };
}
