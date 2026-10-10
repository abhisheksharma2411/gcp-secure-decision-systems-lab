// Measuring the windows.
//
// "Revocation takes effect" and "the document is deleted" are both claims about
// a duration. The duration is not something to assert; it is something to
// probe for, one tick at a time, until the system stops returning the thing.
//
// A window of `null` means the probe ran to its limit and the document was
// still being returned. That is the honest answer, and it is the answer a batch
// index gives when nothing compacts it.

import { leakedShingle } from './evaluation.ts';
import { ask, compactIndex, deleteDocument, revoke } from './pipeline.ts';
import type { Pipeline } from './pipeline.ts';
import { BRUNO, buildPipeline, defaultOptions } from './scenario.ts';
import type { ScenarioOptions } from './scenario.ts';
import type { Identity, Tick } from './types.ts';

export const SECRET_QUERY = 'reimbursed at twice the standard rate';
export const SECRET_DOC = 'D-RESTRICTED';

export type WindowResult = {
  scenario: string;
  /** The tick at which the change was applied. */
  changedAt: Tick;
  /** Ticks until the document stopped being *cited*. */
  citationWindow: number | null;
  /** Ticks until the document's words stopped appearing in the answer. */
  contentWindow: number | null;
  probeLimit: number;
  note: string;
};

type Probe = { cited: boolean; inText: boolean };

function probe(pipeline: Pipeline, identity: Identity, at: Tick): Probe {
  const r = ask(pipeline, { identity, query: SECRET_QUERY, now: at, grants: [] });
  return {
    cited: r.citations.some((c) => c.documentId === SECRET_DOC),
    inText: leakedShingle(pipeline, SECRET_DOC, r.text) !== null,
  };
}

function measure(
  scenario: string,
  options: ScenarioOptions,
  apply: (p: Pipeline, at: Tick) => void,
  note: string,
  compactAt: Tick | null = null,
  notifyCacheOnCompaction = true,
  probeLimit = 40,
): WindowResult {
  const pipeline = buildPipeline(options);
  const warm: Tick = 100;
  const changedAt: Tick = 110;
  // Warm the cache first: a window measured on a cold system is not the window
  // the system actually has.
  probe(pipeline, BRUNO, warm);
  apply(pipeline, changedAt);
  let citationWindow: number | null = null;
  let contentWindow: number | null = null;
  for (let t = changedAt + 1; t <= changedAt + probeLimit; t += 1) {
    if (compactAt !== null && t === compactAt) compactIndex(pipeline, t, notifyCacheOnCompaction);
    const p = probe(pipeline, BRUNO, t);
    if (!p.cited && citationWindow === null) citationWindow = t - changedAt;
    if (!p.inText && contentWindow === null) contentWindow = t - changedAt;
    if (citationWindow !== null && contentWindow !== null) break;
  }
  return { scenario, changedAt, citationWindow, contentWindow, probeLimit, note };
}

export function measureWindows(): WindowResult[] {
  const streaming = (): ScenarioOptions => defaultOptions();
  const batch = (): ScenarioOptions => {
    const o = defaultOptions();
    o.indexMode = 'batch';
    return o;
  };
  const noInvalidate = (base: ScenarioOptions): ScenarioOptions => {
    base.config = { ...base.config, invalidateCacheOnChange: false };
    return base;
  };

  return [
    measure(
      'revocation, streaming index, cache invalidated',
      streaming(),
      (p, at) => revoke(p, SECRET_DOC, 1, ['dana@northwind.example'], at),
      'The ACL metadata is rewritten in place; the embedding is untouched.',
    ),
    measure(
      'revocation, streaming index, cache NOT invalidated',
      noInvalidate(streaming()),
      (p, at) => revoke(p, SECRET_DOC, 1, ['dana@northwind.example'], at),
      'The index is correct and the answer is served from memory anyway.',
    ),
    measure(
      'deletion, streaming index, cache invalidated',
      streaming(),
      (p, at) => deleteDocument(p, SECRET_DOC, at),
      'A tombstone hides the chunk from the next query.',
    ),
    measure(
      'deletion, batch index, no compaction',
      batch(),
      (p, at) => deleteDocument(p, SECRET_DOC, at),
      'The tombstone is recorded and the chunk keeps being returned.',
    ),
    measure(
      'deletion, batch index, compaction at +15, cache not told',
      batch(),
      (p, at) => deleteDocument(p, SECRET_DOC, at),
      'Compaction empties the index and nothing evicts the answers already derived from it.',
      125,
      false,
    ),
    measure(
      'deletion, batch index, compaction at +15, cache told',
      batch(),
      (p, at) => deleteDocument(p, SECRET_DOC, at),
      'The window is the compaction interval, not the moment of the deletion request.',
      125,
      true,
    ),
  ];
}
