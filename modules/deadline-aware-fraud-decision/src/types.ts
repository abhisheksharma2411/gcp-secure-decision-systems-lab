// The decision contract, as types.
//
// This module is a local, deterministic model of one online fraud decision
// under a fixed deadline. It is not a Google Cloud client and reaches no
// network. Every platform behaviour it models is cited in ../docs/MODEL.md
// against public documentation; where the model simplifies, MODEL.md says so.

/**
 * The stages that consume the deadline.
 *
 * The article's whole argument is that these are not free and not equal. A
 * budget that accounts only for inference is accounting for the cheapest of
 * the three on most paths.
 */
export type Stage = "FEATURES" | "INFERENCE" | "POLICY";

export const STAGES: readonly Stage[] = ["FEATURES", "INFERENCE", "POLICY"];

/** What a stage did with the time it was given. */
export type StageOutcome =
  | "OK"              // completed inside its allowance
  | "TIMEOUT"         // started, ran out of allowance, consumed all of it
  | "SKIPPED"         // never started: not enough budget left to try safely
  | "MISS";           // completed, but there was nothing there to return

/** One stage's record in the envelope. Times are absolute milliseconds. */
export interface StageTrace {
  readonly stage: Stage;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  /** What the stage was allowed to spend, after deadline propagation. */
  readonly allowanceMs: number;
  /** What it actually spent. Equals allowanceMs on TIMEOUT, 0 on SKIPPED. */
  readonly spentMs: number;
  readonly outcome: StageOutcome;
}

/** The three answers the decision service can give. */
export type Decision = "APPROVE" | "REVIEW" | "DECLINE";

export const DECISIONS: readonly Decision[] = ["APPROVE", "REVIEW", "DECLINE"];

/**
 * Why the decision came out the way it did.
 *
 * A fallback without a reason is indistinguishable from a model output, which
 * is how a degraded system goes unnoticed for a quarter.
 */
export type ReasonCode =
  | "SCORE_BELOW_APPROVE"     // full path, model said low risk
  | "SCORE_IN_REVIEW_BAND"    // full path, model was uncertain
  | "SCORE_ABOVE_DECLINE"     // full path, model said high risk
  | "FALLBACK_NO_FEATURES"    // online store missed or timed out
  | "FALLBACK_STALE_FEATURES" // features arrived but were older than policy allows
  | "FALLBACK_NO_SCORE"       // inference timed out or was skipped
  | "FALLBACK_POLICY_INCOMPLETE" // a score was obtained but policy overran
  | "FALLBACK_NO_BUDGET";     // not enough deadline left to run the full path

export const REASONS: readonly ReasonCode[] = [
  "SCORE_BELOW_APPROVE", "SCORE_IN_REVIEW_BAND", "SCORE_ABOVE_DECLINE",
  "FALLBACK_NO_FEATURES", "FALLBACK_STALE_FEATURES", "FALLBACK_NO_SCORE",
  "FALLBACK_POLICY_INCOMPLETE", "FALLBACK_NO_BUDGET",
];

/** Which path produced the decision. */
export type DecisionPath = "FULL" | "FALLBACK";

/**
 * Exposure tier, derived from what is still known when everything else has
 * timed out: the amount. The fallback policy is a function of this and nothing
 * else, because nothing else is reliably available at that moment.
 */
export type RiskTier = "LOW_EXPOSURE" | "MEDIUM_EXPOSURE" | "HIGH_EXPOSURE";

export const TIERS: readonly RiskTier[] = [
  "LOW_EXPOSURE", "MEDIUM_EXPOSURE", "HIGH_EXPOSURE",
];

/** One authorization to decide on. */
export interface Transaction {
  readonly transactionId: string;
  /** The entity whose behaviour the velocity features describe. */
  readonly entityId: string;
  /** Minor units. The only input guaranteed present on every path. */
  readonly amountMinor: number;
  /** When the payment network emitted the event. */
  readonly eventTimeMs: number;
  /** When the decision service received it. eventTimeMs + transport lag. */
  readonly receivedAtMs: number;
}

/** What the online store holds for one entity in one window. */
export interface FeatureRow {
  readonly rowKey: string;
  readonly entityId: string;
  /** When the values in this row were computed. Not when they were read. */
  readonly asOfMs: number;
  readonly featureSetVersion: string;
  /** Authorizations by this entity in the trailing window. */
  readonly txnCount1h: number;
  /** Distinct accepting merchants in the trailing window. */
  readonly distinctMerchants1h: number;
  /** Sum of authorized minor units in the trailing window. */
  readonly amountSum1hMinor: number;
}

/** Everything that was not available, named. */
export type Degradation =
  | "FEATURES_MISSING"
  | "FEATURES_SKIPPED"
  | "FEATURES_TIMED_OUT"
  | "FEATURES_STALE"
  | "INFERENCE_TIMED_OUT"
  | "INFERENCE_SKIPPED"
  | "POLICY_SKIPPED"
  | "POLICY_TIMED_OUT";

/**
 * The record of one decision, complete enough to re-derive it.
 *
 * This is the module's original contribution: a fallback is not a missing
 * decision, it is a decision whose evidence is incomplete in a way the
 * envelope states. Every field that was unavailable is null and the reason it
 * was unavailable is in `degraded`.
 */
export interface DecisionEnvelope {
  readonly transactionId: string;
  readonly decision: Decision;
  readonly reason: ReasonCode;
  readonly path: DecisionPath;
  readonly riskTier: RiskTier;

  /** Absolute deadline this decision had to beat. */
  readonly deadlineMs: number;
  readonly startedAtMs: number;
  readonly emittedAtMs: number;
  /** deadlineMs - emittedAtMs. Negative means the deadline was missed. */
  readonly remainingAtEmitMs: number;
  readonly deadlineMet: boolean;

  /** Lag between the network event and the start of the decision. */
  readonly eventLagMs: number;

  readonly score: number | null;
  readonly featureSetVersion: string | null;
  readonly featureAsOfMs: number | null;
  readonly featureStalenessMs: number | null;
  readonly modelId: string | null;
  readonly modelVersion: string | null;
  readonly policyVersion: string;

  readonly stages: readonly StageTrace[];
  readonly degraded: readonly Degradation[];
}

/** Totals over a run. */
export interface RunStats {
  readonly decisions: number;
  readonly deadlineMisses: number;
  readonly fallbacks: number;
  readonly byDecision: Record<Decision, number>;
  readonly byReason: Record<string, number>;
  /** End-to-end: startedAtMs to emittedAtMs. */
  readonly endToEndMs: LatencySummary;
  /** The INFERENCE stage alone. The number people quote. */
  readonly inferenceMs: LatencySummary;
}

export interface LatencySummary {
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}
