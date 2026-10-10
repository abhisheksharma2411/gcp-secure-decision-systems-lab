// A deterministic synthetic workload.
//
// The scenario matrix answers "what happens in this exact situation". This
// file answers "what happens across a population", which is where percentiles
// and miss rates come from.
//
// Every latency profile below is an ASSUMPTION chosen to exercise the
// machinery, not a measurement of any Google Cloud product. docs/MODEL.md
// repeats this where it is harder to miss.

import type { Decision, DecisionEnvelope, RunStats, Stage, Transaction } from "./types.ts";
import type { Mutation } from "./decide.ts";
import { decide } from "./decide.ts";
import { budgetFrom } from "./budget.ts";
import { OnlineFeatureStore, type RowKeyDesign, windowStart } from "./featurestore.ts";
import { ModelEndpoint, MODEL_V1, type ModelSpec } from "./model.ts";
import { DEFAULT_POLICY, type Policy } from "./policy.ts";
import { draw, makeRng, summarise, type LatencyProfile } from "./latency.ts";
import {
  FALLBACK_COST_MS, FALLBACK_RESERVE_MS, FEATURE_WINDOW_MS,
  STAGE_BUDGET_MS, STORE_NODES, T0, TOTAL_BUDGET_MS,
} from "./scenarios.ts";

export const STORE_PROFILE: LatencyProfile = {
  baseMs: 4, jitterMs: 4, tailProb: 0.02, tailMs: 30, tailJitterMs: 25,
};
export const INFERENCE_PROFILE: LatencyProfile = {
  baseMs: 14, jitterMs: 10, tailProb: 0.03, tailMs: 45, tailJitterMs: 40,
};
export const POLICY_PROFILE: LatencyProfile = {
  baseMs: 1, jitterMs: 2, tailProb: 0.005, tailMs: 6, tailJitterMs: 4,
};
/** Transport lag between the network event and receipt by the decision service. */
export const LAG_PROFILE: LatencyProfile = {
  baseMs: 6, jitterMs: 8, tailProb: 0.03, tailMs: 45, tailJitterMs: 40,
};

export interface WorkloadConfig {
  readonly n: number;
  readonly seed: number;
  readonly design: RowKeyDesign;
  readonly fallbackReserveMs: number;
  readonly totalBudgetMs: number;
  readonly stageBudgetMs: Readonly<Record<Stage, number>>;
  readonly policy: Policy;
  readonly spec: ModelSpec;
  readonly mutation?: Mutation | undefined;
  /** Share of entities with no row in the online store. */
  readonly missingRowShare: number;
  /** Share of entities whose row is older than the policy allows. */
  readonly staleRowShare: number;
  readonly hotThresholdFactor: number;
  readonly hotPenalty: number;
}

export const DEFAULT_WORKLOAD: WorkloadConfig = {
  n: 2_000,
  seed: 20_261_001,
  design: "ENTITY_FIRST",
  fallbackReserveMs: FALLBACK_RESERVE_MS,
  totalBudgetMs: TOTAL_BUDGET_MS,
  stageBudgetMs: STAGE_BUDGET_MS,
  policy: DEFAULT_POLICY,
  spec: MODEL_V1,
  missingRowShare: 0.03,
  staleRowShare: 0.04,
  hotThresholdFactor: 1.5,
  hotPenalty: 4,
};

export interface WorkloadResult {
  readonly envelopes: readonly DecisionEnvelope[];
  readonly stats: RunStats;
  readonly hotReads: number;
  readonly nodeLoad: readonly { node: number; reads: number }[];
  readonly coldStarts: number;
}

/**
 * Run `n` independent authorizations.
 *
 * Independent is the simplification that matters: there is no concurrency
 * here, so queueing delay inside a dependency is modelled only as the tail of
 * its profile. A real endpoint's tail grows with its own queue, and this does
 * not reproduce that. MODEL.md says so again.
 */
export function runWorkload(cfg: WorkloadConfig): WorkloadResult {
  const rng = makeRng(cfg.seed);
  const store = new OnlineFeatureStore({
    nodes: STORE_NODES,
    design: cfg.design,
    profile: STORE_PROFILE,
    hotThresholdFactor: cfg.hotThresholdFactor,
    hotPenalty: cfg.hotPenalty,
    coldStartMs: 0,
  });
  const endpoint = new ModelEndpoint({
    spec: cfg.spec,
    profile: INFERENCE_PROFILE,
    coldStartMs: 0,
  });

  // Seed the store first, with its own generator, so that changing the
  // workload's latency draws does not change which rows exist.
  const seedRng = makeRng(cfg.seed ^ 0x5f5f);
  const txns: Transaction[] = [];
  const ws = windowStart(T0, FEATURE_WINDOW_MS);
  for (let i = 0; i < cfg.n; i += 1) {
    const entityId = `e-${i}`;
    const roll = seedRng();
    const counts = Math.floor(seedRng() * 11);
    const merchants = Math.min(counts, Math.floor(seedRng() * 9));
    const amountMinor = Math.round(200 + seedRng() ** 3 * 180_000);
    if (roll >= cfg.missingRowShare) {
      const stale = roll < cfg.missingRowShare + cfg.staleRowShare;
      store.put(entityId, ws, {
        entityId,
        asOfMs: T0 - (stale ? 20_000 : Math.round(seedRng() * 3_000)),
        featureSetVersion: "fs-2026.09",
        txnCount1h: counts,
        distinctMerchants1h: merchants,
        amountSum1hMinor: counts * 4_000,
      });
    }
    txns.push({
      transactionId: `t-${i}`,
      entityId,
      amountMinor,
      eventTimeMs: T0,
      receivedAtMs: T0 + draw(LAG_PROFILE, seedRng),
    });
  }

  const envelopes: DecisionEnvelope[] = [];
  for (const txn of txns) {
    envelopes.push(decide(txn, {
      budget: budgetFrom(
        txn.eventTimeMs, cfg.totalBudgetMs, cfg.fallbackReserveMs, cfg.stageBudgetMs,
      ),
      policy: cfg.policy,
      store,
      endpoint,
      featureWindowMs: FEATURE_WINDOW_MS,
      policyProfile: POLICY_PROFILE,
      fallbackCostMs: FALLBACK_COST_MS,
      mutation: cfg.mutation,
    }, rng, cfg.n));
  }

  return {
    envelopes,
    stats: summarise_(envelopes),
    hotReads: store.hotReads,
    nodeLoad: store.loadProfile(),
    coldStarts: endpoint.coldStarts,
  };
}

/**
 * Totals.
 *
 * End-to-end latency is measured from the network event, not from receipt,
 * because that is what the deadline is measured from. Measuring from receipt
 * would silently exclude transport lag from a number the article is about.
 */
function summarise_(envelopes: readonly DecisionEnvelope[]): RunStats {
  const endToEnd = envelopes.map((e) => e.emittedAtMs - (e.deadlineMs - TOTAL_BUDGET_MS));
  const inference = envelopes
    .map((e) => e.stages.find((s) => s.stage === "INFERENCE"))
    .filter((s) => s !== undefined && s.outcome === "OK")
    .map((s) => (s as { spentMs: number }).spentMs);

  const byDecision: Record<Decision, number> = { APPROVE: 0, REVIEW: 0, DECLINE: 0 };
  const byReason: Record<string, number> = {};
  let fallbacks = 0;
  let deadlineMisses = 0;
  for (const e of envelopes) {
    byDecision[e.decision] += 1;
    byReason[e.reason] = (byReason[e.reason] ?? 0) + 1;
    if (e.path === "FALLBACK") fallbacks += 1;
    if (!e.deadlineMet) deadlineMisses += 1;
  }

  return {
    decisions: envelopes.length,
    deadlineMisses,
    fallbacks,
    byDecision,
    byReason,
    endToEndMs: summarise(endToEnd),
    inferenceMs: summarise(inference),
  };
}
