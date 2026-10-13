// The vocabulary. Four things are routinely called "the decision" and they are
// not the same thing, so each has its own type here:
//
//   score       what the model said           a number in [0, 1]
//   ruleOutcome what the rule policy said     a list of fired rules
//   decision    what the policy chose         APPROVE | REVIEW | DECLINE
//   disposition what a person later concluded GENUINE | FRAUD
//
// No wall-clock time is read anywhere in src/. Every function that needs an
// instant takes it as a parameter.

/** Milliseconds since the Unix epoch. */
export type Ms = number;

/** One authorization. This is both the thing decided and an input to features. */
export interface Txn {
  readonly txnId: string;
  readonly entityId: string;
  readonly deviceId: string;
  readonly merchantId: string;
  readonly amountMinor: number;
  readonly eventTimeMs: Ms;
}

/**
 * What happened, and what the platform will eventually be told happened.
 *
 * These are two different fields on purpose. `actualFraud` is held by the
 * generator and never read by any component under test. `labelFraud` is what
 * the label pipeline will deliver at `knownAtMs`, and for a fraud nobody
 * disputed it is `false` — a wrong label, manufactured by a timer.
 */
export interface GroundTruth {
  readonly txnId: string;
  /** Ground truth. Scoring the labels is the only legitimate use. */
  readonly actualFraud: boolean;
  /** What the label will say. */
  readonly labelFraud: boolean;
  /** How the label becomes available. */
  readonly labelSource: LabelSource;
  /** The instant the label is first usable by training or evaluation. */
  readonly knownAtMs: Ms;
}

export type LabelSource =
  /** An investigator worked the case and said so. Fast, few, and biased. */
  | "INVESTIGATOR"
  /** The cardholder disputed it. Slow and only ever produces FRAUD. */
  | "DISPUTE"
  /** Nobody disputed it before the window closed, so it is genuine by default. */
  | "ASSUMED_GENUINE";

export interface Label {
  readonly txnId: string;
  readonly fraud: boolean;
  readonly source: LabelSource;
  readonly knownAtMs: Ms;
}

/** The feature names, in a fixed order. The order is part of the contract. */
export const FEATURE_NAMES = [
  "txnCount1h",
  "txnCount24h",
  "distinctMerchants24h",
  "distinctDevices24h",
  "amountRatio7d",
  "amountSum1hMinor",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export interface FeatureVector {
  readonly entityId: string;
  /**
   * The instant these values describe. Every event strictly before this
   * instant is included; every event at or after it is not.
   */
  readonly asOfMs: Ms;
  readonly featureSetVersion: string;
  readonly values: Readonly<Record<FeatureName, number>>;
}

/** A materialised row in the online store, with the lag it was written under. */
export interface OnlineRow {
  readonly entityId: string;
  /** When the row was published to the online store. */
  readonly publishedAtMs: Ms;
  /** What instant its values describe. Never later than `publishedAtMs`. */
  readonly asOfMs: Ms;
  readonly featureSetVersion: string;
  readonly values: Readonly<Record<FeatureName, number>>;
}

export interface ModelSpec {
  readonly name: string;
  readonly version: string;
  /** Standardisation statistics frozen at training time. */
  readonly mean: Readonly<Record<FeatureName, number>>;
  readonly sd: Readonly<Record<FeatureName, number>>;
  readonly weights: Readonly<Record<FeatureName, number>>;
  readonly bias: number;
  /** What the training set was, so the model card can say it. */
  readonly trainedOn: TrainingManifest;
}

export interface TrainingManifest {
  readonly featureSetVersion: string;
  /** The instant the training set was cut. Labels later than this are absent. */
  readonly labelCutoffMs: Ms;
  readonly rows: number;
  readonly positives: number;
  readonly bySource: Readonly<Record<LabelSource, number>>;
  /** Whether features were built point-in-time correct. Always true in a release. */
  readonly pointInTime: boolean;
  /** Whether each row describes the instant the online store would have served. */
  readonly servedAligned: boolean;
}

export type RuleId = "R1_DEVICE_SPREAD" | "R2_AMOUNT_SPIKE" | "R3_MERCHANT_SPRAY";

export interface Rule {
  readonly id: RuleId;
  readonly effect: "DECLINE" | "REVIEW";
  readonly description: string;
}

export interface RulePolicy {
  readonly version: string;
  readonly rules: readonly Rule[];
}

export type Decision = "APPROVE" | "REVIEW" | "DECLINE";

export type ReasonCode =
  | "SCORE_BELOW_APPROVE"
  | "SCORE_IN_REVIEW_BAND"
  | "SCORE_ABOVE_DECLINE"
  | "RULE_DECLINE"
  | "RULE_REVIEW"
  | "FALLBACK_NO_FEATURES"
  | "FALLBACK_STALE_FEATURES";

/**
 * Everything needed to explain, audit and reproduce one decision.
 *
 * The invariant this module exists for: a decision is reproducible from the
 * versions named here plus the event log, and a later change to any of those
 * versions does not alter this record.
 */
export interface DecisionEnvelope {
  readonly txnId: string;
  readonly entityId: string;
  readonly decidedAtMs: Ms;
  readonly decision: Decision;
  readonly reason: ReasonCode;
  readonly firedRules: readonly RuleId[];
  /** Present if and only if the model was consulted. */
  readonly score: number | null;
  /** Present if and only if a feature row was read and accepted. */
  readonly features: FeatureVector | null;
  /** Age of the feature row at the moment it was used, in milliseconds. */
  readonly featureAgeMs: number | null;
  readonly versions: EvidenceVersions;
  readonly degraded: readonly string[];
  /** Which model actually bound the outcome, when a challenger also ran. */
  readonly shadow: ShadowRecord | null;
}

export interface EvidenceVersions {
  readonly eventViewVersion: string;
  readonly featureSetVersion: string;
  readonly modelVersion: string;
  readonly rulePolicyVersion: string;
  readonly decisionPolicyVersion: string;
}

export interface ShadowRecord {
  readonly challengerModelVersion: string;
  readonly challengerScore: number;
  readonly challengerDecision: Decision;
  /** Shadow results never bind. This is asserted, not assumed. */
  readonly bound: false;
}

export type Disposition = "GENUINE" | "FRAUD";

/** An investigator's conclusion on a case. Becomes a label at `closedAtMs`. */
export interface CaseRecord {
  readonly caseId: string;
  readonly txnId: string;
  readonly entityRef: string;
  readonly openedAtMs: Ms;
  readonly closedAtMs: Ms;
  readonly disposition: Disposition;
  /** What the investigator was shown. Minimised on purpose. */
  readonly shownFields: readonly string[];
}

export interface ConfusionCounts {
  readonly tp: number;
  readonly fp: number;
  readonly tn: number;
  readonly fn: number;
}

export interface EvalResult {
  readonly evaluatedAtMs: Ms;
  /** Decisions in the window, whatever their label status. */
  readonly decisions: number;
  /** Decisions whose label is known at `evaluatedAtMs`. */
  readonly labelled: number;
  readonly positives: number;
  readonly counts: ConfusionCounts;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  /** Proportion of frauds among the k highest-scoring transactions. */
  readonly alertPrecisionAtK: number;
  readonly k: number;
}
