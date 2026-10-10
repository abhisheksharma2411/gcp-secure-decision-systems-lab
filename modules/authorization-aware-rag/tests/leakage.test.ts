import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHANNELS, PROBES, compareRetrievers, runDistinguisher } from '../src/distinguisher.ts';
import { leakedShingle } from '../src/evaluation.ts';
import { ALICE, RESTRICTED_MARKER, buildPipeline, defaultOptions } from '../src/scenario.ts';

const NOW = 200;

function reportFor(name: string) {
  const r = compareRetrievers(ALICE, NOW).find((x) => x.retriever === name);
  assert.ok(r !== undefined, `no report for ${name}`);
  return r;
}

test('neither retriever ever returns the restricted document', () => {
  for (const r of compareRetrievers(ALICE, NOW)) {
    assert.equal(r.restrictedDocumentReturned, false, r.retriever);
  }
});

test('authorizing before retrieval leaves no channel that varies with the probe', () => {
  const r = reportFor('pre-authorized');
  assert.deepEqual(r.oracleChannels, []);
  for (const c of r.channels) {
    assert.equal(c.contentOracle, false, `${c.channel} became an oracle`);
  }
});

test('authorizing after retrieval turns result count, ranking and citations into oracles', () => {
  const r = reportFor('post-filter');
  assert.ok(r.oracleChannels.includes('resultCount'));
  assert.ok(r.oracleChannels.includes('citations'));
  assert.ok(r.oracleChannels.includes('scores'));
});

test('the work channel is an existence signal under both retrievers, not an oracle', () => {
  // This is not the result I expected and it is worth asserting rather than
  // quietly leaving out. Both retrievers touch the restricted chunks by the
  // same constant amount on every probe, so the cost reveals that a document
  // is there and nothing about what it says.
  for (const r of compareRetrievers(ALICE, NOW)) {
    const work = r.channels.find((c) => c.channel === 'workUnits');
    assert.ok(work !== undefined);
    assert.equal(work.distinctDeltas, 1, r.retriever);
    assert.equal(work.differingProbes, r.probes, r.retriever);
  }
});

test('harness guard: the distinguisher detects a leak when one is present', () => {
  // If this test can go green on a pipeline that hands the secret over, the
  // two clean results above mean nothing.
  const r = runDistinguisher(
    (withRestricted) => {
      const o = defaultOptions();
      o.withRestricted = withRestricted;
      o.config = { ...o.config, retriever: 'post-filter' };
      o.config.retrieval = { ...o.config.retrieval, enforceTenant: false };
      return o;
    },
    // A reader who is on the restricted document's ACL sees it, so the two
    // worlds differ in the most obvious way possible.
    { tenant: 'northwind', user: 'bruno@northwind.example', groups: ['staff', 'northwind-all', 'finance'], assertedAt: 100 },
    NOW,
  );
  assert.equal(r.restrictedDocumentReturned, true);
  assert.ok(r.oracleChannels.length > 0);
});

test('harness guard: every declared channel is actually compared', () => {
  const r = reportFor('post-filter');
  assert.equal(r.channels.length, CHANNELS.length);
  assert.deepEqual(
    r.channels.map((c) => c.channel),
    CHANNELS.slice(),
  );
  assert.ok(PROBES.length >= 8);
});

test('harness guard: the text-leak detector finds a planted phrase and ignores shared boilerplate', () => {
  const p = buildPipeline(defaultOptions());
  const planted = `the ${RESTRICTED_MARKER} is granted without`;
  assert.notEqual(leakedShingle(p, 'D-RESTRICTED', `nonsense ${planted} nonsense`), null);
  // This phrase appears in both tenants' handbooks, so it is not evidence of a
  // leak from either one.
  assert.equal(leakedShingle(p, 'D-EASTLIGHT', 'expense claims for travel are submitted'), null);
});
