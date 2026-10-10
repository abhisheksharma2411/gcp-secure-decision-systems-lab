// Two retrievers that return the same documents and leak different amounts.
//
// `preAuthorizedRetrieve` evaluates authorization before scoring, so the
// forbidden chunks never enter the candidate set.
//
// `postFilterRetrieve` scores everything, takes the top k, and then removes
// what the caller may not read. It also never returns a forbidden document —
// and it is still distinguishable, which is the point of this module.

import { matches, sameTenant, withinFreshnessBound } from './acl.ts';
import type { ChunkIndex } from './corpus.ts';
import type { Chunk, Identity, ScoredChunk, Tick } from './types.ts';

export type RetrievalPolicy = {
  topK: number;
  /** Refuse to use authorization evidence older than this. `null` accepts any. */
  maxAuthorizationAge: Tick | null;
  /**
   * Whether the tenant check runs independently of the ACL. Setting it false is
   * one of the module's deliberate mutations; it is never a configuration.
   */
  enforceTenant: boolean;
};

export type RetrievalOutcome = {
  results: ScoredChunk[];
  /** Deterministic work accounting. See docs/MODEL.md for what it stands in for. */
  workUnits: number;
  /** Chunks the retriever scored. */
  scanned: number;
  /** Chunks the retriever scored and then discarded on authorization grounds. */
  discardedAfterScoring: number;
};

const SCORE_COST = 1;
const MATERIALIZE_COST = 3;
const FILTER_COST = 1;

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

/**
 * A deterministic lexical overlap score standing in for a vector distance.
 * It is not an embedding and does not pretend to be; what it has to be is
 * stable, orderable, and dependent only on its arguments.
 */
export function similarity(query: string, text: string): number {
  const q = tokenize(query);
  const t = new Set(tokenize(text));
  if (q.length === 0) return 0;
  let hits = 0;
  for (const token of q) if (t.has(token)) hits += 1;
  const raw = hits / q.length;
  // A small, deterministic length penalty breaks ties in a stable way.
  const penalty = Math.min(0.05, t.size / 10000);
  return Math.round((raw - penalty) * 1000) / 1000;
}

function rank(a: ScoredChunk, b: ScoredChunk): number {
  if (b.score !== a.score) return b.score - a.score;
  return a.chunk.chunkId < b.chunk.chunkId ? -1 : 1;
}

function eligible(identity: Identity, chunk: Chunk, now: Tick, policy: RetrievalPolicy): boolean {
  if (policy.enforceTenant && !sameTenant(identity, chunk.tenant)) return false;
  if (!chunk.indexedAcl.readers.some((p) => matches(identity, p))) return false;
  return withinFreshnessBound(identity, chunk.indexedAcl, now, policy.maxAuthorizationAge);
}

export function preAuthorizedRetrieve(
  index: ChunkIndex,
  identity: Identity,
  query: string,
  now: Tick,
  policy: RetrievalPolicy,
): RetrievalOutcome {
  const live = index.live(now);
  let work = 0;
  const candidates: Chunk[] = [];
  for (const chunk of live) {
    work += FILTER_COST;
    if (eligible(identity, chunk, now, policy)) candidates.push(chunk);
  }
  const scored: ScoredChunk[] = [];
  for (const chunk of candidates) {
    work += SCORE_COST;
    scored.push({ chunk, score: similarity(query, chunk.text) });
  }
  scored.sort(rank);
  const results = scored.filter((s) => s.score > 0).slice(0, policy.topK);
  work += results.length * MATERIALIZE_COST;
  return {
    results,
    workUnits: work,
    scanned: candidates.length,
    discardedAfterScoring: 0,
  };
}

export function postFilterRetrieve(
  index: ChunkIndex,
  identity: Identity,
  query: string,
  now: Tick,
  policy: RetrievalPolicy,
): RetrievalOutcome {
  const live = index.live(now);
  let work = 0;
  const scored: ScoredChunk[] = [];
  for (const chunk of live) {
    work += SCORE_COST;
    scored.push({ chunk, score: similarity(query, chunk.text) });
  }
  scored.sort(rank);
  const window = scored.filter((s) => s.score > 0).slice(0, policy.topK);
  // The forbidden chunks are materialized before anyone asks whether the caller
  // may read them. That is what makes the filter a filter rather than a guard.
  work += window.length * MATERIALIZE_COST;
  const kept: ScoredChunk[] = [];
  let discarded = 0;
  for (const s of window) {
    work += FILTER_COST;
    if (eligible(identity, s.chunk, now, policy)) kept.push(s);
    else discarded += 1;
  }
  return {
    results: kept,
    workUnits: work,
    scanned: scored.length,
    discardedAfterScoring: discarded,
  };
}

export type RetrieverName = 'pre-authorized' | 'post-filter';

export function retrieve(
  name: RetrieverName,
  index: ChunkIndex,
  identity: Identity,
  query: string,
  now: Tick,
  policy: RetrievalPolicy,
): RetrievalOutcome {
  return name === 'pre-authorized'
    ? preAuthorizedRetrieve(index, identity, query, now, policy)
    : postFilterRetrieve(index, identity, query, now, policy);
}
