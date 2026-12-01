// Negative controls: the detectors people already run, applied to the same
// planted gaps. The claim under test is narrow. These signals measure something
// real, but not coverage, so most planted gaps leave them quiet.
//
// Where a detector DOES catch a gap, the test says so too. The point is not that
// alert volume is useless; it is that it only sees gaps loud enough to move it.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { DetectorId } from "../src/detectors.ts";
import { runScenario, scenarioById, type ScenarioId } from "../src/scenarios.ts";

const fired = (id: ScenarioId, d: DetectorId): boolean => runScenario(scenarioById(id)).detectors[d].firedDays.length > 0;

test("control: no detector fires on the clean month", () => {
  for (const d of ["alert-volume", "total-row-floor", "metric-absence", "per-source-rows"] as DetectorId[]) {
    assert.equal(fired("C0", d), false, d);
  }
});

test("control: alert volume misses the new code, the dropped feed and the silent filter (G1, G2, G3)", () => {
  for (const id of ["G1", "G2", "G3"] as ScenarioId[]) assert.equal(fired(id, "alert-volume"), false, id);
});

test("control: alert volume misses all three at once (GALL)", () => {
  assert.equal(fired("GALL", "alert-volume"), false);
});

test("control: alert volume misses the offsetting loss, the paused rule and the expired exemption (G4, G6, E1)", () => {
  for (const id of ["G4", "G6", "E1"] as ScenarioId[]) assert.equal(fired(id, "alert-volume"), false, id);
});

test("control: alert volume DOES catch the loud gaps (G5 card feed, G7 ACH rescope)", () => {
  assert.equal(fired("G5", "alert-volume"), true);
  assert.equal(fired("G7", "alert-volume"), true);
});

test("control: a total-row floor catches only the card feed stopping", () => {
  for (const id of ["G1", "G2", "G3", "G4", "G6", "G7", "E1"] as ScenarioId[]) assert.equal(fired(id, "total-row-floor"), false, id);
  assert.equal(fired("G5", "total-row-floor"), true);
});

test("control: metric absence cannot see a code that never wrote a data point (G1)", () => {
  assert.equal(fired("G1", "metric-absence"), false);
});

test("control: metric absence catches whole feeds stopping (G2, G5) and nothing subtler", () => {
  assert.equal(fired("G2", "metric-absence"), true);
  assert.equal(fired("G5", "metric-absence"), true);
  for (const id of ["G3", "G4", "G6", "G7", "E1"] as ScenarioId[]) assert.equal(fired(id, "metric-absence"), false, id);
});

test("control: metric absence fires on a feed that is merely late (L1), which is not a coverage gap", () => {
  assert.equal(fired("L1", "metric-absence"), true);
});

test("control: per-source row counts miss the offsetting pair (G4) because the totals agree", () => {
  assert.equal(fired("G4", "per-source-rows"), false);
});

test("control: per-source row counts miss every gap where rows land but nobody looks (G3, G6, G7)", () => {
  for (const id of ["G3", "G6", "G7"] as ScenarioId[]) assert.equal(fired(id, "per-source-rows"), false, id);
});

test("control: per-source row counts do catch missing rows (G1, G2, G5)", () => {
  for (const id of ["G1", "G2", "G5"] as ScenarioId[]) assert.equal(fired(id, "per-source-rows"), true, id);
});
