// Building a training set, which is where most of the damage gets done.
//
// Two rules govern every row:
//
//   1. Features describe the instant the transaction arrived, and nothing
//      after it. Enforced by `featuresAsOf`, checked by `leaksFuture`.
//   2. A label may be used only if it was available at the cutoff. A label
//      that arrives on day 40 cannot be in a model trained on day 30, however
//      true it turns out to be.
//
// Both rules are easy to state and easy to violate, and violating either one
// makes the offline numbers better.

import { featuresAsOf, FEATURE_SET_VERSION, type EventView, type Leak } from "./features.ts";
import type { FeatureName, GroundTruth, LabelSource, Ms, TrainingManifest, Txn } from "./types.ts";
import { FEATURE_NAMES } from "./types.ts";

export interface TrainingRow {
  readonly txnId: string;
  readonly entityId: string;
  readonly eventTimeMs: Ms;
  readonly amountMinor: number;
  readonly x: Readonly<Record<FeatureName, number>>;
  readonly y: 0 | 1;
  readonly labelSource: LabelSource;
}

export interface TrainingSetOptions {
  readonly fromMs: Ms;
  readonly toMs: Ms;
  /** Labels not available by this instant are not available at all. */
  readonly labelCutoffMs: Ms;
  readonly leak: Leak;
  /** Ignore `labelCutoffMs` and use every label. A negative control only. */
  readonly ignoreLabelDelay: boolean;
  /** Keep only labels an investigator produced. A negative control only. */
  readonly investigatorLabelsOnly: boolean;
  /**
   * How to pick the instant each row's features describe.
   *
   * `null` means the transaction's own event time: point-in-time correct, and
   * not what serving saw. A resolver that returns the instant the online store
   * would have served reproduces serving exactly, at the price of needing the
   * serving path's own record. Both are implemented, `parity.ts` measures the
   * difference, and `docs/adr/ADR-002` records why the default is the first.
   */
  readonly asOfResolver: ((entityId: string, eventTimeMs: Ms) => Ms | null) | null;
}

export interface TrainingSet {
  readonly rows: readonly TrainingRow[];
  readonly manifest: TrainingManifest;
  /** Rows dropped because no label had arrived by the cutoff. */
  readonly unlabelledInWindow: number;
  /** Rows dropped because the online store would have served nothing. */
  readonly noServedRow: number;
}

export function buildTrainingSet(
  view: EventView,
  txns: readonly Txn[],
  truth: ReadonlyMap<string, GroundTruth>,
  opts: TrainingSetOptions,
): TrainingSet {
  const rows: TrainingRow[] = [];
  const bySource: Record<LabelSource, number> = {
    INVESTIGATOR: 0, DISPUTE: 0, ASSUMED_GENUINE: 0,
  };
  let unlabelled = 0;
  let noServedRow = 0;

  for (const t of txns) {
    if (t.eventTimeMs < opts.fromMs || t.eventTimeMs >= opts.toMs) continue;
    const g = truth.get(t.txnId);
    if (!g) continue;
    if (!opts.ignoreLabelDelay && g.knownAtMs > opts.labelCutoffMs) { unlabelled += 1; continue; }
    if (opts.investigatorLabelsOnly && g.labelSource !== "INVESTIGATOR") continue;
    const asOf = opts.asOfResolver === null
      ? t.eventTimeMs
      : opts.asOfResolver(t.entityId, t.eventTimeMs);
    if (asOf === null) { noServedRow += 1; continue; }
    const fv = featuresAsOf(view, t.entityId, asOf, opts.leak);
    rows.push({
      txnId: t.txnId,
      entityId: t.entityId,
      eventTimeMs: t.eventTimeMs,
      amountMinor: t.amountMinor,
      x: fv.values,
      y: g.labelFraud ? 1 : 0,
      labelSource: g.labelSource,
    });
    bySource[g.labelSource] += 1;
  }

  const positives = rows.reduce((n, r) => n + r.y, 0);
  return {
    rows,
    unlabelledInWindow: unlabelled,
    noServedRow,
    manifest: {
      featureSetVersion: FEATURE_SET_VERSION,
      labelCutoffMs: opts.labelCutoffMs,
      rows: rows.length,
      positives,
      bySource,
      pointInTime: opts.leak === "NONE",
      servedAligned: opts.asOfResolver !== null,
    },
  };
}

/** Column statistics, used to standardise and then frozen into the model. */
export function columnStats(rows: readonly TrainingRow[]): {
  mean: Record<FeatureName, number>;
  sd: Record<FeatureName, number>;
} {
  const mean = {} as Record<FeatureName, number>;
  const sd = {} as Record<FeatureName, number>;
  for (const n of FEATURE_NAMES) {
    let s = 0;
    for (const r of rows) s += r.x[n];
    const m = rows.length > 0 ? s / rows.length : 0;
    let v = 0;
    for (const r of rows) v += (r.x[n] - m) ** 2;
    mean[n] = round6(m);
    sd[n] = round6(Math.sqrt(rows.length > 0 ? v / rows.length : 0) || 1);
  }
  return { mean, sd };
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}
