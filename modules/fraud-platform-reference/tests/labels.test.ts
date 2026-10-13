// Labels: where they come from, when they arrive, and what the training set
// is allowed to do with them.

import test from "node:test";
import assert from "node:assert/strict";

import { DAY, DEFAULT_WORLD, HOUR, T0 } from "../src/generate.ts";
import { buildTrainingSet } from "../src/training.ts";
import { eventView, world } from "../src/pipeline.ts";
import type { LabelSource } from "../src/types.ts";

const w = world();
const view = eventView();

const OPTS = {
  fromMs: T0,
  toMs: T0 + 21 * DAY,
  labelCutoffMs: T0 + 73 * DAY,
  leak: "NONE" as const,
  ignoreLabelDelay: false,
  investigatorLabelsOnly: false,
  asOfResolver: null,
};

test("all three label sources occur, and only one of them is an observation", () => {
  const seen = new Set<LabelSource>();
  for (const g of w.truth.values()) seen.add(g.labelSource);
  assert.deepEqual([...seen].sort(), ["ASSUMED_GENUINE", "DISPUTE", "INVESTIGATOR"]);
});

test("an investigator label arrives in hours; a dispute takes weeks", () => {
  let inv = 0;
  let dis = 0;
  for (const [txnId, g] of w.truth) {
    const t = view.byTxn.get(txnId);
    if (!t) continue;
    const delay = g.knownAtMs - t.eventTimeMs;
    if (g.labelSource === "INVESTIGATOR") { inv += 1; assert.equal(delay, DEFAULT_WORLD.investigationMs); }
    if (g.labelSource === "DISPUTE") { dis += 1; assert.ok(delay > 24 * HOUR, `dispute after ${delay}`); }
  }
  assert.ok(inv > 100, `only ${inv} investigator labels`);
  assert.ok(dis > 100, `only ${dis} dispute labels`);
});

test("a fraud nobody disputed is labelled genuine, and the label is wrong", () => {
  let wrong = 0;
  for (const g of w.truth.values()) {
    if (g.labelFraud !== g.actualFraud) {
      wrong += 1;
      assert.equal(g.actualFraud, true, "only a missed fraud can be mislabelled");
      assert.equal(g.labelSource, "ASSUMED_GENUINE");
    }
  }
  assert.ok(wrong > 0, "no label is wrong, so the timeout rule is not being exercised");
});

test("the cutoff is enforced: no row carries a label that had not arrived", () => {
  const ts = buildTrainingSet(view, w.txns, w.truth, OPTS);
  for (const r of ts.rows) {
    const g = w.truth.get(r.txnId);
    assert.ok(g !== undefined);
    assert.ok(g.knownAtMs <= OPTS.labelCutoffMs, `${r.txnId} label arrived after the cutoff`);
  }
  assert.ok(ts.rows.length > 1_000);
});

test("moving the cutoff earlier removes rows and raises the positive share", () => {
  // The quantity the article is about: a fresher cut withholds negatives, not
  // positives, because the negative label is the one made by a timer.
  const late = buildTrainingSet(view, w.txns, w.truth, OPTS);
  const early = buildTrainingSet(view, w.txns, w.truth, {
    ...OPTS, labelCutoffMs: T0 + 30 * DAY,
  });
  assert.ok(early.rows.length < late.rows.length);
  const shareEarly = early.manifest.positives / early.rows.length;
  const shareLate = late.manifest.positives / late.rows.length;
  assert.ok(shareEarly > shareLate * 2, `${shareEarly} vs ${shareLate}`);
});

test("the manifest reports what was built, including when it was built wrong", () => {
  const leaky = buildTrainingSet(view, w.txns, w.truth, { ...OPTS, leak: "FUTURE_WINDOW" });
  assert.equal(leaky.manifest.pointInTime, false);
  assert.equal(leaky.manifest.rows, leaky.rows.length);
  const clean = buildTrainingSet(view, w.txns, w.truth, OPTS);
  assert.equal(clean.manifest.pointInTime, true);
  assert.equal(clean.manifest.servedAligned, false);
  assert.equal(
    clean.manifest.positives,
    clean.rows.filter((r) => r.y === 1).length,
    "the manifest's positive count is counted a second way here",
  );
});

test("keeping only investigator labels keeps almost nothing", () => {
  const only = buildTrainingSet(view, w.txns, w.truth, { ...OPTS, investigatorLabelsOnly: true });
  const all = buildTrainingSet(view, w.txns, w.truth, OPTS);
  assert.ok(only.rows.length < all.rows.length / 100);
  assert.equal(only.manifest.bySource.DISPUTE, 0);
  assert.equal(only.manifest.bySource.ASSUMED_GENUINE, 0);
});
