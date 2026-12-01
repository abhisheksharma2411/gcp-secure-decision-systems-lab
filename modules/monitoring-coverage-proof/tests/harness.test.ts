// Guards on the harness itself. If fault injection silently did nothing, every
// "the check caught it" result below would be a check catching nothing. These
// tests prove each planted fault really changes what reaches the monitoring store.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runScenario, scenarioById } from "../src/scenarios.ts";
import { GAP_START_DAY } from "../src/world.ts";

const clean = runScenario(scenarioById("C0"));

test("harness: in the clean month every mapped ledger row lands exactly once", () => {
  const mapped = clean.ledger.filter((t) => t.code !== "INT_TRANSFER");
  assert.equal(clean.store.length, mapped.length);
  assert.equal(new Set(clean.store.map((r) => r.txId)).size, mapped.length);
});

test("harness: in the clean month every landed row is evaluated by at least one alerting rule", () => {
  const alerting = (ids: string[]): boolean => ids.some((id) => id !== "R-RECORD-CHECK");
  assert.ok(clean.store.every((r) => alerting(r.evaluatedBy)));
});

test("harness: G1 really books P2P_EXT, and none of it lands", () => {
  const r = runScenario(scenarioById("G1"));
  assert.ok(r.ledger.some((t) => t.code === "P2P_EXT"));
  assert.equal(r.store.filter((x) => x.code === "P2P_EXT").length, 0);
});

test("harness: G2 really stops the check-deposit feed from the gap day", () => {
  const r = runScenario(scenarioById("G2"));
  assert.equal(r.store.filter((x) => x.source === "rdc" && x.day >= GAP_START_DAY).length, 0);
  assert.ok(r.store.some((x) => x.source === "rdc" && x.day < GAP_START_DAY));
});

test("harness: G3 rows still land, but the P2P rule stops evaluating them", () => {
  const r = runScenario(scenarioById("G3"));
  const late = r.store.filter((x) => x.code === "P2P_NETWORK" && x.day >= GAP_START_DAY);
  assert.ok(late.length > 0);
  assert.ok(late.every((x) => !x.evaluatedBy.includes("R-P2P-VELOCITY")));
  assert.ok(late.every((x) => x.evaluatedBy.includes("R-RECORD-CHECK")));
});

test("harness: G4 keeps the ACH row count per day equal while losing and duplicating rows", () => {
  const r = runScenario(scenarioById("G4"));
  const day = GAP_START_DAY;
  const ledgerAch = r.ledger.filter((t) => t.source === "ach" && t.day === day).length;
  const storeAch = r.store.filter((x) => x.source === "ach" && x.day === day);
  assert.equal(storeAch.length, ledgerAch);
  assert.ok(new Set(storeAch.map((x) => x.txId)).size < ledgerAch);
});

test("harness: G7 domestic ACH rows land and are touched only by the record check", () => {
  const r = runScenario(scenarioById("G7"));
  const dom = r.store.filter((x) => x.code.startsWith("ACH_DOM") && x.day >= GAP_START_DAY);
  assert.ok(dom.length > 0);
  assert.ok(dom.every((x) => x.evaluatedBy.length === 1 && x.evaluatedBy[0] === "R-RECORD-CHECK"));
});

test("harness: L1 rows for the late day arrive after the day has ended", () => {
  const r = runScenario(scenarioById("L1"));
  const lateRows = r.store.filter((x) => x.source === "wire" && x.day === "2027-03-20");
  assert.ok(lateRows.length > 0);
  assert.ok(lateRows.every((x) => x.arrivedAtHour > 24));
});

test("harness: the run is deterministic", () => {
  const a = runScenario(scenarioById("GALL"));
  const b = runScenario(scenarioById("GALL"));
  assert.deepEqual(a.signature, b.signature);
  assert.equal(a.alerts.length, b.alerts.length);
  assert.deepEqual(a.coverage.totals, b.coverage.totals);
});
