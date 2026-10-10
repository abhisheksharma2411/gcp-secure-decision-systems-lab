// Tiers, thresholds, freshness, and the fallback table.

import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_POLICY, decideFallback, decideFromScore, isFresh, riskTier } from "../src/policy.ts";
import { MODEL_V1, MODEL_V2, score } from "../src/model.ts";
import type { FeatureRow, Transaction } from "../src/types.ts";

const txn = (amountMinor: number): Transaction => ({
  transactionId: "t", entityId: "e", amountMinor,
  eventTimeMs: 0, receivedAtMs: 0,
});

const row: FeatureRow = {
  rowKey: "e#0", entityId: "e", asOfMs: 0, featureSetVersion: "fs",
  txnCount1h: 6, distinctMerchants1h: 5, amountSum1hMinor: 140_000,
};

test("exposure tiers partition the amount range at their boundaries", () => {
  assert.equal(riskTier(txn(1), DEFAULT_POLICY), "LOW_EXPOSURE");
  assert.equal(riskTier(txn(5_000), DEFAULT_POLICY), "LOW_EXPOSURE");
  assert.equal(riskTier(txn(5_001), DEFAULT_POLICY), "MEDIUM_EXPOSURE");
  assert.equal(riskTier(txn(50_000), DEFAULT_POLICY), "MEDIUM_EXPOSURE");
  assert.equal(riskTier(txn(50_001), DEFAULT_POLICY), "HIGH_EXPOSURE");
});

test("the fallback differs by tier and never depends on a lookup", () => {
  const r = "FALLBACK_NO_FEATURES" as const;
  assert.equal(decideFallback(txn(2_000), DEFAULT_POLICY, r).decision, "APPROVE");
  assert.equal(decideFallback(txn(20_000), DEFAULT_POLICY, r).decision, "REVIEW");
  assert.equal(decideFallback(txn(200_000), DEFAULT_POLICY, r).decision, "DECLINE");
});

test("the fallback carries the reason it was taken", () => {
  const out = decideFallback(txn(2_000), DEFAULT_POLICY, "FALLBACK_STALE_FEATURES");
  assert.equal(out.reason, "FALLBACK_STALE_FEATURES");
});

test("score thresholds are closed on the decline side and open on the approve side", () => {
  assert.equal(decideFromScore(0.2999, DEFAULT_POLICY).decision, "APPROVE");
  assert.equal(decideFromScore(0.30, DEFAULT_POLICY).decision, "REVIEW");
  assert.equal(decideFromScore(0.7499, DEFAULT_POLICY).decision, "REVIEW");
  assert.equal(decideFromScore(0.75, DEFAULT_POLICY).decision, "DECLINE");
});

test("freshness is measured at the moment of use, not of retrieval", () => {
  const asOf = 1_000;
  assert.ok(isFresh(asOf, asOf + 5_000, DEFAULT_POLICY));
  assert.ok(!isFresh(asOf, asOf + 5_001, DEFAULT_POLICY));
});

test("the scorer is a pure function of its inputs", () => {
  const a = score(MODEL_V1, txn(30_000), row);
  const b = score(MODEL_V1, txn(30_000), row);
  assert.equal(a, b);
  assert.equal(a, 0.589);
});

test("a model version change moves the score without touching the features", () => {
  const v1 = score(MODEL_V1, txn(30_000), row);
  const v2 = score(MODEL_V2, txn(30_000), row);
  assert.notEqual(v1, v2);
  assert.equal(decideFromScore(v1, DEFAULT_POLICY).decision, "REVIEW");
  assert.equal(decideFromScore(v2, DEFAULT_POLICY).decision, "DECLINE");
});

test("an imputed empty history scores as the quietest possible entity", () => {
  // Why `impute-missing-features` is a defect and not a convenience: the
  // all-zero row is the most approval-shaped input the model can be given.
  const empty: FeatureRow = {
    ...row, txnCount1h: 0, distinctMerchants1h: 0, amountSum1hMinor: 0,
  };
  const real = score(MODEL_V1, txn(80_000), row);
  const imputed = score(MODEL_V1, txn(80_000), empty);
  assert.ok(imputed < real, `imputed ${imputed} should score below real ${real}`);
  assert.equal(decideFromScore(imputed, DEFAULT_POLICY).decision, "APPROVE");
});
