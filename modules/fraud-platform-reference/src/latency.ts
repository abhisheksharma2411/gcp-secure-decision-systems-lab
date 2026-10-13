// Stage costs, for one purpose only: to keep complete decision latency and
// model inference latency apart in the report.
//
// Article 8 owns the deadline. How the budget is split, what is reserved for
// the fallback, how a timeout is derived from the time remaining — all of that
// is worked out there, against the same stage names, and is not repeated here.
// This file exists because a platform article that quoted an inference
// percentile as though it were the decision latency would be making the
// mistake Article 8 is about.

import { makeRng, percentile } from "./rng.ts";

export interface StageCosts {
  readonly transportMs: number;
  readonly featureReadMs: number;
  readonly inferenceMs: number;
  readonly ruleMs: number;
  readonly policyMs: number;
}

export interface LatencyProfile {
  readonly transport: readonly [number, number];
  readonly featureRead: readonly [number, number];
  readonly inference: readonly [number, number];
  readonly rules: readonly [number, number];
  readonly policy: readonly [number, number];
  /** Share of calls that land in the tail, and how much the tail adds. */
  readonly tailProb: number;
  readonly tailMs: number;
}

/** Assumptions, not measurements. Listed again in docs/MODEL.md. */
export const DEFAULT_PROFILE: LatencyProfile = {
  transport: [5, 14],
  featureRead: [3, 9],
  inference: [11, 26],
  rules: [1, 3],
  policy: [1, 2],
  tailProb: 0.03,
  tailMs: 38,
};

function draw(rng: () => number, range: readonly [number, number]): number {
  return range[0] + Math.round(rng() * (range[1] - range[0]));
}

export function stageCosts(seed: number, p: LatencyProfile, consultedModel: boolean): StageCosts {
  const rng = makeRng(seed);
  const tail = rng() < p.tailProb ? p.tailMs : 0;
  return {
    transportMs: draw(rng, p.transport),
    featureReadMs: draw(rng, p.featureRead) + (consultedModel ? 0 : 0),
    inferenceMs: consultedModel ? draw(rng, p.inference) + tail : 0,
    ruleMs: consultedModel ? draw(rng, p.rules) : 0,
    policyMs: draw(rng, p.policy),
  };
}

export function completeMs(c: StageCosts): number {
  return c.transportMs + c.featureReadMs + c.inferenceMs + c.ruleMs + c.policyMs;
}

export interface LatencySummary {
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export function summarise(values: readonly number[]): LatencySummary {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: values.length > 0 ? Math.max(...values) : 0,
  };
}
