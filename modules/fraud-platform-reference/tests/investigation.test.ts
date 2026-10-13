// Investigation: minimisation, capacity, and the model's own determinism.

import test from "node:test";
import assert from "node:assert/strict";

import {
  dispositionsAsLabels, entityRef, FORBIDDEN_CASE_FIELDS, openCases, SHOWN_FIELDS,
} from "../src/cases.ts";
import { DAY, T0 } from "../src/generate.ts";
import { score, trainLogistic, DEFAULT_TRAIN } from "../src/model.ts";
import { runFor } from "../src/scenarios.ts";
import { FEATURE_NAMES } from "../src/types.ts";

const run = runFor(null);

test("a case record carries a reference that does not contain the identifier", () => {
  assert.ok(run.cases.opened.length > 0);
  for (const c of run.cases.opened) {
    assert.ok(c.entityRef.startsWith("ent#"));
    assert.ok(!c.entityRef.includes("ent-"));
    for (const f of FORBIDDEN_CASE_FIELDS) {
      assert.ok(!Object.prototype.hasOwnProperty.call(c, f), `case exposes ${f}`);
    }
  }
});

test("the reference is stable for one entity and different across entities", () => {
  assert.equal(entityRef("ent-00001", "s"), entityRef("ent-00001", "s"));
  assert.notEqual(entityRef("ent-00001", "s"), entityRef("ent-00002", "s"));
  assert.notEqual(entityRef("ent-00001", "s"), entityRef("ent-00001", "t"));
});

test("the record states which fields an investigator was shown", () => {
  for (const c of run.cases.opened) {
    assert.deepEqual([...c.shownFields], [...SHOWN_FIELDS]);
  }
});

test("capacity bounds the queue and the surplus is counted, not hidden", () => {
  assert.ok(run.cases.opened.length <= run.cases.capacity);
  assert.equal(run.cases.overCapacity, Math.max(0, run.cases.routed - run.cases.capacity));
  assert.ok(run.cases.overCapacity > 0,
    "the queue never exceeds capacity, so the capacity constraint is untested");
});

test("a closed case becomes a label hours later, not weeks later", () => {
  const labels = dispositionsAsLabels(run.cases.opened);
  assert.equal(labels.size, run.cases.opened.length);
  for (const c of run.cases.opened) {
    const l = labels.get(c.txnId);
    assert.ok(l !== undefined);
    assert.ok(l.knownAtMs - c.openedAtMs <= DAY);
  }
});

test("more capacity opens more cases and never fewer", () => {
  const fromMs = T0 + run.config.decideFromDay * DAY;
  const toMs = T0 + run.config.decideToDay * DAY;
  const small = openCases(run.envelopes, run.world.truth, fromMs, toMs,
    { capacityPerDay: 1, turnaroundMs: 3_600_000, referenceSalt: "s" });
  const large = openCases(run.envelopes, run.world.truth, fromMs, toMs,
    { capacityPerDay: 1_000, turnaroundMs: 3_600_000, referenceSalt: "s" });
  assert.ok(small.opened.length < large.opened.length);
  assert.equal(large.overCapacity, 0);
});

test("training twice on the same rows produces the same model", () => {
  const a = trainLogistic(run.training.rows.slice(0, 4_000), run.training.manifest, DEFAULT_TRAIN);
  const b = trainLogistic(run.training.rows.slice(0, 4_000), run.training.manifest, DEFAULT_TRAIN);
  assert.deepEqual(a.weights, b.weights);
  assert.equal(a.bias, b.bias);
});

test("the model standardises with statistics frozen at training time", () => {
  for (const n of FEATURE_NAMES) {
    assert.ok(Number.isFinite(run.model.mean[n]));
    assert.ok(run.model.sd[n] > 0, `${n} has zero spread`);
  }
  const zero = {} as Record<(typeof FEATURE_NAMES)[number], number>;
  for (const n of FEATURE_NAMES) zero[n] = 0;
  const s = score(run.model, zero);
  assert.ok(s > 0 && s < 1);
});

test("the model card records the set it was trained on", () => {
  assert.equal(run.model.trainedOn.rows, run.training.rows.length);
  assert.equal(run.model.trainedOn.pointInTime, true);
  assert.ok(run.model.trainedOn.labelCutoffMs > T0);
});
