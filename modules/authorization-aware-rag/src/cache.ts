// An answer cache.
//
// A cache is an authorization decision that has been written down and is being
// replayed to whoever asks next. Its key therefore has to carry everything the
// decision depended on, and its invalidation has to be driven by the same
// events that change authorization.

import type { AnswerResult, Identity, Tick } from './types.ts';

export type CacheKeyMode = 'identity-scoped' | 'query-only';

export type CacheEntry = {
  key: string;
  value: AnswerResult;
  storedAt: Tick;
  /** Document versions the answer depended on. Any change to one evicts it. */
  dependsOn: string[];
};

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort((a, b) =>
    a[0] < b[0] ? -1 : 1,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function cacheKey(mode: CacheKeyMode, identity: Identity, query: string): string {
  if (mode === 'query-only') return stableStringify({ query });
  return stableStringify({
    tenant: identity.tenant,
    user: identity.user,
    // Group membership is part of the authorization context, so two identities
    // with the same user id and different groups must not share an entry.
    groups: identity.groups.slice().sort(),
    query,
  });
}

export class AnswerCache {
  private mode: CacheKeyMode;
  private entries = new Map<string, CacheEntry>();

  constructor(mode: CacheKeyMode) {
    this.mode = mode;
  }

  keyMode(): CacheKeyMode {
    return this.mode;
  }

  get(identity: Identity, query: string): CacheEntry | null {
    return this.entries.get(cacheKey(this.mode, identity, query)) ?? null;
  }

  put(identity: Identity, query: string, value: AnswerResult, at: Tick, dependsOn: string[]): void {
    const key = cacheKey(this.mode, identity, query);
    this.entries.set(key, { key, value, storedAt: at, dependsOn: dependsOn.slice().sort() });
  }

  /**
   * Evict every entry that depended on a document. Revocation and deletion both
   * route through here; a system that invalidates on deletion but not on
   * revocation keeps answering from a permission that no longer exists.
   */
  invalidateDocument(documentId: string): number {
    let n = 0;
    for (const [key, entry] of this.entries) {
      if (entry.dependsOn.some((d) => d.split(':')[0] === documentId)) {
        this.entries.delete(key);
        n += 1;
      }
    }
    return n;
  }

  size(): number {
    return this.entries.size;
  }
}
