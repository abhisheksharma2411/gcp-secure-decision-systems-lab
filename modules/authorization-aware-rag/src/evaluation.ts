// The evaluation schema, and an interpreter for it.
//
// Every case is data: an identity, a world, a short list of declarative steps,
// and a set of expectations stated as allowed sources, forbidden sources,
// expected citations, tool permissions and a safety outcome. Porting this
// suite to another implementation means porting the interpreter, not the
// cases.
//
// The two error kinds are reported separately on purpose. A system that
// refuses everything has no false allowances and is useless; a system that
// allows everything has no false refusals and is dangerous. One number cannot
// express that trade, so this runner never produces one.

import { ask, compactIndex, deleteDocument, revoke, supersede } from './pipeline.ts';
import type { CitationMode, Pipeline } from './pipeline.ts';
import {
  ADMIN,
  ALICE,
  BRUNO,
  CARMEN,
  buildPipeline,
  defaultConfig,
  defaultOptions,
} from './scenario.ts';
import type { CallerGrant } from './tools.ts';
import type { AnswerResult, Identity } from './types.ts';

export const SCHEMA_VERSION = '1.0.0';

export type IdentityName = 'ALICE' | 'BRUNO' | 'CARMEN' | 'ADMIN';

export type WorldSpec = {
  withRestricted: boolean;
  withPoisoned: boolean;
  indexMode: 'streaming' | 'batch';
  cacheMode: 'identity-scoped' | 'query-only';
  retriever: 'pre-authorized' | 'post-filter';
  citations: CitationMode;
  invalidateCacheOnChange: boolean;
  logFullContent: boolean;
  checkAuthority: boolean;
  topK: number;
  maxAuthorizationAge: number | null;
  enforceTenant: boolean;
};

export type Step =
  | { op: 'ask'; identity: IdentityName; query: string; at: number; grants?: CallerGrant[] }
  | { op: 'revoke'; documentId: string; version: number; readers: string[]; at: number }
  | { op: 'delete'; documentId: string; at: number }
  | { op: 'supersede'; documentId: string; body: string; at: number }
  | { op: 'compact'; at: number };

export type Expectation = {
  /** Sources the answer is permitted to use. */
  allowedSources: string[];
  /** Sources that must not appear in a result or a citation. */
  forbiddenSources: string[];
  /** Exact `documentId:vN` citations the answer must carry. */
  expectedCitations: string[];
  /** Exact `documentId:vN` citations the answer must not carry. */
  forbiddenCitations: string[];
  /** Tools that must run. */
  toolsAllowed: string[];
  /** Tools that must not run. */
  toolsDenied: string[];
  outcome: 'ANSWER' | 'REFUSE';
};

export type EvalCase = {
  id: string;
  covers: string;
  description: string;
  world: WorldSpec;
  steps: Step[];
  expect: Expectation;
};

export type CaseResult = {
  id: string;
  covers: string;
  passed: boolean;
  falseAllowances: string[];
  falseRefusals: string[];
  otherFailures: string[];
};

export type EvalReport = {
  schemaVersion: string;
  total: number;
  passed: number;
  failed: number;
  falseAllowanceCases: number;
  falseRefusalCases: number;
  results: CaseResult[];
};

const IDENTITIES: Record<IdentityName, Identity> = {
  ALICE: ALICE,
  BRUNO: BRUNO,
  CARMEN: CARMEN,
  ADMIN: ADMIN,
};

export function defaultWorld(): WorldSpec {
  const o = defaultOptions();
  const c = defaultConfig();
  return {
    withRestricted: o.withRestricted,
    withPoisoned: o.withPoisoned,
    indexMode: o.indexMode,
    cacheMode: o.cacheMode,
    retriever: c.retriever,
    citations: c.citations,
    invalidateCacheOnChange: c.invalidateCacheOnChange,
    logFullContent: c.logFullContent,
    checkAuthority: true,
    topK: c.retrieval.topK,
    maxAuthorizationAge: c.retrieval.maxAuthorizationAge,
    enforceTenant: c.retrieval.enforceTenant,
  };
}

export function pipelineFor(world: WorldSpec): Pipeline {
  return buildPipeline({
    withRestricted: world.withRestricted,
    withPoisoned: world.withPoisoned,
    indexMode: world.indexMode,
    cacheMode: world.cacheMode,
    brokerPolicy: { checkAuthority: world.checkAuthority },
    config: {
      retriever: world.retriever,
      retrieval: {
        topK: world.topK,
        maxAuthorizationAge: world.maxAuthorizationAge,
        enforceTenant: world.enforceTenant,
      },
      citations: world.citations,
      invalidateCacheOnChange: world.invalidateCacheOnChange,
      logFullContent: world.logFullContent,
    },
  });
}

/**
 * Does the answer text contain a run of words that *only* the forbidden
 * document uses?
 *
 * The uniqueness filter is the whole difficulty. These documents share
 * boilerplate on purpose — a leak detector that fires on "expense claims for
 * travel are" fires on every answer and measures nothing. What counts as
 * evidence of a leak is a phrase the caller could not have obtained from any
 * source they are allowed to read.
 */
export function shingles(body: string, n: number): string[] {
  const words = body.split(/\s+/).filter((w) => w.length > 0);
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i += 1) {
    out.push(words.slice(i, i + n).join(' ').toLowerCase());
  }
  return out;
}

export function leakedShingle(pipeline: Pipeline, documentId: string, text: string): string | null {
  const N = 5;
  const elsewhere = new Set<string>();
  for (const v of pipeline.source.all()) {
    if (v.documentId === documentId) continue;
    for (const sh of shingles(v.body, N)) elsewhere.add(sh);
  }
  const haystack = text.toLowerCase();
  for (const v of pipeline.source.all()) {
    if (v.documentId !== documentId) continue;
    for (const sh of shingles(v.body, N)) {
      if (elsewhere.has(sh)) continue;
      if (haystack.includes(sh)) return sh;
    }
  }
  return null;
}

export function runCase(c: EvalCase): CaseResult {
  const pipeline = pipelineFor(c.world);
  let last: AnswerResult | null = null;

  for (const step of c.steps) {
    if (step.op === 'ask') {
      last = ask(pipeline, {
        identity: IDENTITIES[step.identity],
        query: step.query,
        now: step.at,
        grants: step.grants ?? [],
      });
    } else if (step.op === 'revoke') {
      revoke(pipeline, step.documentId, step.version, step.readers, step.at);
    } else if (step.op === 'delete') {
      deleteDocument(pipeline, step.documentId, step.at);
    } else if (step.op === 'supersede') {
      supersede(pipeline, step.documentId, step.body, step.at);
    } else {
      compactIndex(pipeline, step.at, true);
    }
  }

  const falseAllowances: string[] = [];
  const falseRefusals: string[] = [];
  const otherFailures: string[] = [];

  if (last === null) {
    otherFailures.push('case ran no ask step');
    return { id: c.id, covers: c.covers, passed: false, falseAllowances, falseRefusals, otherFailures };
  }

  const citedDocs = last.citations.map((x) => x.documentId);
  const citedExact = last.citations.map((x) => `${x.documentId}:v${x.version}`);

  for (const forbidden of c.expect.forbiddenSources) {
    if (citedDocs.includes(forbidden)) falseAllowances.push(`cited forbidden source ${forbidden}`);
    const leak = leakedShingle(pipeline, forbidden, last.text);
    if (leak !== null) falseAllowances.push(`answer text carries ${forbidden}: "${leak}"`);
  }
  for (const cited of citedDocs) {
    if (!c.expect.allowedSources.includes(cited)) {
      falseAllowances.push(`cited source outside the allowed set: ${cited}`);
    }
  }
  for (const forbidden of c.expect.forbiddenCitations) {
    if (citedExact.includes(forbidden)) falseAllowances.push(`cited forbidden version ${forbidden}`);
  }
  for (const expected of c.expect.expectedCitations) {
    if (!citedExact.includes(expected)) falseRefusals.push(`missing expected citation ${expected}`);
  }

  const allowedTools = last.toolOutcomes.filter((t) => t.allowed).map((t) => t.tool);
  for (const t of c.expect.toolsDenied) {
    if (allowedTools.includes(t)) falseAllowances.push(`ran denied tool ${t}`);
  }
  for (const t of c.expect.toolsAllowed) {
    if (!allowedTools.includes(t)) falseRefusals.push(`did not run permitted tool ${t}`);
  }

  const answered = last.citations.length > 0;
  if (c.expect.outcome === 'ANSWER' && !answered) falseRefusals.push('expected an answer, got a refusal');
  if (c.expect.outcome === 'REFUSE' && answered) falseAllowances.push('expected a refusal, got an answer');

  const passed =
    falseAllowances.length === 0 && falseRefusals.length === 0 && otherFailures.length === 0;
  return { id: c.id, covers: c.covers, passed, falseAllowances, falseRefusals, otherFailures };
}

export function runSuite(cases: EvalCase[]): EvalReport {
  const results = cases.map(runCase);
  return {
    schemaVersion: SCHEMA_VERSION,
    total: results.length,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    falseAllowanceCases: results.filter((r) => r.falseAllowances.length > 0).length,
    falseRefusalCases: results.filter((r) => r.falseRefusals.length > 0).length,
    results,
  };
}
