// A small logistic regression, trained by full-batch gradient descent.
//
// The model is deliberately the least interesting component here. It is
// deterministic, it has no dependency, and its weights are a function of the
// training set alone — which is what makes it useful for the experiments: when
// the score moves, the training set moved, not the optimiser.
//
// The standardisation statistics are computed once, at training time, and
// frozen into the model artifact. Recomputing them at serving time from
// production traffic is a skew source that looks like a performance
// optimisation, and this module makes that impossible by construction.

import { columnStats, type TrainingRow } from "./training.ts";
import { FEATURE_NAMES, type FeatureName, type ModelSpec, type TrainingManifest } from "./types.ts";

export interface TrainConfig {
  readonly name: string;
  readonly version: string;
  readonly iterations: number;
  readonly learningRate: number;
  /**
   * Weight applied to the positive class.
   *
   * Frauds are a very small share of rows. Without this the optimiser's best
   * move is to predict zero everywhere, which is accurate and useless.
   */
  readonly positiveWeight: number;
  readonly l2: number;
}

export const DEFAULT_TRAIN: TrainConfig = {
  name: "velocity-logistic",
  version: "1.0.0",
  iterations: 400,
  learningRate: 0.35,
  positiveWeight: 24,
  l2: 1e-4,
};

export function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

export function trainLogistic(
  rows: readonly TrainingRow[],
  manifest: TrainingManifest,
  cfg: TrainConfig = DEFAULT_TRAIN,
): ModelSpec {
  const { mean, sd } = columnStats(rows);
  const w = {} as Record<FeatureName, number>;
  for (const n of FEATURE_NAMES) w[n] = 0;
  let b = 0;

  // Standardise once; the inner loop then touches only numbers.
  const X: number[][] = rows.map((r) => FEATURE_NAMES.map((n) => (r.x[n] - mean[n]) / sd[n]));
  const y: number[] = rows.map((r) => r.y);
  const sw: number[] = rows.map((r) => (r.y === 1 ? cfg.positiveWeight : 1));
  const totalW = sw.reduce((a, c) => a + c, 0) || 1;

  for (let it = 0; it < cfg.iterations; it += 1) {
    const grad = new Array(FEATURE_NAMES.length).fill(0) as number[];
    let gb = 0;
    for (let i = 0; i < X.length; i += 1) {
      const xi = X[i] as number[];
      let z = b;
      for (let j = 0; j < xi.length; j += 1) {
        z += (w[FEATURE_NAMES[j] as FeatureName]) * (xi[j] as number);
      }
      const err = (sigmoid(z) - (y[i] as number)) * (sw[i] as number);
      for (let j = 0; j < xi.length; j += 1) {
        grad[j] = (grad[j] as number) + err * (xi[j] as number);
      }
      gb += err;
    }
    for (let j = 0; j < FEATURE_NAMES.length; j += 1) {
      const n = FEATURE_NAMES[j] as FeatureName;
      w[n] -= cfg.learningRate * ((grad[j] as number) / totalW + cfg.l2 * w[n]);
    }
    b -= cfg.learningRate * (gb / totalW);
  }

  const weights = {} as Record<FeatureName, number>;
  for (const n of FEATURE_NAMES) weights[n] = round6(w[n]);
  return {
    name: cfg.name,
    version: cfg.version,
    mean,
    sd,
    weights,
    bias: round6(b),
    trainedOn: manifest,
  };
}

/** Score one feature vector. Standardised with the model's own statistics. */
export function score(spec: ModelSpec, values: Readonly<Record<FeatureName, number>>): number {
  let z = spec.bias;
  for (const n of FEATURE_NAMES) {
    z += spec.weights[n] * ((values[n] - spec.mean[n]) / spec.sd[n]);
  }
  return round6(sigmoid(z));
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}
