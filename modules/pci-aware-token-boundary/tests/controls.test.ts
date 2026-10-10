// Negative controls, and a guard on the harness that runs them.

import { test } from "node:test";
import assert from "node:assert/strict";

import { CHECKS, MUTATIONS, baselineGreen, rejectionFor, runControls } from "../src/controls.ts";

/** Which checks each mutation is required to turn red. */
const EXPECTED: Readonly<Record<string, string[]>> = {
  "no-op": [],
  "field-name-redaction-only": ["K1"],
  "raw-encoding-only": ["K2"],
  "grants-never-expire": ["K3"],
  "scope-declared-not-derived": ["K4"],
  "luhn-only-guard": ["K5"],
  "ciphertext-token-outside": ["K6"],
};

test("N1 every check passes with nothing removed", () => {
  assert.deepEqual(baselineGreen(), CHECKS.map((c) => c.id));
});

test("N2 each mutation turns exactly the named checks red", () => {
  for (const result of runControls()) {
    assert.deepEqual(result.reddened, EXPECTED[result.mutation], result.mutation);
  }
});

test("N3 no mutation is rejected as empty or blunt", () => {
  for (const result of runControls()) {
    assert.equal(result.rejected, null, `${result.mutation}: ${result.rejected}`);
  }
});

test("N4 every check is covered by at least one mutation", () => {
  const covered = new Set(runControls().flatMap((r) => r.reddened));
  for (const check of CHECKS) {
    assert.ok(covered.has(check.id), `${check.id} (${check.what}) is not covered by any mutation`);
  }
});

test("N5 the harness guard: a mutation that removes nothing is detected", () => {
  // The no-op is in the list specifically so this assertion has something to
  // make. If the runner silently reported red checks for an unchanged
  // variant, every result above would be meaningless.
  const noop = runControls().find((r) => r.mutation === "no-op")!;
  assert.deepEqual(noop.reddened, []);
  assert.equal(noop.rejected, null);
});

test("N6 the harness guard: blunt and empty mutations are rejected by the same rule", () => {
  const n = CHECKS.length;
  assert.equal(rejectionFor("blunt", CHECKS.map((c) => c.id), n), "blunt: reddened every check");
  assert.equal(rejectionFor("inert", [], n), "removed nothing");
  assert.equal(rejectionFor("useful", ["K1"], n), null);
  // The no-op is the one mutation allowed to redden nothing.
  assert.equal(rejectionFor("no-op", [], n), null);
});

test("N7 the mutation list and the expectation table do not drift apart", () => {
  assert.deepEqual(
    MUTATIONS.map((m) => m.id).sort(),
    Object.keys(EXPECTED).sort(),
  );
});
