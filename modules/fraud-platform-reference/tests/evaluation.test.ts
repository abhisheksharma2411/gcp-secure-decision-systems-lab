// Measurement: the arithmetic, and the rule that a label you did not have is
// a label you may not use.

import test from "node:test";
import assert from "node:assert/strict";

import {
  alertPrecisionAtK, confusion, evaluate, labelledAt, type LabelledDecision,
} from "../src/evaluate.ts";
import { parityReport, distributionShift } from "../src/parity.ts";
import { DAY, T0 } from "../src/generate.ts";
import { runFor, ALERT_BUDGET, MATURITY_DAY } from "../src/scenarios.ts";
import type { DecisionEnvelope, GroundTruth } from "../src/types.ts";

const run = runFor(null);

function opts(day: number, over: Partial<Parameters<typeof evaluate>[2]> = {}) {
  return {
    evaluatedAtMs: T0 + day * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
    ...over,
  };
}

test("confusion counts are computed from a table written out by hand", () => {
  const mk = (decision: "APPROVE" | "REVIEW" | "DECLINE", labelFraud: boolean): LabelledDecision => ({
    envelope: { decision } as DecisionEnvelope,
    labelFraud,
    labelSource: "DISPUTE",
    score: 0.5,
  });
  const rows = [
    mk("DECLINE", true), mk("REVIEW", true), mk("DECLINE", false),
    mk("APPROVE", false), mk("APPROVE", false), mk("APPROVE", true),
  ];
  assert.deepEqual(confusion(rows), { tp: 2, fp: 1, tn: 2, fn: 1 });
});

test("alert precision at k reads the top of the ranking and nothing else", () => {
  const mk = (score: number, labelFraud: boolean, txnId: string): LabelledDecision => ({
    envelope: { txnId, decision: "APPROVE" } as DecisionEnvelope,
    labelFraud, labelSource: "DISPUTE", score,
  });
  const rows = [mk(0.9, true, "a"), mk(0.8, false, "b"), mk(0.7, true, "c"), mk(0.1, true, "d")];
  assert.equal(alertPrecisionAtK(rows, 2), 0.5);
  assert.equal(alertPrecisionAtK(rows, 4), 0.75);
  assert.equal(alertPrecisionAtK(rows, 0), 0);
});

test("a label that had not arrived is not used", () => {
  const early = labelledAt(run.envelopes, run.world.truth, opts(run.config.decideToDay));
  for (const r of early) {
    const g = run.world.truth.get(r.envelope.txnId) as GroundTruth;
    assert.ok(g.knownAtMs <= T0 + run.config.decideToDay * DAY);
  }
  const late = labelledAt(run.envelopes, run.world.truth, opts(MATURITY_DAY));
  assert.ok(late.length > early.length * 50, `${early.length} -> ${late.length}`);
});

test("precision measured early is a statement about which labels arrive first", () => {
  const early = evaluate(run.envelopes, run.world.truth, opts(MATURITY_DAY - 17));
  const mature = evaluate(run.envelopes, run.world.truth, opts(MATURITY_DAY));
  assert.ok(early.precision > 0.8, `early precision ${early.precision}`);
  assert.ok(mature.precision < 0.4, `mature precision ${mature.precision}`);
  assert.ok(early.labelled * 20 < mature.labelled);
});

test("resolving a declined transaction as genuine flatters nothing and costs recall", () => {
  const honest = evaluate(run.envelopes, run.world.truth, opts(MATURITY_DAY));
  const censored = evaluate(run.envelopes, run.world.truth,
    opts(MATURITY_DAY, { countDeclinedAsGenuine: true }));
  assert.ok(censored.recall < honest.recall);
  assert.ok(censored.counts.tp < honest.counts.tp);
});

test("the parity report compares rows, not populations", () => {
  const p = parityReport(run.view, run.envelopes, run.eventTimeOf, "EVENT_TIME");
  const q = parityReport(run.view, run.envelopes, run.eventTimeOf, "SERVED_AS_OF");
  assert.equal(q.rowMismatchRate, 0, "replaying the served instant must reproduce the served value");
  assert.ok(p.rowMismatchRate > 0, "event-time alignment cannot match a lagging online store");
  const sum = p.byFeature.find((f) => f.feature === "amountSum1hMinor");
  assert.ok(sum !== undefined && sum.meanDelta !== 0);
});

test("a per-row skew of a few percent reads as a small distribution distance", () => {
  // The finding the monitoring section rests on, asserted rather than claimed.
  const serving = run.envelopes
    .filter((e) => e.features !== null)
    .map((e) => (e.features as NonNullable<typeof e.features>).values);
  const shift = distributionShift(run.training.rows.map((r) => r.x), serving);
  const worst = Math.max(...shift.map((s) => s.lInfinity));
  const rowRate = parityReport(run.view, run.envelopes, run.eventTimeOf, "EVENT_TIME").rowMismatchRate;
  assert.ok(rowRate > 0.02, `row mismatch ${rowRate}`);
  assert.ok(worst < 0.1, `distribution distance ${worst} is not small`);
});

test("a leak large enough to move the population is visible to the same statistic", () => {
  const leaked = runFor("leak-future-window");
  const serving = leaked.envelopes
    .filter((e) => e.features !== null)
    .map((e) => (e.features as NonNullable<typeof e.features>).values);
  const shift = distributionShift(leaked.training.rows.map((r) => r.x), serving);
  assert.ok(Math.max(...shift.map((s) => s.lInfinity)) > 0.5);
});
