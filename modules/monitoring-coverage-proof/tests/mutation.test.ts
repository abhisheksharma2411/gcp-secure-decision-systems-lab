// Mutation tests. The coverage scenarios all passed on their first run, which
// proves little when one author writes both the check and its expectations. So
// each part of the check is removed in turn, and SPECIFIC named scenarios must go
// red. A part whose removal reddens nothing is a part no scenario depends on.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Mutation } from "../src/coverage.ts";
import { SCENARIOS, runScenario, type ScenarioId } from "../src/scenarios.ts";

function reddened(m: Mutation): ScenarioId[] {
  return SCENARIOS.filter((s) => JSON.stringify(runScenario(s, m).signature) !== JSON.stringify([...s.expected].sort())).map((s) => s.id);
}

const EXPECTED: Record<Mutation, ScenarioId[]> = {
  "no-unknown-code": ["G1", "GALL"],
  "no-expiry": ["E1"],
  "no-ingest-compare": ["G2", "G4", "G5", "GALL"],
  "no-screen-compare": ["G3", "G6", "G7", "GALL"],
  "no-distinct": ["G4"],
  "no-grace": ["L1"],
  "any-rule-counts": ["G3", "G6", "G7", "GALL"],
};

for (const [m, ids] of Object.entries(EXPECTED) as [Mutation, ScenarioId[]][]) {
  test(`mutation ${m}: reddens exactly ${ids.join(", ")}`, () => {
    assert.deepEqual(reddened(m), ids);
  });
}

test("mutation guard: no mutation reddens the clean month", () => {
  for (const m of Object.keys(EXPECTED) as Mutation[]) assert.ok(!reddened(m).includes("C0"), m);
});

test("mutation guard: every mutation is targeted - it reddens something, and not every gap scenario", () => {
  const gaps = SCENARIOS.filter((s) => s.isGap).length;
  for (const m of Object.keys(EXPECTED) as Mutation[]) {
    const n = reddened(m).length;
    assert.ok(n > 0 && n < gaps, `${m} reddened ${n}`);
  }
});

test("mutation guard: every scenario except the clean month is reddened by at least one mutation", () => {
  const covered = new Set(Object.values(EXPECTED).flat());
  for (const s of SCENARIOS.filter((x) => x.id !== "C0")) assert.ok(covered.has(s.id), s.id);
});
