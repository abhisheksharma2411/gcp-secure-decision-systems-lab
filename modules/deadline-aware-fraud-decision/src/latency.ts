// Deterministic latency draws.
//
// No wall-clock reads and no platform randomness anywhere in this module.
// Every delay comes from a seeded stream so that `make report` is
// byte-identical on re-run and a failing case can be reproduced from its seed
// alone.

/**
 * A small linear congruential generator.
 *
 * Numerical Recipes parameters. This is not a good PRNG and does not need to
 * be: it needs to be reproducible across machines and Node versions, which a
 * 32-bit LCG with explicit masking is and `Math.random` is not.
 */
export function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * The shape of a dependency's response time.
 *
 * Two regimes, because that is what the tail looks like in practice and
 * because a single mean hides the only part that matters. Google's own
 * Bigtable guidance makes the point in the other direction: a raised P100 for
 * a small share of requests is not by itself a sign of trouble. If the tail is
 * normal, a budget that assumes the median is a budget that will be wrong on a
 * predictable fraction of requests.
 */
export interface LatencyProfile {
  /** Floor, in milliseconds. */
  readonly baseMs: number;
  /** Uniform jitter added to the floor on the common path. */
  readonly jitterMs: number;
  /** Probability of landing in the tail regime. */
  readonly tailProb: number;
  /** Floor of the tail regime. */
  readonly tailMs: number;
  /** Uniform jitter added inside the tail regime. */
  readonly tailJitterMs: number;
}

export function draw(profile: LatencyProfile, rng: () => number): number {
  const inTail = rng() < profile.tailProb;
  if (inTail) {
    return Math.round(profile.tailMs + rng() * profile.tailJitterMs);
  }
  return Math.round(profile.baseMs + rng() * profile.jitterMs);
}

/**
 * Scale a profile. Used for the hot-shard experiment, where the same
 * dependency is slower because the keys landed on one node rather than
 * because the dependency changed.
 */
export function scaled(profile: LatencyProfile, factor: number): LatencyProfile {
  return {
    baseMs: profile.baseMs * factor,
    jitterMs: profile.jitterMs * factor,
    tailProb: profile.tailProb,
    tailMs: profile.tailMs * factor,
    tailJitterMs: profile.tailJitterMs * factor,
  };
}

/** Percentile by nearest-rank on a sorted copy. Deterministic, no interpolation. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  const idx = Math.min(Math.max(rank - 1, 0), sorted.length - 1);
  return sorted[idx] as number;
}

export function summarise(values: readonly number[]): {
  n: number; p50: number; p95: number; p99: number; max: number;
} {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: values.length ? Math.max(...values) : 0,
  };
}
