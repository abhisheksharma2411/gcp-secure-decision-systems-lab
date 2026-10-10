// Policy: thresholds on the full path, and the fallback that applies when
// there is no score to threshold.
//
// Policy is a separate stage from inference on purpose. The score is a number
// about the world; the decision is a statement about what this business will
// do, and the two change for different reasons and on different schedules.

import type { Decision, ReasonCode, RiskTier, Transaction } from "./types.ts";

export interface Policy {
  readonly policyVersion: string;
  /** Scores at or below this approve on the full path. */
  readonly approveBelow: number;
  /** Scores at or above this decline on the full path. */
  readonly declineAtOrAbove: number;
  /** Features older than this are not trusted. */
  readonly maxFeatureStalenessMs: number;
  /** Upper bound of the low-exposure band, in minor units. */
  readonly lowExposureMaxMinor: number;
  /** Upper bound of the medium-exposure band, in minor units. */
  readonly mediumExposureMaxMinor: number;
  /** What to decide per tier when the full path did not complete. */
  readonly fallbackByTier: Readonly<Record<RiskTier, Decision>>;
}

export const DEFAULT_POLICY: Policy = {
  policyVersion: "2026.10.1",
  approveBelow: 0.30,
  declineAtOrAbove: 0.75,
  maxFeatureStalenessMs: 5_000,
  lowExposureMaxMinor: 5_000,
  mediumExposureMaxMinor: 50_000,
  fallbackByTier: {
    // Fail open: the exposure is bounded by the amount and a declined good
    // customer costs more than this transaction can lose.
    LOW_EXPOSURE: "APPROVE",
    // Neither default is defensible here, so buy time instead of guessing.
    MEDIUM_EXPOSURE: "REVIEW",
    // Fail closed: at this exposure an approval that should have been a
    // decline costs more than the friction of refusing a good customer.
    HIGH_EXPOSURE: "DECLINE",
  },
};

/**
 * Exposure tier from the amount alone.
 *
 * Deliberately a function of one input. Every other input to this decision can
 * be missing by the time the fallback runs; the amount arrived with the
 * authorization and is still in hand. A fallback policy that depends on a
 * feature lookup is a fallback policy that fails in exactly the situations it
 * was written for.
 */
export function riskTier(txn: Transaction, policy: Policy): RiskTier {
  if (txn.amountMinor <= policy.lowExposureMaxMinor) return "LOW_EXPOSURE";
  if (txn.amountMinor <= policy.mediumExposureMaxMinor) return "MEDIUM_EXPOSURE";
  return "HIGH_EXPOSURE";
}

export interface PolicyOutcome {
  readonly decision: Decision;
  readonly reason: ReasonCode;
}

/** The full path: a score exists and the features behind it were fresh. */
export function decideFromScore(scoreValue: number, policy: Policy): PolicyOutcome {
  if (scoreValue < policy.approveBelow) {
    return { decision: "APPROVE", reason: "SCORE_BELOW_APPROVE" };
  }
  if (scoreValue >= policy.declineAtOrAbove) {
    return { decision: "DECLINE", reason: "SCORE_ABOVE_DECLINE" };
  }
  return { decision: "REVIEW", reason: "SCORE_IN_REVIEW_BAND" };
}

/** The fallback path: no trustworthy score, a deadline, and an obligation. */
export function decideFallback(
  txn: Transaction,
  policy: Policy,
  reason: ReasonCode,
): PolicyOutcome {
  return { decision: policy.fallbackByTier[riskTier(txn, policy)], reason };
}

/**
 * Is a feature row fresh enough to act on?
 *
 * Staleness is measured against the moment of the decision, not the moment of
 * the read, because the question is how old the evidence is when it is used.
 */
export function isFresh(asOfMs: number, atMs: number, policy: Policy): boolean {
  return atMs - asOfMs <= policy.maxFeatureStalenessMs;
}
