// The decision envelope: what it must record, and what it must never claim.

import test from "node:test";
import assert from "node:assert/strict";

import { MATRIX, runCase, runMatrix } from "../src/scenarios.ts";
import { DEFAULT_WORKLOAD, runWorkload } from "../src/workload.ts";
import { MODEL_V2 } from "../src/model.ts";

test("every authorization receives a decision before its deadline", () => {
  // The core invariant. It is asserted per case in the matrix; this asserts it
  // over the whole population as well, which is where an unlucky combination
  // of draws would show up.
  const w = runWorkload(DEFAULT_WORKLOAD);
  assert.equal(w.stats.decisions, DEFAULT_WORKLOAD.n);
  assert.equal(w.stats.deadlineMisses, 0);
  for (const e of w.envelopes) {
    assert.ok(e.deadlineMet, `${e.transactionId} emitted ${-e.remainingAtEmitMs} ms late`);
  }
});

test("no decision is emitted without a reason", () => {
  const w = runWorkload(DEFAULT_WORKLOAD);
  for (const e of w.envelopes) {
    assert.ok(e.reason.length > 0);
    assert.equal(e.path === "FALLBACK", e.reason.startsWith("FALLBACK_"));
  }
});

test("an envelope carries a score if and only if inference completed", () => {
  // The first version of this test asserted that no fallback carries a score,
  // and it was wrong: policy can overrun after inference has already returned
  // one. An envelope that named a model it did not consult would be worse
  // than one that named nothing, but so would an envelope that discarded a
  // score it did obtain. The invariant is the biconditional, not the blanket.
  const w = runWorkload(DEFAULT_WORKLOAD);
  for (const e of w.envelopes) {
    const ran = e.stages.some((s) => s.stage === "INFERENCE" && s.outcome === "OK");
    assert.equal(e.score !== null, ran, e.transactionId);
    assert.equal(e.modelVersion !== null, ran, e.transactionId);
    assert.equal(e.modelId !== null, ran, e.transactionId);
  }
});

test("a fallback taken before inference carries no score", () => {
  const w = runWorkload(DEFAULT_WORKLOAD);
  for (const e of w.envelopes) {
    if (!e.degraded.some((d) => d.startsWith("FEATURES_") || d.startsWith("INFERENCE_"))) continue;
    assert.equal(e.score, null, e.transactionId);
    assert.equal(e.modelVersion, null, e.transactionId);
  }
});

test("the policy-timeout fallback keeps the evidence it obtained", () => {
  const e = runCase(MATRIX.find((c) => c.id === "C15")!).envelope;
  assert.equal(e.path, "FALLBACK");
  assert.deepEqual([...e.degraded], ["POLICY_TIMED_OUT"]);
  assert.notEqual(e.score, null);
  assert.equal(e.modelVersion, "1.3.0");
});

test("a full-path envelope carries every version it used", () => {
  const w = runWorkload(DEFAULT_WORKLOAD);
  for (const e of w.envelopes) {
    if (e.path !== "FULL") continue;
    assert.notEqual(e.score, null);
    assert.equal(e.modelVersion, "1.3.0");
    assert.equal(e.featureSetVersion, "fs-2026.09");
    assert.equal(e.policyVersion, "2026.10.1");
    assert.notEqual(e.featureAsOfMs, null);
  }
});

test("a skipped lookup is not recorded as a missing row", () => {
  // C10 never reads the store. Reporting FEATURES_MISSING would tell an
  // operator to go and look at data that was never consulted.
  const r = runCase(MATRIX.find((c) => c.id === "C10")!);
  assert.deepEqual([...r.envelope.degraded], ["FEATURES_SKIPPED"]);
  assert.equal(r.envelope.stages[0]?.outcome, "SKIPPED");
  assert.equal(r.envelope.stages.length, 1);
});

test("a timed-out stage is charged its full allowance", () => {
  const r = runCase(MATRIX.find((c) => c.id === "C08")!);
  const inference = r.envelope.stages.find((s) => s.stage === "INFERENCE")!;
  assert.equal(inference.outcome, "TIMEOUT");
  assert.equal(inference.spentMs, inference.allowanceMs);
});

test("the elapsed time is the sum of the stages plus lag plus the fallback", () => {
  for (const c of MATRIX) {
    const e = runCase(c).envelope;
    const spent = e.stages.reduce((a, s) => a + s.spentMs, 0);
    const fallbackCost = e.path === "FALLBACK" ? 4 : 0;
    assert.equal(
      e.emittedAtMs - e.startedAtMs, spent + fallbackCost,
      `${c.id}: stage times do not account for the elapsed time`,
    );
  }
});

test("a model version change is visible in the envelope", () => {
  const v1 = runCase(MATRIX.find((c) => c.id === "C13")!).envelope;
  const v2 = runCase(MATRIX.find((c) => c.id === "C14")!).envelope;
  assert.equal(v1.modelVersion, "1.3.0");
  assert.equal(v2.modelVersion, MODEL_V2.modelVersion);
  assert.equal(v1.featureAsOfMs, v2.featureAsOfMs);
  assert.notEqual(v1.decision, v2.decision);
});

test("the matrix is deterministic across runs", () => {
  assert.deepEqual(
    runMatrix().map((r) => [r.id, r.envelope.decision, r.envelope.emittedAtMs]),
    runMatrix().map((r) => [r.id, r.envelope.decision, r.envelope.emittedAtMs]),
  );
});

test("the workload is deterministic across runs", () => {
  const a = runWorkload(DEFAULT_WORKLOAD).stats;
  const b = runWorkload(DEFAULT_WORKLOAD).stats;
  assert.deepEqual(a, b);
});
