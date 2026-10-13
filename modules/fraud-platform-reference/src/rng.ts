// A deterministic generator, so that every number in results/ is reproducible
// from a seed rather than from the clock.

/**
 * A 32-bit linear congruential generator (Numerical Recipes constants).
 *
 * Not cryptographic and not statistically excellent. It is here because it is
 * short enough to read, identical on every platform, and carries no
 * dependency. Anything that needs real randomness must not use this.
 */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** An integer in [lo, hi]. */
export function intBetween(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/**
 * A positive draw from a long-tailed distribution.
 *
 * Label delay and investigation delay are both long-tailed in practice; this
 * is a cheap stand-in, not a fitted model. `docs/MODEL.md` says so again.
 */
export function longTail(rng: () => number, medianMs: number, shape: number): number {
  const u = Math.max(rng(), 1e-9);
  return Math.round(medianMs * Math.pow(u, -1 / shape) * Math.LN2 ** (1 / shape));
}

/** Nearest-rank percentile. No interpolation, so the value is always observed. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1] as number;
}
