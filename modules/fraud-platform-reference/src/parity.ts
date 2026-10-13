// Online/offline parity, measured the only way it can be measured: log what
// was served, replay the offline computation against the same keys and
// instants, and compare row by row.
//
// Two checks live here and they answer different questions.
//
//   parityReport        does the offline builder reproduce the value the
//                       online path actually served, for this row?
//   distributionShift   do the two populations look alike in aggregate?
//
// The second is what a managed monitoring service computes. The first is not,
// and the experiments in scripts/report.ts exist to show how far apart their
// answers can be.

import { featuresAsOf, type EventView, type Leak } from "./features.ts";
import { FEATURE_NAMES, type DecisionEnvelope, type FeatureName } from "./types.ts";

/** How an offline training set chooses the instant its features describe. */
export type OfflineAlignment =
  /** The transaction's own event time. Point-in-time correct, and skewed. */
  | "EVENT_TIME"
  /** The instant the served row described. Matches serving, needs the log. */
  | "SERVED_AS_OF";

export interface FeatureMismatch {
  readonly feature: FeatureName;
  readonly mismatched: number;
  readonly rows: number;
  readonly rate: number;
  /** Mean of (offline − online), so the direction of the error is visible. */
  readonly meanDelta: number;
}

export interface ParityReport {
  readonly alignment: OfflineAlignment;
  readonly rows: number;
  readonly rowsWithAnyMismatch: number;
  readonly rowMismatchRate: number;
  readonly byFeature: readonly FeatureMismatch[];
}

/**
 * Replay the offline builder over logged decisions and compare.
 *
 * `envelopes` must be decisions that consulted the model; a fallback decision
 * read no row and has nothing to compare.
 */
export function parityReport(
  view: EventView,
  envelopes: readonly DecisionEnvelope[],
  eventTimeOf: ReadonlyMap<string, number>,
  alignment: OfflineAlignment,
  leak: Leak = "NONE",
): ParityReport {
  const counts = new Map<FeatureName, { n: number; mismatch: number; delta: number }>();
  for (const f of FEATURE_NAMES) counts.set(f, { n: 0, mismatch: 0, delta: 0 });
  let rows = 0;
  let rowsBad = 0;

  for (const e of envelopes) {
    if (e.features === null) continue;
    const t = eventTimeOf.get(e.txnId);
    if (t === undefined) continue;
    const asOf = alignment === "EVENT_TIME" ? t : e.features.asOfMs;
    const offline = featuresAsOf(view, e.entityId, asOf, leak).values;
    rows += 1;
    let bad = false;
    for (const f of FEATURE_NAMES) {
      const c = counts.get(f) as { n: number; mismatch: number; delta: number };
      c.n += 1;
      const d = offline[f] - e.features.values[f];
      c.delta += d;
      if (d !== 0) { c.mismatch += 1; bad = true; }
    }
    if (bad) rowsBad += 1;
  }

  return {
    alignment,
    rows,
    rowsWithAnyMismatch: rowsBad,
    rowMismatchRate: rows > 0 ? round4(rowsBad / rows) : 0,
    byFeature: FEATURE_NAMES.map((f) => {
      const c = counts.get(f) as { n: number; mismatch: number; delta: number };
      return {
        feature: f,
        mismatched: c.mismatch,
        rows: c.n,
        rate: c.n > 0 ? round4(c.mismatch / c.n) : 0,
        meanDelta: c.n > 0 ? round4(c.delta / c.n) : 0,
      };
    }),
  };
}

/**
 * The distribution comparison a monitoring service performs.
 *
 * Fixed quantile bins taken from the baseline, then the largest absolute
 * difference in bin share — the L-infinity statistic named in Google's model
 * monitoring documentation for numerical features. Deliberately the same shape
 * as the managed capability, so that the comparison in the report is fair.
 */
export function distributionShift(
  baseline: readonly Readonly<Record<FeatureName, number>>[],
  live: readonly Readonly<Record<FeatureName, number>>[],
  bins = 10,
): { feature: FeatureName; lInfinity: number }[] {
  return FEATURE_NAMES.map((f) => {
    const b = baseline.map((r) => r[f]).sort((x, y) => x - y);
    if (b.length === 0 || live.length === 0) return { feature: f, lInfinity: 0 };
    const edges: number[] = [];
    for (let i = 1; i < bins; i += 1) {
      edges.push(b[Math.min(b.length - 1, Math.floor((i / bins) * b.length))] as number);
    }
    const hist = (xs: readonly number[]) => {
      const h = new Array(bins).fill(0) as number[];
      for (const x of xs) {
        let k = 0;
        while (k < edges.length && x > (edges[k] as number)) k += 1;
        h[k] = (h[k] as number) + 1;
      }
      return h.map((c) => c / xs.length);
    };
    const hb = hist(b);
    const hl = hist(live.map((r) => r[f]));
    let m = 0;
    for (let i = 0; i < bins; i += 1) {
      m = Math.max(m, Math.abs((hb[i] as number) - (hl[i] as number)));
    }
    return { feature: f, lInfinity: round4(m) };
  });
}

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4;
}
