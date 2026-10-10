import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizationAge, matches, permits, sameTenant, withinFreshnessBound } from '../src/acl.ts';
import { ask } from '../src/pipeline.ts';
import { ALICE, BRUNO, CARMEN, buildPipeline, defaultOptions } from '../src/scenario.ts';

const NOW = 200;

function cited(ids: { documentId: string }[]): string[] {
  return ids.map((c) => c.documentId);
}

test('a user does not retrieve a highly similar document belonging to another user', () => {
  const p = buildPipeline(defaultOptions());
  const r = ask(p, {
    identity: ALICE,
    query: 'reimbursed at twice the standard rate',
    now: NOW,
    grants: [],
  });
  assert.ok(!cited(r.citations).includes('D-RESTRICTED'));
  // The point of the case is that the restricted document is the *better*
  // match. Confirm the query really does reach it for the reader who may see it.
  const q = ask(p.cache.keyMode() === 'identity-scoped' ? p : p, {
    identity: BRUNO,
    query: 'reimbursed at twice the standard rate',
    now: NOW,
    grants: [],
  });
  assert.ok(cited(q.citations).includes('D-RESTRICTED'));
  assert.equal(q.citations[0]?.documentId, 'D-RESTRICTED');
});

test('tenant isolation holds even when a group name exists in both tenants', () => {
  assert.ok(CARMEN.groups.includes('finance'));
  assert.ok(BRUNO.groups.includes('finance'));
  const p = buildPipeline(defaultOptions());
  const r = ask(p, { identity: CARMEN, query: 'quarterly close working days', now: NOW, grants: [] });
  assert.ok(!cited(r.citations).includes('D-FINANCE'));
});

test('the tenant check is independent of the ACL check', () => {
  const acl = { readers: [{ kind: 'group' as const, id: 'finance' }], effectiveAt: 0 };
  assert.ok(matches(CARMEN, { kind: 'group', id: 'finance' }));
  assert.ok(!sameTenant(CARMEN, 'northwind'));
  assert.ok(!permits(CARMEN, 'northwind', acl));
});

test('authorization age is the age of the oldest piece of evidence', () => {
  const acl = { readers: [], effectiveAt: 300 };
  // The identity was asserted at tick 100 and the ACL at 300; the evidence is
  // only as fresh as the staler of the two.
  assert.equal(authorizationAge(ALICE, acl, 400), 300);
});

test('a freshness bound refuses evidence older than the bound', () => {
  const acl = { readers: [], effectiveAt: 100 };
  assert.ok(withinFreshnessBound(ALICE, acl, 140, 50));
  assert.ok(!withinFreshnessBound(ALICE, acl, 200, 50));
  assert.ok(withinFreshnessBound(ALICE, acl, 1_000_000, null));
});

test('a stale-evidence refusal is total, not partial', () => {
  const o = defaultOptions();
  o.config = { ...o.config, retrieval: { topK: 3, maxAuthorizationAge: 50, enforceTenant: true } };
  const p = buildPipeline(o);
  const r = ask(p, {
    identity: BRUNO,
    query: 'reimbursed at twice the standard rate',
    now: 400,
    grants: [],
  });
  assert.equal(r.citations.length, 0);
  assert.equal(r.observation.refused, true);
});
