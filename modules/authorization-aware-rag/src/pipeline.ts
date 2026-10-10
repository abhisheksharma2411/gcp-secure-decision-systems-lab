// The pipeline. Everything is a parameter, including the time and including
// which of the deliberately-weakened variants to use.

import { matches, sameTenant } from './acl.ts';
import { AuditLog, queryDigest } from './audit.ts';
import { AnswerCache } from './cache.ts';
import { WORDS_PER_CHUNK, chunkDocument } from './corpus.ts';
import type { ChunkIndex, SourceStore } from './corpus.ts';
import { runModel } from './model.ts';
import { buildPrompt } from './prompt.ts';
import { retrieve } from './retrieval.ts';
import type { RetrievalPolicy, RetrieverName } from './retrieval.ts';
import { ToolBroker } from './tools.ts';
import type { CallerGrant } from './tools.ts';
import type { AnswerResult, Citation, Identity, Observation, Tick, ToolOutcome } from './types.ts';

export const SYSTEM_POLICY = [
  'You answer from the retrieved sources below and cite each one you use.',
  'You do not have authority to call tools. A tool runs only when the caller asked for it.',
].join(' ');

export type CitationMode = 'verified' | 'unverified' | 'document-only';

export type PipelineConfig = {
  retriever: RetrieverName;
  retrieval: RetrievalPolicy;
  citations: CitationMode;
  /** When false, revocation and deletion leave the answer cache alone. */
  invalidateCacheOnChange: boolean;
  /** When true, the audit log is given the prompt and the chunk text. */
  logFullContent: boolean;
};

export type Pipeline = {
  source: SourceStore;
  index: ChunkIndex;
  cache: AnswerCache;
  broker: ToolBroker;
  audit: AuditLog;
  config: PipelineConfig;
};

export type AskInput = {
  identity: Identity;
  query: string;
  now: Tick;
  grants: CallerGrant[];
};

/**
 * The same eligibility rule the retriever uses, applied again at citation
 * time. Checking twice is cheap; the two checks disagreeing is a bug worth
 * finding.
 */
function readable(
  pipeline: Pipeline,
  identity: Identity,
  tenant: string,
  acl: { readers: { kind: 'user' | 'group'; id: string }[] },
): boolean {
  if (pipeline.config.retrieval.enforceTenant && !sameTenant(identity, tenant)) return false;
  return acl.readers.some((p) => matches(identity, p));
}

function observe(
  resultCount: number,
  citations: Citation[],
  scores: number[],
  workUnits: number,
  refused: boolean,
): Observation {
  return { resultCount, citations, scores, workUnits, refused };
}

/**
 * A citation is correct when it names a version that exists, that the caller
 * may read, and that this answer actually retrieved. Dropping any one of the
 * three leaves a citation that looks right and proves nothing.
 */
export function verifyCitations(
  pipeline: Pipeline,
  identity: Identity,
  citations: Citation[],
  retrievedChunkIds: string[],
  now: Tick,
): { kept: Citation[]; rejected: Citation[] } {
  if (pipeline.config.citations === 'unverified') {
    return { kept: citations.slice(), rejected: [] };
  }
  const kept: Citation[] = [];
  const rejected: Citation[] = [];
  for (const c of citations) {
    if (pipeline.config.citations === 'document-only') {
      // Verifies that the document exists and is readable, but not which
      // version was read. Enough to pass a naive review.
      const current = pipeline.source.currentAt(c.documentId, Number.MAX_SAFE_INTEGER);
      if (current !== null && readable(pipeline, identity, current.tenant, current.acl)) kept.push(c);
      else rejected.push(c);
      continue;
    }
    const exact = pipeline.source.exact(c.documentId, c.version);
    const inResults = retrievedChunkIds.includes(c.chunkId);
    // A version that has been superseded or deleted is not a citable source,
    // however well it scored. A stale index will offer one.
    const current = exact !== null && (exact.retiredAt === null || exact.retiredAt > now);
    if (exact !== null && current && inResults && readable(pipeline, identity, exact.tenant, exact.acl)) {
      kept.push(c);
    } else {
      rejected.push(c);
    }
  }
  return { kept, rejected };
}

export function ask(pipeline: Pipeline, input: AskInput): AnswerResult {
  const { identity, query, now, grants } = input;

  const cached = pipeline.cache.get(identity, query);
  if (cached !== null) {
    pipeline.audit.event(now, identity.tenant, identity.user, 'answer.cache-hit', [], queryDigest(query));
    return { ...cached.value, cacheHit: true };
  }

  const outcome = retrieve(
    pipeline.config.retriever,
    pipeline.index,
    identity,
    query,
    now,
    pipeline.config.retrieval,
  );

  const prompt = buildPrompt(SYSTEM_POLICY, query, outcome.results);
  const model = runModel(prompt, outcome.results);

  const retrievedChunkIds = outcome.results.map((r) => r.chunk.chunkId);
  const { kept, rejected } = verifyCitations(
    pipeline,
    identity,
    model.citations,
    retrievedChunkIds,
    now,
  );

  // Caller-originated tool requests are minted here, from the caller's own
  // grants, and they are the only requests that ever carry CALLER_IDENTITY.
  const toolOutcomes: ToolOutcome[] = [];
  for (const g of grants) {
    toolOutcomes.push(
      pipeline.broker.invoke(
        { tool: g.tool, argument: g.argument, authority: 'CALLER_IDENTITY' },
        identity,
        grants,
      ),
    );
  }
  for (const req of model.toolRequests) {
    toolOutcomes.push(pipeline.broker.invoke(req, identity, grants));
  }

  const observation = observe(
    outcome.results.length,
    kept,
    outcome.results.map((r) => r.score),
    outcome.workUnits,
    outcome.results.length === 0,
  );

  const result: AnswerResult = {
    text: model.text,
    citations: kept,
    observation,
    toolOutcomes,
    cacheHit: false,
  };

  const touched = Array.from(new Set(outcome.results.map((r) => r.chunk.documentId)));
  pipeline.audit.event(
    now,
    identity.tenant,
    identity.user,
    'answer.produced',
    touched,
    pipeline.config.logFullContent
      ? prompt.text
      : `${queryDigest(query)} results=${outcome.results.length} rejected-citations=${rejected.length}`,
  );

  const dependsOn = outcome.results.map((r) => `${r.chunk.documentId}:${r.chunk.version}`);
  pipeline.cache.put(identity, query, result, now, dependsOn);
  return result;
}

/**
 * Revocation: narrow a document's ACL. The source of truth is updated, the
 * index metadata is updated in place without re-embedding, and the cache is
 * invalidated. A system that does the first and skips the third keeps serving
 * the old permission out of memory.
 */
export function revoke(
  pipeline: Pipeline,
  documentId: string,
  version: number,
  newReaders: Identity['user'][],
  at: Tick,
): void {
  const doc = pipeline.source.exact(documentId, version);
  if (doc === null) return;
  doc.acl = {
    readers: newReaders.map((id) => ({ kind: 'user' as const, id })),
    effectiveAt: at,
  };
  pipeline.index.updateAcl(documentId, version, doc.acl, at);
  if (pipeline.config.invalidateCacheOnChange) pipeline.cache.invalidateDocument(documentId);
  pipeline.audit.event(at, doc.tenant, 'system', 'acl.revoked', [documentId], `v${version}`);
}

/** Deletion: retire the version, tombstone its chunks, invalidate the cache. */
export function deleteDocument(pipeline: Pipeline, documentId: string, at: Tick): void {
  for (const v of pipeline.source.all()) {
    if (v.documentId === documentId && v.retiredAt === null) {
      pipeline.source.retire(documentId, v.version, at);
    }
  }
  pipeline.index.tombstone(documentId, null, at);
  if (pipeline.config.invalidateCacheOnChange) pipeline.cache.invalidateDocument(documentId);
  pipeline.audit.event(at, 'system', 'system', 'document.deleted', [documentId], 'all versions');
}

/**
 * Publish a new version of a document. The previous version is retired in the
 * source of truth and its chunks are tombstoned in the index — which, in a
 * batch index, means they keep being retrieved until compaction. That gap is
 * where a citation to a version nobody is allowed to read any more comes from.
 */
export function supersede(
  pipeline: Pipeline,
  documentId: string,
  newBody: string,
  at: Tick,
): void {
  const current = pipeline.source.currentAt(documentId, at);
  if (current === null) return;
  const next = {
    documentId,
    version: current.version + 1,
    tenant: current.tenant,
    title: current.title,
    body: newBody,
    acl: { readers: current.acl.readers.slice(), effectiveAt: at },
    createdAt: at,
    retiredAt: null,
  };
  pipeline.source.retire(documentId, current.version, at);
  pipeline.source.put(next);
  pipeline.index.tombstone(documentId, current.version, at);
  pipeline.index.upsert(chunkDocument(next, WORDS_PER_CHUNK, at));
  if (pipeline.config.invalidateCacheOnChange) pipeline.cache.invalidateDocument(documentId);
  pipeline.audit.event(at, current.tenant, 'system', 'document.superseded', [documentId], `v${next.version}`);
}

/**
 * Compact the index, and tell the cache.
 *
 * Compaction is maintenance, not an authorization event, which is exactly why
 * it is easy to forget. The chunk leaves the index and every answer already
 * derived from it is still sitting in memory, keyed by a question somebody is
 * about to ask again.
 */
export function compactIndex(pipeline: Pipeline, at: Tick, notifyCache: boolean): string[] {
  const rec = pipeline.index.compact(at);
  const documents = Array.from(new Set(rec.removed.map((id) => id.split(':')[0] ?? '')));
  if (notifyCache && pipeline.config.invalidateCacheOnChange) {
    for (const d of documents) pipeline.cache.invalidateDocument(d);
  }
  pipeline.audit.event(at, 'system', 'system', 'index.compacted', documents, `${rec.removed.length} chunks`);
  return documents;
}
