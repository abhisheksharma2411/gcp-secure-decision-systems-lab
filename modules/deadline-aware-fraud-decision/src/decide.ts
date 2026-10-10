// The orchestrator: one authorization, one deadline, one envelope.
//
// Everything here is deterministic. Time is a parameter, latency comes from a
// seeded stream, and the only state is what the store and the endpoint carry
// between calls within a run.

import type {
  Decision, DecisionEnvelope, Degradation, FeatureRow, ReasonCode,
  Stage, StageTrace, Transaction,
} from "./types.ts";
import type { Budget } from "./budget.ts";
import { planStage } from "./budget.ts";
import type { OnlineFeatureStore } from "./featurestore.ts";
import { windowStart } from "./featurestore.ts";
import type { ModelEndpoint } from "./model.ts";
import { score as scoreOf } from "./model.ts";
import type { Policy } from "./policy.ts";
import { decideFallback, decideFromScore, isFresh, riskTier } from "./policy.ts";
import type { LatencyProfile } from "./latency.ts";
import { draw } from "./latency.ts";

/**
 * A deliberate defect, used as a negative control.
 *
 * Each one removes a mechanism this module claims to need. If removing it
 * reddens nothing, the tests for that mechanism are measuring nothing.
 */
export type Mutation =
  /** Plan stages as though the fallback were free. */
  | "no-fallback-reserve"
  /** Hand every dependency its nominal timeout regardless of time left. */
  | "fixed-stage-timeouts"
  /** Act on features of any age. */
  | "no-staleness-check"
  /** One fallback for everything, ignoring exposure. */
  | "global-fail-open"
  /** Treat a missing feature row as an entity with no history. */
  | "impute-missing-features";

export const MUTATIONS: readonly Mutation[] = [
  "no-fallback-reserve",
  "fixed-stage-timeouts",
  "no-staleness-check",
  "global-fail-open",
  "impute-missing-features",
];

export interface DecideConfig {
  readonly budget: Budget;
  readonly policy: Policy;
  readonly store: OnlineFeatureStore;
  readonly endpoint: ModelEndpoint;
  /** Window size the streaming job aggregates over. */
  readonly featureWindowMs: number;
  /** Cost of running the policy stage itself. */
  readonly policyProfile: LatencyProfile;
  /** Cost of taking and emitting the fallback. Must fit inside the reserve. */
  readonly fallbackCostMs: number;
  readonly mutation?: Mutation | undefined;
}

const ZERO_HISTORY: Omit<FeatureRow, "rowKey" | "entityId" | "asOfMs" | "featureSetVersion"> = {
  txnCount1h: 0,
  distinctMerchants1h: 0,
  amountSum1hMinor: 0,
};

/** Apply a mutation to the budget, where the mutation is about budgeting. */
function effectiveBudget(cfg: DecideConfig): Budget {
  if (cfg.mutation === "no-fallback-reserve") {
    return { ...cfg.budget, fallbackReserveMs: 0 };
  }
  return cfg.budget;
}

function planFor(cfg: DecideConfig, budget: Budget, stage: Stage, nowMs: number) {
  if (cfg.mutation === "fixed-stage-timeouts") {
    // The common defect: a constant from a config file, applied whatever the
    // time actually left. It never skips, so the fallback has to run late.
    return {
      mode: "START" as const,
      allowanceMs: budget.stageBudgetMs[stage],
      remainingMs: budget.deadlineMs - nowMs,
    };
  }
  return planStage(budget, stage, nowMs);
}

/**
 * Decide one transaction.
 *
 * The shape to notice: every exit from the full path goes through the same
 * `emitFallback`, which charges the fallback its cost and stamps a reason.
 * There is no path out of this function that produces a decision without one.
 */
export function decide(
  txn: Transaction,
  cfg: DecideConfig,
  rng: () => number,
  expectedReads: number,
): DecisionEnvelope {
  const budget = effectiveBudget(cfg);
  const startedAtMs = txn.receivedAtMs;
  let now = startedAtMs;

  const stages: StageTrace[] = [];
  const degraded: Degradation[] = [];

  let row: FeatureRow | null = null;
  let featureStalenessMs: number | null = null;
  let scoreValue: number | null = null;
  let modelUsed = false;

  const tier = riskTier(txn, cfg.policy);

  const emit = (decision: Decision, reason: ReasonCode, path: "FULL" | "FALLBACK"): DecisionEnvelope => ({
    transactionId: txn.transactionId,
    decision,
    reason,
    path,
    riskTier: tier,
    deadlineMs: budget.deadlineMs,
    startedAtMs,
    emittedAtMs: now,
    remainingAtEmitMs: budget.deadlineMs - now,
    deadlineMet: now <= budget.deadlineMs,
    eventLagMs: txn.receivedAtMs - txn.eventTimeMs,
    score: scoreValue,
    featureSetVersion: row ? row.featureSetVersion : null,
    featureAsOfMs: row ? row.asOfMs : null,
    featureStalenessMs,
    modelId: modelUsed ? cfg.endpoint.config.spec.modelId : null,
    modelVersion: modelUsed ? cfg.endpoint.config.spec.modelVersion : null,
    policyVersion: cfg.policy.policyVersion,
    stages,
    degraded,
  });

  const emitFallback = (reason: ReasonCode): DecisionEnvelope => {
    now += cfg.fallbackCostMs;
    const outcome = cfg.mutation === "global-fail-open"
      ? { decision: "APPROVE" as Decision, reason }
      : decideFallback(txn, cfg.policy, reason);
    return emit(outcome.decision, outcome.reason, "FALLBACK");
  };

  // --- FEATURES -------------------------------------------------------------

  const fPlan = planFor(cfg, budget, "FEATURES", now);
  if (fPlan.mode === "SKIP_NO_BUDGET") {
    stages.push({
      stage: "FEATURES", startedAtMs: now, endedAtMs: now,
      allowanceMs: 0, spentMs: 0, outcome: "SKIPPED",
    });
    // Not FEATURES_MISSING: nothing was looked for. The store may well have
    // had the row. Conflating "absent" with "never asked" would make the
    // envelope's own degradation list unusable for diagnosis.
    degraded.push("FEATURES_SKIPPED");
    return emitFallback("FALLBACK_NO_BUDGET");
  }

  const read = cfg.store.read(
    txn.entityId,
    windowStart(txn.eventTimeMs, cfg.featureWindowMs),
    rng,
    expectedReads,
  );
  const fTimedOut = read.serviceTimeMs > fPlan.allowanceMs;
  const fSpent = fTimedOut ? fPlan.allowanceMs : read.serviceTimeMs;
  const fStart = now;
  now += fSpent;
  stages.push({
    stage: "FEATURES", startedAtMs: fStart, endedAtMs: now,
    allowanceMs: fPlan.allowanceMs, spentMs: fSpent,
    outcome: fTimedOut ? "TIMEOUT" : read.row ? "OK" : "MISS",
  });

  if (fTimedOut) {
    degraded.push("FEATURES_TIMED_OUT");
    return emitFallback("FALLBACK_NO_FEATURES");
  }

  if (!read.row) {
    degraded.push("FEATURES_MISSING");
    if (cfg.mutation !== "impute-missing-features") {
      return emitFallback("FALLBACK_NO_FEATURES");
    }
    // The defect: an absent row is read as an entity that has done nothing,
    // which is the single most approval-shaped input the model can receive.
    row = {
      rowKey: read.rowKey,
      entityId: txn.entityId,
      asOfMs: now,
      featureSetVersion: "imputed",
      ...ZERO_HISTORY,
    };
  } else {
    row = read.row;
  }

  featureStalenessMs = now - row.asOfMs;
  const fresh = cfg.mutation === "no-staleness-check"
    || isFresh(row.asOfMs, now, cfg.policy);
  if (!fresh) {
    // Known-unusable evidence, discovered before the inference budget has
    // been spent on it. Spending it anyway would buy a score that policy is
    // not allowed to act on, out of the time the fallback needs.
    degraded.push("FEATURES_STALE");
    return emitFallback("FALLBACK_STALE_FEATURES");
  }

  // --- INFERENCE ------------------------------------------------------------

  const iPlan = planFor(cfg, budget, "INFERENCE", now);
  if (iPlan.mode === "SKIP_NO_BUDGET") {
    stages.push({
      stage: "INFERENCE", startedAtMs: now, endedAtMs: now,
      allowanceMs: 0, spentMs: 0, outcome: "SKIPPED",
    });
    degraded.push("INFERENCE_SKIPPED");
    return emitFallback("FALLBACK_NO_BUDGET");
  }

  const service = cfg.endpoint.serviceTimeMs(rng);
  const iTimedOut = service > iPlan.allowanceMs;
  const iSpent = iTimedOut ? iPlan.allowanceMs : service;
  const iStart = now;
  now += iSpent;
  stages.push({
    stage: "INFERENCE", startedAtMs: iStart, endedAtMs: now,
    allowanceMs: iPlan.allowanceMs, spentMs: iSpent,
    outcome: iTimedOut ? "TIMEOUT" : "OK",
  });

  if (iTimedOut) {
    degraded.push("INFERENCE_TIMED_OUT");
    return emitFallback("FALLBACK_NO_SCORE");
  }

  scoreValue = scoreOf(cfg.endpoint.config.spec, txn, row);
  modelUsed = true;

  // --- POLICY ---------------------------------------------------------------

  const pPlan = planFor(cfg, budget, "POLICY", now);
  if (pPlan.mode === "SKIP_NO_BUDGET") {
    stages.push({
      stage: "POLICY", startedAtMs: now, endedAtMs: now,
      allowanceMs: 0, spentMs: 0, outcome: "SKIPPED",
    });
    degraded.push("POLICY_SKIPPED");
    return emitFallback("FALLBACK_NO_BUDGET");
  }

  const pService = draw(cfg.policyProfile, rng);
  const pTimedOut = pService > pPlan.allowanceMs;
  const pSpent = pTimedOut ? pPlan.allowanceMs : pService;
  const pStart = now;
  now += pSpent;
  stages.push({
    stage: "POLICY", startedAtMs: pStart, endedAtMs: now,
    allowanceMs: pPlan.allowanceMs, spentMs: pSpent,
    outcome: pTimedOut ? "TIMEOUT" : "OK",
  });

  if (pTimedOut) {
    // The only fallback that happens holding evidence. The score and the
    // model version stay in the envelope: they were obtained, and an envelope
    // that dropped them would describe a blinder decision than the one taken.
    // Not FALLBACK_NO_BUDGET: there may be plenty of deadline left. Policy
    // overran its own allowance, which is a different thing to diagnose.
    degraded.push("POLICY_TIMED_OUT");
    return emitFallback("FALLBACK_POLICY_INCOMPLETE");
  }

  const outcome = decideFromScore(scoreValue, cfg.policy);
  return emit(outcome.decision, outcome.reason, "FULL");
}
