// Deadline arithmetic. Pure functions, so these are equalities.

import test from "node:test";
import assert from "node:assert/strict";

import { budgetFrom, budgetSlackMs, isFeasible, planStage, remainingMs } from "../src/budget.ts";
import type { Stage } from "../src/types.ts";

const STAGES: Readonly<Record<Stage, number>> = {
  FEATURES: 25, INFERENCE: 40, POLICY: 5,
};
const T = 1_000_000;
const B = budgetFrom(T, 100, 10, STAGES);

test("remaining is the distance to the deadline and goes negative past it", () => {
  assert.equal(remainingMs(B, T), 100);
  assert.equal(remainingMs(B, T + 100), 0);
  assert.equal(remainingMs(B, T + 140), -40);
});

test("a stage with room runs at its nominal allowance", () => {
  const p = planStage(B, "FEATURES", T);
  assert.equal(p.mode, "START");
  assert.equal(p.allowanceMs, 25);
});

test("a stage runs at its nominal allowance at the exact boundary", () => {
  // remaining 35 == nominal 25 + reserve 10. The boundary belongs to START.
  const p = planStage(B, "FEATURES", T + 65);
  assert.equal(p.mode, "START");
  assert.equal(p.allowanceMs, 25);
});

test("deadline propagation clips a timeout to the surplus over the reserve", () => {
  // remaining 30; nominal 25 plus reserve 10 does not fit; 20 does.
  const p = planStage(B, "FEATURES", T + 70);
  assert.equal(p.mode, "START_CLIPPED");
  assert.equal(p.allowanceMs, 20);
});

test("a stage is not started when only the reserve is left", () => {
  const p = planStage(B, "FEATURES", T + 90);
  assert.equal(p.mode, "SKIP_NO_BUDGET");
  assert.equal(p.allowanceMs, 0);
});

test("one millisecond above the reserve is still worth spending", () => {
  const p = planStage(B, "FEATURES", T + 89);
  assert.equal(p.mode, "START_CLIPPED");
  assert.equal(p.allowanceMs, 1);
});

test("a stage is not started after the deadline has already passed", () => {
  const p = planStage(B, "INFERENCE", T + 120);
  assert.equal(p.mode, "SKIP_NO_BUDGET");
  assert.equal(p.remainingMs, -20);
});

test("an allowance never exceeds what remains after the reserve", () => {
  // The property the whole design rests on: whatever the plan says, obeying
  // it cannot consume the reserve.
  for (let offset = 0; offset <= 140; offset += 1) {
    for (const stage of ["FEATURES", "INFERENCE", "POLICY"] as Stage[]) {
      const p = planStage(B, stage, T + offset);
      const rem = remainingMs(B, T + offset);
      assert.ok(
        p.allowanceMs <= Math.max(rem - B.fallbackReserveMs, 0),
        `stage ${stage} at +${offset}: allowance ${p.allowanceMs} > surplus ${rem - B.fallbackReserveMs}`,
      );
    }
  }
});

test("slack reports an over-committed budget before any request runs", () => {
  assert.equal(budgetSlackMs(B, T), 100 - 70 - 10);
  assert.ok(isFeasible(B, T));
  // The same budget, started 25 ms late, no longer fits.
  assert.equal(budgetSlackMs(B, T + 25), -5);
  assert.ok(!isFeasible(B, T + 25));
});
