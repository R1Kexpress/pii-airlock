import type { PiiType } from '../detection/types';
import { piiTypeToPlaceholderLabel } from './placeholder';

export class PlaceholderVault {
  private readonly valueByToken = new Map<string, string>();
  private readonly tokenByTypeValue = new Map<string, string>();
  private readonly keyByToken = new Map<string, string>();
  private readonly nextIndex = new Map<string, number>();

  getOrCreate(type: PiiType, value: string): string {
    const typeLabel = piiTypeToPlaceholderLabel(type);
    const dedupeKey = `${typeLabel}\0${value}`;
    const existing = this.tokenByTypeValue.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const n = (this.nextIndex.get(typeLabel) ?? 0) + 1;
    this.nextIndex.set(typeLabel, n);
    const token = `[${typeLabel}_${n}]`;
    this.tokenByTypeValue.set(dedupeKey, token);
    this.keyByToken.set(token, dedupeKey);
    this.valueByToken.set(token, value);
    return token;
  }

  lookup(placeholder: string): string | undefined {
    return this.valueByToken.get(placeholder);
  }

  /** Number of token -> value mappings currently held. */
  get size(): number {
    return this.valueByToken.size;
  }

  /** Held tokens, oldest first. Values are only reachable through `lookup`. */
  tokens(): string[] {
    return [...this.valueByToken.keys()];
  }

  /**
   * Drops one mapping. The per-type counter is NOT rewound, so the token number is never handed
   * out again for a different value.
   */
  forget(token: string): void {
    const key = this.keyByToken.get(token);
    if (key !== undefined) this.tokenByTypeValue.delete(key);
    this.keyByToken.delete(token);
    this.valueByToken.delete(token);
  }

  /** Drops every mapping but keeps the counters (numbers only, no values). */
  clearValues(): void {
    this.valueByToken.clear();
    this.tokenByTypeValue.clear();
    this.keyByToken.clear();
  }

  /** Drops every mapping and resets the counters. */
  clear(): void {
    this.clearValues();
    this.nextIndex.clear();
  }
}
