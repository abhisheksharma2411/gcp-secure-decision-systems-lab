// Who may reverse a token, and for how long.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AccessDenied,
  AccessPlane,
  DETOKENIZE,
  READ_TRUNCATED,
  TOKENIZE,
  shortLived,
  storedKeyCredential,
} from "../src/access.ts";
import type { Entitlement } from "../src/access.ts";
import type { Grant } from "../src/types.ts";
import { HOUR, T0 } from "../src/fixtures.ts";

const RESOURCE = "token-service";

const STANDING: Grant[] = [
  { principal: "checkout-sa@lab.invalid", role: "roles/lab.tokenizer", resource: RESOURCE, expiresAtMs: null, justification: null },
  { principal: "support-sa@lab.invalid", role: "roles/lab.truncatedReader", resource: RESOURCE, expiresAtMs: null, justification: null },
];

const DISPUTE: Entitlement = {
  id: "detokenize-for-dispute",
  requesters: ["analyst@lab.invalid"],
  roles: ["roles/lab.detokenizer"],
  resource: RESOURCE,
  maxDurationMs: 4 * HOUR,
  justificationRequired: true,
  approverRequired: true,
};

function plane(): AccessPlane {
  return new AccessPlane(STANDING, [DISPUTE]);
}

const analyst = { id: "analyst@lab.invalid", kind: "human" as const };

test("A1 a workload that may tokenize may not detokenize", () => {
  const p = plane();
  const cred = shortLived("checkout-sa@lab.invalid", RESOURCE, T0, HOUR);
  p.authorizeWorkload(cred, TOKENIZE, RESOURCE, T0 + 60_000);
  assert.throws(() => p.authorizeWorkload(cred, DETOKENIZE, RESOURCE, T0 + 60_000), AccessDenied);
});

test("A2 an unenrolled workload cannot tokenize at all", () => {
  const p = plane();
  const cred = shortLived("reporting-sa@lab.invalid", RESOURCE, T0, HOUR);
  assert.throws(() => p.authorizeWorkload(cred, TOKENIZE, RESOURCE, T0 + 60_000), AccessDenied);
});

test("A3 an expired credential is refused even when the role is still held", () => {
  const p = plane();
  const cred = shortLived("checkout-sa@lab.invalid", RESOURCE, T0, HOUR);
  p.authorizeWorkload(cred, TOKENIZE, RESOURCE, T0 + HOUR - 1);
  assert.throws(() => p.authorizeWorkload(cred, TOKENIZE, RESOURCE, T0 + HOUR), AccessDenied);
});

test("A4 a credential with no expiry is refused rather than treated as long-lived", () => {
  const p = plane();
  const key = storedKeyCredential("checkout-sa@lab.invalid", RESOURCE, T0);
  try {
    p.authorizeWorkload(key, TOKENIZE, RESOURCE, T0 + 10 * 365 * 24 * HOUR);
    assert.fail("expected a refusal");
  } catch (err) {
    assert.ok(err instanceof AccessDenied);
    assert.equal(err.reason, "credential has no expiry");
  }
});

test("A5 a credential minted for another audience does not work here", () => {
  const p = plane();
  const cred = shortLived("checkout-sa@lab.invalid", "analytics-export", T0, HOUR);
  assert.throws(() => p.authorizeWorkload(cred, TOKENIZE, RESOURCE, T0 + 1), AccessDenied);
});

test("A6 a temporary grant works during its window and stops afterwards", () => {
  const p = plane();
  p.requestGrant("detokenize-for-dispute", analyst, 2 * HOUR, T0, "dispute 4471", "lead@lab.invalid");
  p.authorizeHuman(analyst, DETOKENIZE, RESOURCE, T0 + HOUR);
  assert.throws(() => p.authorizeHuman(analyst, DETOKENIZE, RESOURCE, T0 + 3 * HOUR), AccessDenied);
});

test("A7 nobody revokes the grant; it simply stops", () => {
  const p = plane();
  const granted = p.requestGrant("detokenize-for-dispute", analyst, 2 * HOUR, T0, "dispute 4471", "lead@lab.invalid");
  assert.equal(granted.length, 1);
  assert.equal(p.effectiveGrants(analyst.id, T0 + HOUR).length, 1);
  assert.equal(p.effectiveGrants(analyst.id, T0 + 3 * HOUR).length, 0);
});

test("A8 the entitlement refuses a request that skips justification, approval or duration", () => {
  const p = plane();
  assert.throws(() => p.requestGrant("detokenize-for-dispute", analyst, 2 * HOUR, T0, null, "lead@lab.invalid"), AccessDenied);
  assert.throws(() => p.requestGrant("detokenize-for-dispute", analyst, 2 * HOUR, T0, "why", null), AccessDenied);
  assert.throws(() => p.requestGrant("detokenize-for-dispute", analyst, 9 * HOUR, T0, "why", "lead@lab.invalid"), AccessDenied);
  assert.throws(
    () => p.requestGrant("detokenize-for-dispute", { id: "stranger@lab.invalid", kind: "human" }, HOUR, T0, "why", "lead@lab.invalid"),
    AccessDenied,
  );
});

test("A9 a support reader sees the truncated form and never the value", () => {
  const p = plane();
  const cred = shortLived("support-sa@lab.invalid", RESOURCE, T0, HOUR);
  p.authorizeWorkload(cred, READ_TRUNCATED, RESOURCE, T0 + 1);
  assert.throws(() => p.authorizeWorkload(cred, DETOKENIZE, RESOURCE, T0 + 1), AccessDenied);
});

test("A10 every attempt is recorded, including the ones that were refused", () => {
  const p = plane();
  const cred = shortLived("reporting-sa@lab.invalid", RESOURCE, T0, HOUR);
  assert.throws(() => p.authorizeWorkload(cred, DETOKENIZE, RESOURCE, T0 + 1), AccessDenied);
  p.requestGrant("detokenize-for-dispute", analyst, HOUR, T0, "dispute 4471", "lead@lab.invalid");
  p.authorizeHuman(analyst, DETOKENIZE, RESOURCE, T0 + 60_000);

  const trail = p.auditFor(RESOURCE);
  assert.equal(trail.length, 3);
  assert.deepEqual(trail.map((e) => e.outcome), ["DENY", "ALLOW", "ALLOW"]);
  assert.equal(trail[0]!.principal, "reporting-sa@lab.invalid");
  assert.equal(trail[1]!.action, "grant:detokenize-for-dispute");
  assert.equal(trail[2]!.reason, "held role");
});

test("A11 the audit trail carries the justification the grant was issued under", () => {
  const p = plane();
  const granted = p.requestGrant("detokenize-for-dispute", analyst, HOUR, T0, "dispute 4471", "lead@lab.invalid");
  assert.equal(granted[0]!.justification, "dispute 4471");
});
