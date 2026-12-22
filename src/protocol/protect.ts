/**
 * Pure helpers for the content script's rewrite and restore steps. They wrap the existing vault
 * and rehydrate modules so the Frontend has one tested entry point and the exact semantics
 * (which spans win, how decisions map to `keep`) are not re-derived in UI code.
 */

import type { DetectionSpan, PiiType } from '../detection/types';
import { PlaceholderVault } from '../vault/vault';
import { restoreText, rewritePrompt, selectSpansForRewrite, type KeepSpan } from '../vault/rewrite';
import { findPlaceholderTokens } from '../vault/placeholder';

/**
 * Maps preview decisions to `keep` spans. `redactByIndex[i] === false` means the user allowed
 * span `i` (index into `spans` as given to the preview). Missing entries default to redact.
 */
export function keepFromDecisions(
  spans: readonly DetectionSpan[],
  redactByIndex: Readonly<Record<number, boolean>>,
): KeepSpan[] {
  const keep: KeepSpan[] = [];
  spans.forEach((span, i) => {
    if (redactByIndex[i] === false) keep.push({ start: span.start, end: span.end });
  });
  return keep;
}

export interface ProtectionResult {
  /** Prompt with placeholders substituted. Equals the input when nothing was replaced. */
  text: string;
  replaced: number;
  counts: Partial<Record<PiiType, number>>;
}

/**
 * Rewrites `text` using `spans`, filling `vault`. Spans must already be sanitized against
 * `text.length`. `replaced`/`counts` reflect the spans that actually won overlap resolution.
 */
export function applyProtection(
  text: string,
  spans: readonly DetectionSpan[],
  vault: PlaceholderVault,
  keep: readonly KeepSpan[] = [],
): ProtectionResult {
  const selected = selectSpansForRewrite(spans, keep);
  const counts: Partial<Record<PiiType, number>> = {};
  for (const s of selected) counts[s.type] = (counts[s.type] ?? 0) + 1;
  return {
    text: rewritePrompt(text, spans, vault, keep),
    replaced: selected.length,
    counts,
  };
}

export interface RestoreResult {
  text: string;
  /** Number of placeholder tokens in the input that the vault could resolve. */
  tokensRestored: number;
}

/**
 * Idempotent whole-text restore for DOM snapshots: safe to call repeatedly on text that may
 * already be partly restored (restored text contains no tokens). Unknown tokens are left as is.
 * Does not hold back partial tokens; for chunked streams use `createRehydrationBuffer`.
 */
export function restoreSnapshot(text: string, vault: PlaceholderVault): RestoreResult {
  if (!text.includes('[')) return { text, tokensRestored: 0 };
  const tokens = findPlaceholderTokens(text);
  if (tokens.length === 0) return { text, tokensRestored: 0 };
  const restored = restoreText(text, vault);
  const known = tokens.filter((t) => vault.lookup(t) !== undefined).length;
  return { text: restored, tokensRestored: known };
}
