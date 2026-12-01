// Negative controls: three rules a team might write first, each reading one
// account's own rows. They must do measurably worse, and for a stated reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runBaseline } from "../src/baselines.ts";
import { detect, flaggedSet } from "../src/detect.ts";
import { confusion, falsePositivesByRole } from "../src/evaluate.ts";
import { buildGraph } from "../src/graph.ts";
import { buildWorld } from "../src/world.ts";

const w = buildWorld();
const g = buildGraph(w.observed, "firm");
const res = detect(g, "online");
const graphPrecision = confusion(w.observed, w.truth, flaggedSet(res)).precision;

test("control many-senders: flags landlords, merchants and letting agents, and has precision under 0.1", () => {
  const f = runBaseline(g, "many-senders", res);
  const fp = falsePositivesByRole(w.truth, f);
  assert.ok(fp.landlord > 0 && fp.merchant > 0 && fp["letting-agent"] > 0);
  assert.ok(confusion(w.observed, w.truth, f).precision < 0.1);
});

test("control high-outflow: flags payroll, landlords and merchants; precision under a quarter of the graph queries'", () => {
  const f = runBaseline(g, "high-outflow", res);
  const fp = falsePositivesByRole(w.truth, f);
  assert.ok(fp.payroll > 0 && fp.landlord > 0 && fp.merchant > 0);
  assert.ok(confusion(w.observed, w.truth, f).precision < graphPrecision / 4);
});

test("control pass-through-only: higher recall than the graph queries, but 119 of 120 shufflers swamp it", () => {
  const f = runBaseline(g, "pass-through-only", res);
  const c = confusion(w.observed, w.truth, f);
  const fp = falsePositivesByRole(w.truth, f);
  assert.ok(c.recall > confusion(w.observed, w.truth, flaggedSet(res)).recall);
  assert.equal(fp.shuffler, 119);
  assert.ok(c.precision < 0.3);
});
