import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCoverage } from "../src/coverage.ts";
import { GRACE_HOURS, SCENARIOS, runScenario, scenarioById } from "../src/scenarios.ts";
import { GAP_START_DAY } from "../src/world.ts";

// One named test per scenario: the coverage check must raise exactly the
// expected KIND:CODE findings, no more and no fewer. The mutation tests refer to
// these by scenario id.
for (const s of SCENARIOS) {
  test(`coverage ${s.id}: ${s.title}`, () => {
    const run = runScenario(s);
    assert.deepEqual(run.signature, [...s.expected].sort());
  });
}

test("coverage: every gap finding is on or after the day the gap was planted", () => {
  for (const s of SCENARIOS.filter((x) => x.isGap && x.id !== "E1")) {
    const run = runScenario(s);
    for (const r of run.coverage.rows) if (r.findings.length > 0) assert.ok(r.day >= GAP_START_DAY, `${s.id} ${r.day}`);
  }
});

test("coverage: E1 findings start the day after the exemption expires", () => {
  const run = runScenario(scenarioById("E1"));
  const days = run.coverage.rows.filter((r) => r.findings.includes("EXEMPTION_EXPIRED")).map((r) => r.day);
  assert.equal(days[0], "2027-03-21");
});

test("coverage: the clean month screens every non-exempt booked transaction, by count and by value", () => {
  const { totals } = runScenario(scenarioById("C0")).coverage;
  assert.equal(totals.screened, totals.ledgerCount);
  assert.equal(totals.screenedValueMinor, totals.ledgerValueMinor);
  assert.equal(totals.gapRows, 0);
});

test("coverage: a late day inside the grace period reads PENDING, not GAP", () => {
  const run = runScenario(scenarioById("L1"));
  const late = run.coverage.rows.filter((r) => r.day === "2027-03-20");
  assert.ok(late.length > 0);
  assert.ok(late.every((r) => r.status === "pending"));
});

test("coverage: the same late day reads COVERED once the rows have landed", () => {
  const run = runScenario(scenarioById("L1"));
  const report = checkCoverage({
    ledger: run.ledger, store: run.store, inventory: run.inventory,
    asOf: { day: "2027-03-31", hour: 0 }, graceHours: GRACE_HOURS,
  });
  const day = report.rows.filter((r) => r.day === "2027-03-20" && r.source === "wire");
  assert.ok(day.every((r) => r.status === "covered"));
});

test("coverage: checking before a day closes never produces a finding for that day", () => {
  const run = runScenario(scenarioById("GALL"));
  const report = checkCoverage({
    ledger: run.ledger, store: run.store, inventory: run.inventory,
    asOf: { day: GAP_START_DAY, hour: 23 }, graceHours: GRACE_HOURS,
  });
  assert.ok(report.rows.filter((r) => r.day >= "2027-03-14").every((r) => r.status === "pending"));
  assert.equal(report.totals.gapRows, 0);
});

test("coverage: the G1 gap is reported in value as well as count", () => {
  const row = runScenario(scenarioById("G1")).coverage.rows.find((r) => r.code === "P2P_EXT" && r.day === GAP_START_DAY);
  assert.ok(row);
  assert.ok(row.ledgerValueMinor > 0);
  assert.equal(row.screenedValueMinor, 0);
});
