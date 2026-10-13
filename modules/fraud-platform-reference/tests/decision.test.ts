// The envelope contract, and the four things that are not the same thing:
// score, rule outcome, policy decision, and the fallback.

import test from "node:test";
import assert from "node:assert/strict";

import { decide } from "../src/decide.ts";
import { buildEventView } from "../src/features.ts";
import { OnlineFeatureStore, DEFAULT_STORE } from "../src/onlinestore.ts";
import { bandFor, fallbackDecision, POLICY_2026_10_1 } from "../src/policy.ts";
import { evaluateRules, RULES_2026_10_1, RULES_2026_10_2 } from "../src/rules.ts";
import { DAY, T0 } from "../src/generate.ts";
import { runFor } from "../src/scenarios.ts";
import { DEFAULT_TRAIN, trainLogistic } from "../src/model.ts";
import type { Decision, ReasonCode, Txn } from "../src/types.ts";

const run = runFor(null);

/**
 * The reason-to-decision table, written out by hand.
 *
 * This is deliberately not derived from `policy.ts`. If the policy code and
 * the oracle shared a function, a wrong band boundary would produce a wrong
 * decision and a check that agreed with it.
 */
const ALLOWED: Record<ReasonCode, Decision[]> = {
  SCORE_BELOW_APPROVE: ["APPROVE"],
  SCORE_IN_REVIEW_BAND: ["REVIEW"],
  SCORE_ABOVE_DECLINE: ["DECLINE"],
  RULE_DECLINE: ["DECLINE"],
  RULE_REVIEW: ["REVIEW"],
  FALLBACK_NO_FEATURES: ["APPROVE", "REVIEW", "DECLINE"],
  FALLBACK_STALE_FEATURES: ["APPROVE", "REVIEW", "DECLINE"],
};

test("every decision is one the reason code permits", () => {
  for (const e of run.envelopes) {
    assert.ok(
      (ALLOWED[e.reason] as readonly Decision[]).includes(e.decision),
      `${e.txnId}: ${e.reason} cannot yield ${e.decision}`,
    );
  }
});

test("a score is present if and only if a feature row was used", () => {
  for (const e of run.envelopes) {
    assert.equal(e.score === null, e.features === null, e.txnId);
  }
});

test("a fallback names no model opinion and no feature values", () => {
  const fb = run.envelopes.filter((e) => e.reason.startsWith("FALLBACK"));
  assert.ok(fb.length > 0, "no fallback occurred, so the fallback path is untested");
  for (const e of fb) {
    assert.equal(e.score, null);
    assert.equal(e.features, null);
    assert.ok(e.degraded.length > 0);
  }
});

test("absent and stale are different findings with different names", () => {
  const reasons = new Set(run.envelopes.map((e) => e.reason));
  assert.ok(reasons.has("FALLBACK_NO_FEATURES"));
  assert.ok(reasons.has("FALLBACK_STALE_FEATURES"));
});

test("a rule never weakens a decision", () => {
  for (const e of run.envelopes) {
    if (e.score === null || e.firedRules.length === 0) continue;
    const banded = bandFor(POLICY_2026_10_1, e.score);
    const rank: Record<Decision, number> = { APPROVE: 0, REVIEW: 1, DECLINE: 2 };
    assert.ok(rank[e.decision] >= rank[banded], `${e.txnId} ${banded} -> ${e.decision}`);
  }
});

test("the fallback consults the amount and nothing else", () => {
  const p = POLICY_2026_10_1;
  assert.equal(fallbackDecision(p, p.lowExposureBelowMinor - 1), "APPROVE");
  assert.equal(fallbackDecision(p, p.highExposureAboveMinor + 1), "DECLINE");
  assert.equal(fallbackDecision(p, (p.lowExposureBelowMinor + p.highExposureAboveMinor) / 2), "REVIEW");
});

test("adding a rule to the policy can only add decisions, never remove them", () => {
  const input = {
    values: {
      txnCount1h: 4, txnCount24h: 9, distinctMerchants24h: 7,
      distinctDevices24h: 1, amountRatio7d: 4, amountSum1hMinor: 9_000,
    },
    amountMinor: 9_000,
  };
  const a = evaluateRules(RULES_2026_10_1, input);
  const b = evaluateRules(RULES_2026_10_2, input);
  for (const id of a.fired) assert.ok(b.fired.includes(id));
  assert.ok(b.fired.length >= a.fired.length);
});

test("a challenger score is recorded and cannot bind", () => {
  const shadowed = runFor(null);
  const model2 = trainLogistic(shadowed.training.rows, shadowed.training.manifest, {
    ...DEFAULT_TRAIN, version: "2.0.0", positiveWeight: 60,
  });
  const txn: Txn = {
    txnId: "probe", entityId: shadowed.envelopes[0]?.entityId ?? "ent-00000",
    deviceId: "d", merchantId: "m", amountMinor: 20_000,
    eventTimeMs: T0 + 72 * DAY,
  };
  const store = new OnlineFeatureStore(shadowed.view, DEFAULT_STORE);
  const env = decide(txn, {
    store,
    model: shadowed.model,
    challenger: model2,
    rulePolicy: RULES_2026_10_1,
    policy: POLICY_2026_10_1,
    eventViewVersion: shadowed.view.version,
  }, txn.eventTimeMs + 12);
  assert.ok(env.shadow !== null);
  assert.equal(env.shadow.bound, false);
  assert.equal(env.versions.modelVersion, `${shadowed.model.name}/${shadowed.model.version}`);
});

test("an empty store produces a fallback rather than a zero-filled feature row", () => {
  const view = buildEventView("v", []);
  const store = new OnlineFeatureStore(view, DEFAULT_STORE);
  const txn: Txn = {
    txnId: "t", entityId: "nobody", deviceId: "d", merchantId: "m",
    amountMinor: 90_000, eventTimeMs: T0 + 10 * DAY,
  };
  const env = decide(txn, {
    store,
    model: run.model,
    challenger: null,
    rulePolicy: RULES_2026_10_1,
    policy: POLICY_2026_10_1,
    eventViewVersion: view.version,
  }, txn.eventTimeMs + 12);
  assert.equal(env.reason, "FALLBACK_NO_FEATURES");
  assert.equal(env.decision, "DECLINE");
});
