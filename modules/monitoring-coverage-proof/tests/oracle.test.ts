// The count-based check against the per-transaction oracle. They share no helper,
// so if the grouping or counting in coverage.ts were wrong they would disagree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCoverage } from "../src/coverage.ts";
import { oracleGapKeys } from "../src/oracle.ts";
import { GRACE_HOURS, MONTH_END_CHECK, SCENARIOS, oracleFor, runScenario, scenarioById } from "../src/scenarios.ts";

const gapKeys = (rows: { day: string; code: string; status: string }[]): string[] =>
  rows.filter((r) => r.status === "gap").map((r) => `${r.day}|${r.code}`).sort();

for (const s of SCENARIOS.filter((x) => x.checkAt.day === MONTH_END_CHECK.day)) {
  test(`oracle ${s.id}: per-transaction oracle and count-based check flag the same (day, code) pairs`, () => {
    const run = runScenario(s);
    assert.deepEqual(gapKeys(run.coverage.rows), oracleFor(run));
  });
}

test("oracle: L1 checked at month end agrees too (the late rows have landed)", () => {
  const run = runScenario(scenarioById("L1"));
  const report = checkCoverage({ ledger: run.ledger, store: run.store, inventory: run.inventory, asOf: MONTH_END_CHECK, graceHours: GRACE_HOURS });
  assert.deepEqual(gapKeys(report.rows), oracleGapKeys(run.ledger, run.store, run.inventory));
  assert.equal(gapKeys(report.rows).length, 0);
});

test("oracle has teeth: it disagrees with a check that skips the screening comparison", () => {
  const run = runScenario(scenarioById("G3"), "no-screen-compare");
  assert.notDeepEqual(gapKeys(run.coverage.rows), oracleFor(run));
});

test("oracle has teeth: it disagrees with a check that counts raw rows instead of distinct ids", () => {
  const run = runScenario(scenarioById("G4"), "no-distinct");
  assert.notDeepEqual(gapKeys(run.coverage.rows), oracleFor(run));
});
