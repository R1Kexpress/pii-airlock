/**
 * Which assistant message elements may be restored with the conversation vault.
 *
 * The vault now outlives a single answer, so a message element is restorable unless it belongs to
 * the history that was already on the page when the vault started being used. Those older
 * messages carry placeholders from an earlier page load whose numbering this vault does not
 * share: restoring them could put the wrong value behind `[EMAIL_1]`.
 *
 * The baseline stores only content hashes of the elements present at that moment (no text). An
 * element is rejected while its content still hashes to one of them, which also covers a site
 * re-rendering old history into fresh nodes. A message created later, including a re-render of an
 * answer from this vault's lifetime, hashes to something new and is accepted.
 */

import type { SiteConfig } from '../sites/config';
import { closestMatchesAny, findAllDeep } from './dom-utils';

/** FNV-1a. Used only to notice that an element's content changed; the text is not kept. */
export function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface MessageEpoch {
  /** True when `el` is an assistant message the conversation vault may restore. */
  accepts(el: Element): boolean;
}

export function createMessageEpoch(root: Document, site: SiteConfig): MessageEpoch {
  const baseline = new Set<number>();
  for (const el of findAllDeep(root, site.response.messageSelectors)) {
    if (closestMatchesAny(el, site.response.userMessageSelectors)) continue;
    baseline.add(hashText(el.textContent ?? ''));
  }
  return {
    accepts(el) {
      if (closestMatchesAny(el, site.response.userMessageSelectors)) return false;
      return !baseline.has(hashText(el.textContent ?? ''));
    },
  };
}
