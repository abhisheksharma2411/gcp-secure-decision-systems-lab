// Scope is derived from the graph. Nothing can declare itself out.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  EgressDenied,
  assertEgress,
  classifyAll,
  classifyComponent,
  egressWouldDeny,
  inScope,
  scopeReport,
} from "../src/boundary.ts";
import { EGRESS_RULES, NARROW, WIDE } from "../src/fixtures.ts";
import type { Boundary } from "../src/types.ts";

function scopeOf(b: Boundary, id: string): string {
  const found = classifyAll(b).find((c) => c.component === id);
  assert.ok(found, `no such component: ${id}`);
  return found.scope;
}

test("B1 a component that holds account data is in the cardholder data environment", () => {
  assert.equal(scopeOf(NARROW, "token-service"), "CDE");
  assert.equal(scopeOf(WIDE, "checkout-web"), "CDE");
});

test("B2 moving the account number earlier shrinks the boundary but never to one component", () => {
  const wide = scopeReport(WIDE);
  const narrow = scopeReport(NARROW);
  assert.equal(wide.cde, 5);
  // Two, not one: the hosted payment field handles the digits before the
  // token service ever sees them.
  assert.equal(narrow.cde, 2);
  assert.ok(narrow.outOfScope > wide.outOfScope);
});

test("B3 the key project is in scope because it serves the boundary, not because it holds data", () => {
  const km = classifyAll(NARROW).find((c) => c.component === "key-management");
  assert.equal(km?.scope, "SECURITY_IMPACTING");
  assert.match(km?.because ?? "", /security service/);
});

test("B4 the build pipeline is in scope because it decides what runs inside", () => {
  const build = classifyAll(NARROW).find((c) => c.component === "build-pipeline");
  assert.equal(build?.scope, "SECURITY_IMPACTING");
  assert.match(build?.because ?? "", /what runs inside/);
});

test("B5 tokenization never reaches zero in-scope components", () => {
  const narrow = inScope(NARROW);
  assert.ok(narrow.length >= 4, `expected a floor of in-scope components, got ${narrow.length}`);
  const ids = narrow.map((c) => c.component);
  for (const required of ["payment-fields", "token-service", "key-management", "audit-sink", "build-pipeline"]) {
    assert.ok(ids.includes(required), `${required} must remain in scope`);
  }
});

test("B6 a component the boundary writes account data to joins the boundary", () => {
  // analytics-export receives a WRITE carrying ACCOUNT_NUMBER in WIDE.
  assert.equal(scopeOf(WIDE, "analytics-export"), "CDE");
  // The same component receives only tokens in NARROW.
  assert.equal(scopeOf(NARROW, "analytics-export"), "OUT_OF_SCOPE");
});

test("B7 one added connection pulls an out-of-scope component back in", () => {
  const widened: Boundary = {
    components: NARROW.components,
    connections: [
      ...NARROW.connections,
      // A reporting job is given read access to the token service "just for
      // the migration".
      { from: "catalog-service", to: "token-service", direction: "READ", carries: "TOKEN" },
    ],
  };
  assert.equal(scopeOf(NARROW, "catalog-service"), "OUT_OF_SCOPE");
  assert.equal(scopeOf(widened, "catalog-service"), "CONNECTED_TO");
});

test("B8 the component count falls and the project count does not", () => {
  const wide = scopeReport(WIDE);
  const narrow = scopeReport(NARROW);
  // Nine components in scope become six.
  assert.equal(wide.total - wide.outOfScope, 9);
  assert.equal(narrow.total - narrow.outOfScope, 6);
  // And the number of projects under assessment is unchanged, because
  // tokenization removed the analytics project and added a dedicated one.
  assert.equal(wide.projectsInScope.length, narrow.projectsInScope.length);
  assert.ok(wide.projectsInScope.includes("pay-analytics"));
  assert.ok(!narrow.projectsInScope.includes("pay-analytics"));
  assert.ok(narrow.projectsInScope.includes("pay-cde"));
  // The application project stays in scope either way: the checkout page
  // still configures the hosted field.
  assert.ok(narrow.projectsInScope.includes("pay-app"));
});

test("B9 egress is default deny and the refusal names both ends", () => {
  assertEgress(EGRESS_RULES, "token-service", "acquirer.example");
  try {
    assertEgress(EGRESS_RULES, "token-service", "metrics.vendor.example");
    assert.fail("expected a denial");
  } catch (err) {
    assert.ok(err instanceof EgressDenied);
    assert.equal(err.from, "token-service");
    assert.equal(err.to, "metrics.vendor.example");
  }
});

test("B10 a perimeter left in dry run reports the denial and permits the call", () => {
  const enforced = egressWouldDeny(EGRESS_RULES, "token-service", "metrics.vendor.example", true);
  const dryRun = egressWouldDeny(EGRESS_RULES, "token-service", "metrics.vendor.example", false);
  assert.deepEqual(enforced, { allowed: false, wouldDeny: true });
  assert.deepEqual(dryRun, { allowed: true, wouldDeny: true });
});

test("B11 classification is a pure function of the boundary it is given", () => {
  const a = classifyComponent(NARROW, NARROW.components.find((c) => c.id === "order-service")!);
  const b = classifyComponent(NARROW, NARROW.components.find((c) => c.id === "order-service")!);
  assert.deepEqual(a, b);
});
