// A deterministic local scorer standing in for a managed model endpoint.
//
// It is a weighted sum through a logistic, with the weights written down. It
// is not a trained model and no accuracy claim is made for it anywhere in this
// module. Its job is to turn features into a number reproducibly, so that the
// deadline machinery around it can be tested without a network.

import type { FeatureRow, Transaction } from "./types.ts";
import type { LatencyProfile } from "./latency.ts";
import { draw } from "./latency.ts";

export interface ModelSpec {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly intercept: number;
  readonly wTxnCount: number;
  readonly wDistinctMerchants: number;
  readonly wAmountRatio: number;
  /** Divisor turning minor units into the ratio the model consumes. */
  readonly amountScaleMinor: number;
}

/**
 * Two versions, differing only in how much weight they put on merchant spread.
 *
 * A version change must be visible in the envelope even when it does not
 * change the decision, which is the point of the version-change test.
 */
export const MODEL_V1: ModelSpec = {
  modelId: "velocity-logistic",
  modelVersion: "1.3.0",
  intercept: -3.2,
  wTxnCount: 0.22,
  wDistinctMerchants: 0.34,
  wAmountRatio: 0.9,
  amountScaleMinor: 50_000,
};

export const MODEL_V2: ModelSpec = {
  modelId: "velocity-logistic",
  modelVersion: "2.0.0",
  intercept: -3.2,
  wTxnCount: 0.22,
  wDistinctMerchants: 0.62,
  wAmountRatio: 0.9,
  amountScaleMinor: 50_000,
};

function logistic(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/** Round to four places so results are stable across platforms. */
function round4(x: number): number {
  return Math.round(x * 10_000) / 10_000;
}

/**
 * The score, given features and the transaction.
 *
 * Pure. No clock, no randomness: the same inputs give the same score on any
 * machine, which is what makes the replay in scripts/trace.ts meaningful.
 */
export function score(spec: ModelSpec, txn: Transaction, row: FeatureRow): number {
  const amountRatio = txn.amountMinor / spec.amountScaleMinor;
  const z = spec.intercept
    + spec.wTxnCount * row.txnCount1h
    + spec.wDistinctMerchants * row.distinctMerchants1h
    + spec.wAmountRatio * amountRatio;
  return round4(logistic(z));
}

export interface InferenceConfig {
  readonly spec: ModelSpec;
  readonly profile: LatencyProfile;
  /**
   * Extra milliseconds on the first call after a scale-to-zero.
   * Modelled separately from the steady-state profile because a cold start is
   * not a slow request, it is a different request.
   */
  readonly coldStartMs: number;
}

export class ModelEndpoint {
  readonly config: InferenceConfig;
  private warm = false;
  coldStarts = 0;

  constructor(config: InferenceConfig) {
    this.config = config;
  }

  goCold(): void {
    this.warm = false;
  }

  /** Service time for one inference. The caller enforces the deadline. */
  serviceTimeMs(rng: () => number): number {
    let ms = draw(this.config.profile, rng);
    if (!this.warm) {
      ms += this.config.coldStartMs;
      this.warm = true;
      this.coldStarts += 1;
    }
    return ms;
  }
}
