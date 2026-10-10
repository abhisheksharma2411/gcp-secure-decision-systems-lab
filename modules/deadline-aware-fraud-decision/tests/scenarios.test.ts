// The matrix itself, and the negative controls that give it meaning.

import test from "node:test";
import assert from "node:assert/strict";

import { MATRIX, runCase, runMatrix } from "../src/scenarios.ts";
import { MUTATIONS } from "../src/decide.ts";

test("every case passes", () => {
  for (const r of runMatrix()) {
    assert.ok(r.passed, `${r.id} ${r.title}: ${r.failures.join("; ")}`);
  }
});

test("every case asserts that the deadline was met", () => {
  // A case that expected a miss would quietly licence one.
  for (const c of MATRIX) assert.equal(c.expect.deadlineMet, true, c.id);
});

test("case ids are unique and every case says what it covers", () => {
  const ids = new Set(MATRIX.map((c) => c.id));
  assert.equal(ids.size, MATRIX.length);
  for (const c of MATRIX) assert.ok(c.covers.length > 10, c.id);
});

test("every reason code the matrix can produce is produced by some case", () => {
  const seen = new Set(runMatrix().map((r) => r.envelope.reason));
  for (const want of [
    "SCORE_BELOW_APPROVE", "SCORE_IN_REVIEW_BAND", "SCORE_ABOVE_DECLINE",
    "FALLBACK_NO_FEATURES", "FALLBACK_STALE_FEATURES", "FALLBACK_NO_SCORE",
    "FALLBACK_POLICY_INCOMPLETE", "FALLBACK_NO_BUDGET",
  ]) {
    assert.ok(seen.has(want as never), `no case produces ${want}`);
  }
});

test("every fallback tier is exercised by some case", () => {
  const tiers = new Set(
    runMatrix().filter((r) => r.envelope.path === "FALLBACK").map((r) => r.envelope.riskTier),
  );
  assert.ok(tiers.has("LOW_EXPOSURE"));
  assert.ok(tiers.has("HIGH_EXPOSURE"));
});

// --- negative controls ------------------------------------------------------

const RED: Record<string, string[]> = {
  "no-fallback-reserve": ["C09", "C10"],
  "fixed-stage-timeouts": ["C09", "C10"],
  "no-staleness-check": ["C06"],
  "global-fail-open": ["C05", "C06", "C07", "C08", "C09", "C11", "C12", "C15"],
  "impute-missing-features": ["C04", "C05"],
};

for (const m of MUTATIONS) {
  test(`removing ${m} turns exactly its named cases red`, () => {
    const red = runMatrix(m).filter((r) => !r.passed).map((r) => r.id);
    assert.deepEqual(red, RED[m], `${m} reddened [${red.join(", ")}]`);
  });
}

test("no control is blunt enough to redden the whole matrix", () => {
  // "Everything broke" is not evidence that any particular case is doing
  // work. A control has to name the cases it is responsible for.
  for (const m of MUTATIONS) {
    const red = runMatrix(m).filter((r) => !r.passed);
    assert.ok(red.length > 0, `${m} reddened nothing`);
    assert.ok(red.length < MATRIX.length, `${m} reddened every case`);
  }
});

test("no control touches a case on the full path with fresh features", () => {
  // C01 is the healthy path. A control that breaks it is breaking the
  // machinery rather than the mechanism it claims to remove.
  for (const m of MUTATIONS) {
    assert.ok(runCase(MATRIX.find((c) => c.id === "C01")!, m).passed, m);
  }
});

test("the harness can tell a passing case from a failing one", () => {
  // Guard on the guard: if runCase could not fail, every assertion above
  // would be vacuous.
  const broken = { ...MATRIX[0]!, expect: { ...MATRIX[0]!.expect, decision: "DECLINE" as const } };
  const r = runCase(broken);
  assert.equal(r.passed, false);
  assert.ok(r.failures.some((f) => f.includes("decision")));
});
