// One decision, and the record of how it was reached.
//
// The envelope is the module's product. Everything else exists to fill it in.
// Its contract:
//
//   score    present if and only if the model was consulted
//   features present if and only if a row was read and accepted
//   versions always present, all five, whatever happened
//   shadow   never binding, and the type says so
//
// Article 8 owns the deadline: how long each stage may take, what is reserved
// for giving up, and what the fallback costs. This module owns what the
// decision is made *of*.

import { evaluateRules } from "./rules.ts";
import { bandFor, fallbackDecision, RANK, type DecisionPolicy } from "./policy.ts";
import { score as scoreWith } from "./model.ts";
import type { OnlineFeatureStore } from "./onlinestore.ts";
import type {
  Decision, DecisionEnvelope, EvidenceVersions, ModelSpec, Ms,
  ReasonCode, RuleId, RulePolicy, ShadowRecord, Txn,
} from "./types.ts";

export interface DecideContext {
  readonly store: OnlineFeatureStore;
  readonly model: ModelSpec;
  readonly challenger: ModelSpec | null;
  readonly rulePolicy: RulePolicy;
  readonly policy: DecisionPolicy;
  readonly eventViewVersion: string;
}

export function decide(txn: Txn, ctx: DecideContext, atMs: Ms): DecisionEnvelope {
  const versions: EvidenceVersions = {
    eventViewVersion: ctx.eventViewVersion,
    featureSetVersion: ctx.model.trainedOn.featureSetVersion,
    modelVersion: `${ctx.model.name}/${ctx.model.version}`,
    rulePolicyVersion: ctx.rulePolicy.version,
    decisionPolicyVersion: ctx.policy.version,
  };
  const base = {
    txnId: txn.txnId,
    entityId: txn.entityId,
    decidedAtMs: atMs,
    versions,
  };

  const row = ctx.store.read(txn.entityId, atMs);
  if (row === null) {
    return {
      ...base,
      decision: fallbackDecision(ctx.policy, txn.amountMinor),
      reason: "FALLBACK_NO_FEATURES",
      firedRules: [],
      score: null,
      features: null,
      featureAgeMs: null,
      degraded: ["NO_FEATURE_ROW"],
      shadow: null,
    };
  }

  const ageMs = atMs - row.asOfMs;
  if (ageMs > ctx.policy.maxFeatureAgeMs) {
    return {
      ...base,
      decision: fallbackDecision(ctx.policy, txn.amountMinor),
      reason: "FALLBACK_STALE_FEATURES",
      firedRules: [],
      score: null,
      features: null,
      featureAgeMs: ageMs,
      degraded: ["FEATURE_ROW_STALE"],
      shadow: null,
    };
  }

  const features = {
    entityId: row.entityId,
    asOfMs: row.asOfMs,
    featureSetVersion: row.featureSetVersion,
    values: row.values,
  };
  const s = scoreWith(ctx.model, row.values);
  const outcome = evaluateRules(ctx.rulePolicy, {
    values: row.values,
    amountMinor: txn.amountMinor,
  });

  const banded = bandFor(ctx.policy, s);
  let decision: Decision = banded;
  let reason: ReasonCode =
    banded === "APPROVE" ? "SCORE_BELOW_APPROVE"
    : banded === "DECLINE" ? "SCORE_ABOVE_DECLINE"
    : "SCORE_IN_REVIEW_BAND";

  // A rule may only make the decision stricter. A rule that could approve what
  // the model declined would be a silent override with no owner.
  if (outcome.strongest !== null && RANK[outcome.strongest] > RANK[decision]) {
    decision = outcome.strongest;
    reason = outcome.strongest === "DECLINE" ? "RULE_DECLINE" : "RULE_REVIEW";
  }

  let shadow: ShadowRecord | null = null;
  if (ctx.challenger !== null) {
    const cs = scoreWith(ctx.challenger, row.values);
    shadow = {
      challengerModelVersion: `${ctx.challenger.name}/${ctx.challenger.version}`,
      challengerScore: cs,
      challengerDecision: bandFor(ctx.policy, cs),
      bound: false,
    };
  }

  return {
    ...base,
    decision,
    reason,
    firedRules: outcome.fired as readonly RuleId[],
    score: s,
    features,
    featureAgeMs: ageMs,
    degraded: [],
    shadow,
  };
}

/** Decisions that put the transaction in front of a control: review or decline. */
export function isAlert(d: Decision): boolean {
  return d !== "APPROVE";
}
