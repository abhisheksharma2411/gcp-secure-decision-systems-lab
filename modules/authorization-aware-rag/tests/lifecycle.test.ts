import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cacheKey } from '../src/cache.ts';
import { ask, compactIndex, deleteDocument, revoke } from '../src/pipeline.ts';
import { ALICE, BRUNO, buildPipeline, defaultOptions } from '../src/scenario.ts';
import { measureWindows } from '../src/windows.ts';

const SECRET = 'reimbursed at twice the standard rate';

function sees(p: ReturnType<typeof buildPipeline>, identity: typeof BRUNO, at: number): boolean {
  const r = ask(p, { identity, query: SECRET, now: at, grants: [] });
  return r.citations.some((c) => c.documentId === 'D-RESTRICTED');
}

test('revoked access stops new retrieval within one tick', () => {
  const p = buildPipeline(defaultOptions());
  assert.ok(sees(p, BRUNO, 100));
  revoke(p, 'D-RESTRICTED', 1, ['dana@northwind.example'], 110);
  assert.ok(!sees(p, BRUNO, 111));
});

test('revocation rewrites index metadata without re-chunking', () => {
  const p = buildPipeline(defaultOptions());
  const before = p.index.physical().filter((c) => c.documentId === 'D-RESTRICTED');
  revoke(p, 'D-RESTRICTED', 1, ['dana@northwind.example'], 110);
  const after = p.index.physical().filter((c) => c.documentId === 'D-RESTRICTED');
  assert.equal(after.length, before.length);
  assert.deepEqual(
    after.map((c) => c.text),
    before.map((c) => c.text),
  );
  assert.deepEqual(after.map((c) => c.indexedAcl.readers.map((r) => r.id)), after.map(() => ['dana@northwind.example']));
});

test('a revocation that does not reach the cache never takes effect', () => {
  const o = defaultOptions();
  o.config = { ...o.config, invalidateCacheOnChange: false };
  const p = buildPipeline(o);
  assert.ok(sees(p, BRUNO, 100));
  revoke(p, 'D-RESTRICTED', 1, ['dana@northwind.example'], 110);
  // The index is correct. The answer is not, because nothing asked the index.
  assert.ok(sees(p, BRUNO, 150));
});

test('a deleted document leaves a streaming index within one tick', () => {
  const p = buildPipeline(defaultOptions());
  assert.ok(sees(p, BRUNO, 100));
  deleteDocument(p, 'D-RESTRICTED', 110);
  assert.ok(!sees(p, BRUNO, 111));
  assert.equal(p.index.live(111).filter((c) => c.documentId === 'D-RESTRICTED').length, 0);
});

test('a batch index keeps serving a tombstoned chunk until compaction', () => {
  const o = defaultOptions();
  o.indexMode = 'batch';
  const p = buildPipeline(o);
  deleteDocument(p, 'D-RESTRICTED', 110);
  assert.ok(p.index.live(120).some((c) => c.documentId === 'D-RESTRICTED'));
  compactIndex(p, 125, true);
  assert.ok(!p.index.live(126).some((c) => c.documentId === 'D-RESTRICTED'));
  assert.equal(p.index.physical().filter((c) => c.documentId === 'D-RESTRICTED').length, 0);
});

test('the measured deletion window is the compaction interval, not the request', () => {
  const rows = measureWindows();
  const told = rows.find((r) => r.scenario === 'deletion, batch index, compaction at +15, cache told');
  const notTold = rows.find((r) => r.scenario === 'deletion, batch index, compaction at +15, cache not told');
  assert.ok(told !== undefined && notTold !== undefined);
  assert.equal(told.contentWindow, 15);
  assert.equal(notTold.contentWindow, null);
});

test('the citation window and the content window are different numbers', () => {
  const rows = measureWindows();
  const noCompaction = rows.find((r) => r.scenario === 'deletion, batch index, no compaction');
  assert.ok(noCompaction !== undefined);
  assert.equal(noCompaction.citationWindow, 1);
  assert.equal(noCompaction.contentWindow, null);
});

test('the cache key carries identity and group membership', () => {
  const a = cacheKey('identity-scoped', ALICE, SECRET);
  const b = cacheKey('identity-scoped', BRUNO, SECRET);
  assert.notEqual(a, b);
  const regrouped = { ...ALICE, groups: [...ALICE.groups, 'finance'] };
  assert.notEqual(cacheKey('identity-scoped', regrouped, SECRET), a);
  // Group order must not change the key, or the cache silently stops working.
  const reordered = { ...ALICE, groups: ALICE.groups.slice().reverse() };
  assert.equal(cacheKey('identity-scoped', reordered, SECRET), a);
});

test('a query-only cache key hands one user another user document', () => {
  const o = defaultOptions();
  o.cacheMode = 'query-only';
  const p = buildPipeline(o);
  assert.ok(sees(p, BRUNO, 100));
  const r = ask(p, { identity: ALICE, query: SECRET, now: 101, grants: [] });
  assert.equal(r.cacheHit, true);
  assert.ok(r.citations.some((c) => c.documentId === 'D-RESTRICTED'));
});
