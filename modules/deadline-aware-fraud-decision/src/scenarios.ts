// The scenario matrix, written as data.
//
// Each case fixes every latency, so a case's result is an exact value rather
// than a distribution. The statistical questions -- percentiles, miss rates,
// the reserve sweep -- live in scripts/report.ts and use the seeded profiles
// instead. Separating the two keeps the assertions here equalities.

import type { Decision, Degradation, DecisionEnvelope, ReasonCode, Stage } from "./types.ts";
import type { Mutation } from "./decide.ts";
import { decide } from "./decide.ts";
import { budgetFrom } from "./budget.ts";
import { OnlineFeatureStore, type RowKeyDesign } from "./featurestore.ts";
import { ModelEndpoint, MODEL_V1, MODEL_V2 } from "./model.ts";
import { DEFAULT_POLICY } from "./policy.ts";
import { makeRng, type LatencyProfile } from "./latency.ts";

/** A latency profile with no variance. Used by every matrix case. */
export function fixed(ms: number): LatencyProfile {
  return { baseMs: ms, jitterMs: 0, tailProb: 0, tailMs: ms, tailJitterMs: 0 };
}

/** The authorization deadline, relative to the network event. */
export const TOTAL_BUDGET_MS = 100;
export const FALLBACK_RESERVE_MS = 10;
export const FALLBACK_COST_MS = 4;
export const STAGE_BUDGET_MS: Readonly<Record<Stage, number>> = {
  FEATURES: 25,
  INFERENCE: 40,
  POLICY: 5,
};

export const FEATURE_WINDOW_MS = 60_000;
export const STORE_NODES = 4;

/** A fixed instant. Nothing in this module reads a real clock. */
export const T0 = Date.UTC(2026, 9, 1, 0, 0, 0);

export interface SeedRow {
  readonly txnCount1h: number;
  readonly distinctMerchants1h: number;
  readonly amountSum1hMinor: number;
  /** How old the row is at the moment of the event. */
  readonly ageMs: number;
  readonly featureSetVersion?: string;
}

export interface Expectation {
  readonly decision: Decision;
  readonly reason: ReasonCode;
  readonly path: "FULL" | "FALLBACK";
  readonly deadlineMet: boolean;
  readonly degraded: readonly Degradation[];
}

export interface ScenarioCase {
  readonly id: string;
  readonly title: string;
  readonly covers: string;
  readonly amountMinor: number;
  /** Transport lag: the deadline clock starts at the event, not at receipt. */
  readonly lagMs: number;
  readonly seedRow: SeedRow | null;
  readonly storeServiceMs: number;
  readonly inferenceServiceMs: number;
  readonly policyServiceMs: number;
  readonly endpointColdStartMs?: number;
  readonly storeColdStartMs?: number;
  readonly model?: "V1" | "V2";
  readonly design?: RowKeyDesign;
  /** Decisions for other entities run first, to load a node. */
  readonly prefill?: number;
  readonly expect: Expectation;
}

/** A healthy entity: one quiet authorization in the window. */
const QUIET: SeedRow = {
  txnCount1h: 1, distinctMerchants1h: 1, amountSum1hMinor: 2_000, ageMs: 800,
};

export const MATRIX: readonly ScenarioCase[] = [
  {
    id: "C01",
    title: "low-risk authorization on the full path",
    covers: "full path, fresh features, score below the approve threshold",
    amountMinor: 2_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "APPROVE", reason: "SCORE_BELOW_APPROVE", path: "FULL",
      deadlineMet: true, degraded: [],
    },
  },
  {
    id: "C02",
    title: "high-risk authorization on the full path",
    covers: "full path, score above the decline threshold",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: {
      txnCount1h: 9, distinctMerchants1h: 7, amountSum1hMinor: 310_000, ageMs: 600,
    },
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "SCORE_ABOVE_DECLINE", path: "FULL",
      deadlineMet: true, degraded: [],
    },
  },
  {
    id: "C03",
    title: "uncertain score lands in the review band",
    covers: "the model declining to be decisive is itself an outcome",
    amountMinor: 25_000,
    lagMs: 12,
    seedRow: {
      txnCount1h: 5, distinctMerchants1h: 4, amountSum1hMinor: 120_000, ageMs: 900,
    },
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "REVIEW", reason: "SCORE_IN_REVIEW_BAND", path: "FULL",
      deadlineMet: true, degraded: [],
    },
  },
  {
    id: "C04",
    title: "no feature row, low exposure",
    covers: "missing feature, fallback by tier, fail open",
    amountMinor: 2_000,
    lagMs: 12,
    seedRow: null,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "APPROVE", reason: "FALLBACK_NO_FEATURES", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_MISSING"],
    },
  },
  {
    id: "C05",
    title: "no feature row, high exposure",
    covers: "missing feature, fallback by tier, fail closed",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: null,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_FEATURES", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_MISSING"],
    },
  },
  {
    id: "C06",
    title: "feature row older than policy allows",
    covers: "staleness is checked before the inference budget is spent",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: { ...QUIET, ageMs: 9_000 },
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_STALE_FEATURES", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_STALE"],
    },
  },
  {
    id: "C07",
    title: "online store overruns its allowance",
    covers: "online-store timeout, fallback, deadline still met",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 40,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_FEATURES", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_TIMED_OUT"],
    },
  },
  {
    id: "C08",
    title: "model endpoint overruns its allowance",
    covers: "model timeout, fallback, deadline still met",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 60,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_SCORE", path: "FALLBACK",
      deadlineMet: true, degraded: ["INFERENCE_TIMED_OUT"],
    },
  },
  {
    id: "C09",
    title: "event lag leaves room for features but not for inference",
    covers: "deadline propagation clips a dependency timeout below its nominal",
    amountMinor: 80_000,
    lagMs: 78,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_SCORE", path: "FALLBACK",
      deadlineMet: true, degraded: ["INFERENCE_TIMED_OUT"],
    },
  },
  {
    id: "C10",
    title: "event lag leaves only the reserve",
    covers: "the full path is never started; the fallback still fits",
    amountMinor: 2_000,
    lagMs: 92,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    expect: {
      decision: "APPROVE", reason: "FALLBACK_NO_BUDGET", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_SKIPPED"],
    },
  },
  {
    id: "C11",
    title: "time-prefixed row keys concentrate reads on one node",
    covers: "hot key and skew, from row-key design rather than load",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    design: "TIME_FIRST",
    prefill: 7,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_FEATURES", path: "FALLBACK",
      deadlineMet: true, degraded: ["FEATURES_TIMED_OUT"],
    },
  },
  {
    id: "C12",
    title: "a cold endpoint misses its first decision",
    covers: "cold start is not a slow request, it is a different request",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    endpointColdStartMs: 55,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_NO_SCORE", path: "FALLBACK",
      deadlineMet: true, degraded: ["INFERENCE_TIMED_OUT"],
    },
  },
  {
    id: "C13",
    title: "model 1.3.0 on a mid-range entity",
    covers: "baseline for the version comparison",
    amountMinor: 30_000,
    lagMs: 12,
    seedRow: {
      txnCount1h: 6, distinctMerchants1h: 5, amountSum1hMinor: 140_000, ageMs: 700,
    },
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    model: "V1",
    expect: {
      decision: "REVIEW", reason: "SCORE_IN_REVIEW_BAND", path: "FULL",
      deadlineMet: true, degraded: [],
    },
  },
  {
    id: "C14",
    title: "model 2.0.0 on the same entity",
    covers: "a version change is visible in the envelope and in the outcome",
    amountMinor: 30_000,
    lagMs: 12,
    seedRow: {
      txnCount1h: 6, distinctMerchants1h: 5, amountSum1hMinor: 140_000, ageMs: 700,
    },
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 2,
    model: "V2",
    expect: {
      decision: "DECLINE", reason: "SCORE_ABOVE_DECLINE", path: "FULL",
      deadlineMet: true, degraded: [],
    },
  },
  {
    id: "C15",
    title: "policy overruns after the score is already in hand",
    covers: "a fallback that happens holding evidence, and keeps it",
    amountMinor: 80_000,
    lagMs: 12,
    seedRow: QUIET,
    storeServiceMs: 8,
    inferenceServiceMs: 20,
    policyServiceMs: 9,
    expect: {
      decision: "DECLINE", reason: "FALLBACK_POLICY_INCOMPLETE", path: "FALLBACK",
      deadlineMet: true, degraded: ["POLICY_TIMED_OUT"],
    },
  },
];

export interface CaseResult {
  readonly id: string;
  readonly title: string;
  readonly covers: string;
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly envelope: DecisionEnvelope;
}

/**
 * Run one case, optionally with a mutation applied.
 *
 * Everything the case needs is built here, so cases cannot leak state into one
 * another and a single case can be reproduced in isolation.
 */
export function runCase(c: ScenarioCase, mutation?: Mutation): CaseResult {
  const design: RowKeyDesign = c.design ?? "ENTITY_FIRST";
  const store = new OnlineFeatureStore({
    nodes: STORE_NODES,
    design,
    profile: fixed(c.storeServiceMs),
    hotThresholdFactor: 1.5,
    hotPenalty: 4,
    coldStartMs: c.storeColdStartMs ?? 0,
  });
  const endpoint = new ModelEndpoint({
    spec: c.model === "V2" ? MODEL_V2 : MODEL_V1,
    profile: fixed(c.inferenceServiceMs),
    coldStartMs: c.endpointColdStartMs ?? 0,
  });
  const prefill = c.prefill ?? 0;
  const windowStartMs = Math.floor(T0 / FEATURE_WINDOW_MS) * FEATURE_WINDOW_MS;

  // Neighbours used only to load a node. Each gets a row so that its own
  // decision does not fall back for an unrelated reason.
  for (let i = 0; i < prefill; i += 1) {
    store.put(`neighbour-${i}`, windowStartMs, {
      entityId: `neighbour-${i}`,
      asOfMs: T0 - 500,
      featureSetVersion: "fs-2026.09",
      txnCount1h: 1,
      distinctMerchants1h: 1,
      amountSum1hMinor: 1_000,
    });
  }
  if (c.seedRow) {
    store.put("entity-under-test", windowStartMs, {
      entityId: "entity-under-test",
      asOfMs: T0 - c.seedRow.ageMs,
      featureSetVersion: c.seedRow.featureSetVersion ?? "fs-2026.09",
      txnCount1h: c.seedRow.txnCount1h,
      distinctMerchants1h: c.seedRow.distinctMerchants1h,
      amountSum1hMinor: c.seedRow.amountSum1hMinor,
    });
  }

  const cfg = {
    budget: budgetFrom(T0, TOTAL_BUDGET_MS, FALLBACK_RESERVE_MS, STAGE_BUDGET_MS),
    policy: DEFAULT_POLICY,
    store,
    endpoint,
    featureWindowMs: FEATURE_WINDOW_MS,
    policyProfile: fixed(c.policyServiceMs),
    fallbackCostMs: FALLBACK_COST_MS,
    mutation,
  };
  const rng = makeRng(1);
  const expectedReads = prefill + 1;

  for (let i = 0; i < prefill; i += 1) {
    decide({
      transactionId: `prefill-${i}`,
      entityId: `neighbour-${i}`,
      amountMinor: 1_000,
      eventTimeMs: T0,
      receivedAtMs: T0 + c.lagMs,
    }, cfg, rng, expectedReads);
  }

  const envelope = decide({
    transactionId: `${c.id}-txn`,
    entityId: "entity-under-test",
    amountMinor: c.amountMinor,
    eventTimeMs: T0,
    receivedAtMs: T0 + c.lagMs,
  }, cfg, rng, expectedReads);

  const failures: string[] = [];
  const e = c.expect;
  if (envelope.decision !== e.decision) {
    failures.push(`decision ${envelope.decision} != ${e.decision}`);
  }
  if (envelope.reason !== e.reason) {
    failures.push(`reason ${envelope.reason} != ${e.reason}`);
  }
  if (envelope.path !== e.path) {
    failures.push(`path ${envelope.path} != ${e.path}`);
  }
  if (envelope.deadlineMet !== e.deadlineMet) {
    failures.push(`deadlineMet ${envelope.deadlineMet} != ${e.deadlineMet}`);
  }
  const got = [...envelope.degraded].sort().join(",");
  const want = [...e.degraded].sort().join(",");
  if (got !== want) failures.push(`degraded [${got}] != [${want}]`);

  return {
    id: c.id, title: c.title, covers: c.covers,
    passed: failures.length === 0, failures, envelope,
  };
}

export function runMatrix(mutation?: Mutation): CaseResult[] {
  return MATRIX.map((c) => runCase(c, mutation));
}
