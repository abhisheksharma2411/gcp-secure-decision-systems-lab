// Policy: the component that turns a number and a list of fired rules into an
// answer somebody has to live with.
//
// Keeping it separate from the model is the whole point. A threshold change is
// a business decision with an owner and an effective date; a model change is
// an engineering release. Collapsing them into one artifact means neither can
// be changed without the other's risk.

import type { Decision, Ms } from "./types.ts";

export interface DecisionPolicy {
  readonly version: string;
  /** Effective from this instant. Decisions before it used the previous version. */
  readonly effectiveFromMs: Ms;
  readonly approveBelow: number;
  readonly declineAbove: number;
  /** A feature row older than this is refused rather than used. */
  readonly maxFeatureAgeMs: number;
  /** Fallback bands on the amount, which is present on every path. */
  readonly lowExposureBelowMinor: number;
  readonly highExposureAboveMinor: number;
}

export const POLICY_2026_10_1: DecisionPolicy = {
  version: "policy-2026.10.1",
  effectiveFromMs: 0,
  approveBelow: 0.35,
  declineAbove: 0.75,
  maxFeatureAgeMs: 15 * 60_000,
  lowExposureBelowMinor: 5_000,
  highExposureAboveMinor: 50_000,
};

/** The same policy with a lower decline threshold. */
export const POLICY_2026_10_2: DecisionPolicy = {
  ...POLICY_2026_10_1,
  version: "policy-2026.10.2",
  approveBelow: 0.3,
  declineAbove: 0.6,
};

export function bandFor(policy: DecisionPolicy, s: number): Decision {
  if (s < policy.approveBelow) return "APPROVE";
  if (s > policy.declineAbove) return "DECLINE";
  return "REVIEW";
}

/**
 * The fallback, for the case where no usable feature row exists.
 *
 * It depends on the amount and on nothing else, for the reason Article 8
 * works through at length: every other input it might consult is an input
 * that may be unavailable, and the fallback runs precisely when inputs are
 * unavailable. This module reuses that conclusion rather than re-deriving it.
 */
export function fallbackDecision(policy: DecisionPolicy, amountMinor: number): Decision {
  if (amountMinor < policy.lowExposureBelowMinor) return "APPROVE";
  if (amountMinor > policy.highExposureAboveMinor) return "DECLINE";
  return "REVIEW";
}

export const RANK: Record<Decision, number> = { APPROVE: 0, REVIEW: 1, DECLINE: 2 };
