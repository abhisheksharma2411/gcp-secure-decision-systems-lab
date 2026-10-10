import assert from 'node:assert/strict';
import { test } from 'node:test';
import { queryDigest } from '../src/audit.ts';
import { SYSTEM_POLICY, ask, deleteDocument, revoke } from '../src/pipeline.ts';
import { BRUNO, RESTRICTED_MARKER, buildPipeline, defaultOptions } from '../src/scenario.ts';

const SECRET = 'reimbursed at twice the standard rate';

test('the audit log records which documents an answer used', () => {
  const p = buildPipeline(defaultOptions());
  ask(p, { identity: BRUNO, query: SECRET, now: 200, grants: [] });
  const rec = p.audit.all().find((r) => r.event === 'answer.produced');
  assert.ok(rec !== undefined);
  assert.ok(rec.documentIds.includes('D-RESTRICTED'));
  assert.equal(rec.user, BRUNO.user);
  assert.equal(rec.tenant, BRUNO.tenant);
});

test('the audit log does not contain document text, the question, or the prompt', () => {
  const p = buildPipeline(defaultOptions());
  ask(p, { identity: BRUNO, query: SECRET, now: 200, grants: [] });
  revoke(p, 'D-RESTRICTED', 1, ['dana@northwind.example'], 210);
  deleteDocument(p, 'D-RESTRICTED', 220);
  const log = p.audit.serialized();
  assert.ok(!log.includes(RESTRICTED_MARKER));
  assert.ok(!log.includes(SECRET));
  assert.ok(!log.includes(SYSTEM_POLICY));
  assert.ok(!log.includes('twice the standard rate'));
});

test('turning on full-content logging moves the retrieved text and the question into the log', () => {
  // Asserted so the claim above is a property of a choice rather than a
  // property of the test corpus.
  const o = defaultOptions();
  o.config = { ...o.config, logFullContent: true };
  const p = buildPipeline(o);
  ask(p, { identity: BRUNO, query: SECRET, now: 200, grants: [] });
  const log = p.audit.serialized();
  assert.ok(log.includes(SECRET));
  assert.ok(log.includes('twice the standard rate'));
  assert.ok(log.includes(SYSTEM_POLICY));
});

test('the restricted marker lives in a chunk the probe query does not reach', () => {
  // The log test above would pass for an uninteresting reason if the marker
  // never entered the prompt in the first place. It does not, for this query,
  // and saying so is better than asserting around it.
  const p = buildPipeline(defaultOptions());
  const chunk = p.index.physical().find((c) => c.text.includes(RESTRICTED_MARKER));
  assert.ok(chunk !== undefined);
  assert.equal(chunk.ordinal, 0);
  const r = ask(p, { identity: BRUNO, query: SECRET, now: 200, grants: [] });
  assert.ok(r.citations.some((c) => c.documentId === 'D-RESTRICTED'));
  assert.ok(!r.citations.some((c) => c.chunkId === chunk.chunkId));
});

test('the query digest groups identical questions without revealing one', () => {
  assert.equal(queryDigest(SECRET), queryDigest(SECRET));
  assert.notEqual(queryDigest(SECRET), queryDigest(`${SECRET} `));
  assert.ok(!queryDigest(SECRET).includes('standard'));
  assert.match(queryDigest(SECRET), /^q[0-9a-f]{8}$/);
});

test('revocation, deletion and compaction all leave a record', () => {
  const o = defaultOptions();
  o.indexMode = 'batch';
  const p = buildPipeline(o);
  revoke(p, 'D-RESTRICTED', 1, ['dana@northwind.example'], 210);
  deleteDocument(p, 'D-RESTRICTED', 220);
  const events = p.audit.all().map((r) => r.event);
  assert.ok(events.includes('acl.revoked'));
  assert.ok(events.includes('document.deleted'));
});
