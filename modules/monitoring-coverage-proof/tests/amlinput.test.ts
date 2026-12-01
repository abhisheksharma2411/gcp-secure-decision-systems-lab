// The AML AI input boundary. AML AI scores parties monthly from a Transaction
// table you build; nothing here models its scoring. The test is about the table:
// built from the ledger it is complete, built from the monitoring store it
// inherits every gap the store has.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAmlExport, checkAmlExport } from "../src/amlinput.ts";
import { SCENARIOS, runScenario, scenarioById } from "../src/scenarios.ts";

const MONTH = "2027-03";

test("aml input: an export built from the ledger is complete in every scenario", () => {
  for (const s of SCENARIOS) {
    const r = runScenario(s);
    const c = checkAmlExport(r.ledger, buildAmlExport("ledger", r.ledger, r.store, MONTH), MONTH);
    assert.equal(c.missingTotal, 0, s.id);
  }
});

test("aml input: an export built from the monitoring store loses the internal transfers even in a clean month", () => {
  const r = runScenario(scenarioById("C0"));
  const c = checkAmlExport(r.ledger, buildAmlExport("monitoring-store", r.ledger, r.store, MONTH), MONTH);
  assert.deepEqual(Object.keys(c.missingByCode), ["INT_TRANSFER"]);
});

test("aml input: an export built from the monitoring store inherits G1's unmapped code and G2's dropped feed", () => {
  const r = runScenario(scenarioById("GALL"));
  const c = checkAmlExport(r.ledger, buildAmlExport("monitoring-store", r.ledger, r.store, MONTH), MONTH);
  assert.ok((c.missingByCode.P2P_EXT ?? 0) > 0);
  assert.ok((c.missingByCode.RDC_DEPOSIT ?? 0) > 0);
});

test("aml input: G3's silent filter does not reach the export, because filtered rows still land", () => {
  const r = runScenario(scenarioById("G3"));
  const c = checkAmlExport(r.ledger, buildAmlExport("monitoring-store", r.ledger, r.store, MONTH), MONTH);
  assert.equal(c.missingByCode.P2P_NETWORK, undefined);
});
