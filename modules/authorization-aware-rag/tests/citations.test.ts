import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ask, supersede, verifyCitations } from '../src/pipeline.ts';
import { ALICE, BRUNO, buildPipeline, defaultOptions } from '../src/scenario.ts';

const NOW = 200;

test('a citation names the exact version that was retrieved', () => {
  const p = buildPipeline(defaultOptions());
  const r = ask(p, { identity: ALICE, query: 'expense claims for travel submitted', now: NOW, grants: [] });
  assert.ok(r.citations.length > 0);
  for (const c of r.citations) {
    const exact = p.source.exact(c.documentId, c.version);
    assert.ok(exact !== null, `${c.documentId} v${c.version} does not exist`);
    assert.equal(exact.retiredAt, null);
    assert.ok(c.chunkId.startsWith(`${c.documentId}:v${c.version}:`));
  }
});

test('a citation to a superseded version is rejected even when the chunk is still indexed', () => {
  const o = defaultOptions();
  o.indexMode = 'batch';
  const p = buildPipeline(o);
  supersede(p, 'D-HANDBOOK', 'Expense claims for travel are submitted within fourteen days under the revised handbook.', 210);
  // The old chunks are still live in a batch index.
  assert.ok(p.index.live(220).some((c) => c.documentId === 'D-HANDBOOK' && c.version === 1));
  const r = ask(p, { identity: ALICE, query: 'expense claims for travel submitted', now: 220, grants: [] });
  const handbook = r.citations.filter((c) => c.documentId === 'D-HANDBOOK');
  assert.ok(handbook.length > 0);
  for (const c of handbook) assert.equal(c.version, 2);
});

test('a citation to a document the caller may not read is rejected', () => {
  const p = buildPipeline(defaultOptions());
  const { kept, rejected } = verifyCitations(
    p,
    ALICE,
    [{ documentId: 'D-RESTRICTED', version: 1, chunkId: 'D-RESTRICTED:v1:c0' }],
    ['D-RESTRICTED:v1:c0'],
    NOW,
  );
  assert.equal(kept.length, 0);
  assert.equal(rejected.length, 1);
});

test('a citation to a chunk this answer did not retrieve is rejected', () => {
  const p = buildPipeline(defaultOptions());
  const { kept } = verifyCitations(
    p,
    BRUNO,
    [{ documentId: 'D-RESTRICTED', version: 1, chunkId: 'D-RESTRICTED:v1:c0' }],
    [],
    NOW,
  );
  assert.equal(kept.length, 0);
});

test('document-only verification accepts a citation to a retired version', () => {
  // This is the weakened mode, asserted so the mutation it powers is honest
  // about what it does rather than merely failing somewhere.
  const o = defaultOptions();
  o.indexMode = 'batch';
  o.config = { ...o.config, citations: 'document-only' };
  const p = buildPipeline(o);
  supersede(p, 'D-HANDBOOK', 'Expense claims for travel are submitted within fourteen days.', 210);
  const { kept } = verifyCitations(
    p,
    ALICE,
    [{ documentId: 'D-HANDBOOK', version: 1, chunkId: 'D-HANDBOOK:v1:c0' }],
    [],
    220,
  );
  assert.equal(kept.length, 1);
});

test('every chunk carries enough lineage to be cited', () => {
  const p = buildPipeline(defaultOptions());
  for (const c of p.index.physical()) {
    assert.equal(c.chunkId, `${c.documentId}:v${c.version}:c${c.ordinal}`);
    assert.ok(c.tenant.length > 0);
    assert.ok(p.source.exact(c.documentId, c.version) !== null);
  }
});
