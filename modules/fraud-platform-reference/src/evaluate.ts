// Measuring whether the decisions were any good, which is only possible for
// the decisions whose labels have arrived.
//
// Every function here takes `evaluatedAtMs` and refuses to look at a label
// that was not available then. That single parameter is the difference
// between a measurement and a backtest that quietly consults the future.

import { isAlert } from "./decide.ts";
import { score as modelScore } from "./model.ts";
import { bandFor, RANK, type DecisionPolicy } from "./policy.ts";
import { evaluateRules } from "./rules.ts";
import type { TrainingRow } from "./training.ts";
import type {
  ConfusionCounts, Decision, DecisionEnvelope, EvalResult, GroundTruth,
  LabelSource, ModelSpec, Ms, RulePolicy,
} from "./types.ts";

export interface EvalOptions {
  readonly evaluatedAtMs: Ms;
  /** Alert budget: how many transactions a control can actually look at. */
  readonly k: number;
  /**
   * Treat a declined transaction with no dispute as genuine.
   *
   * A negative control. A declined transaction never completes, so no
   * cardholder ever disputes it; resolving that absence as "genuine" is the
   * easy answer and it flatters the system that produced the decline.
   */
  readonly countDeclinedAsGenuine: boolean;
  /** Use every label regardless of arrival time. A negative control. */
  readonly ignoreLabelDelay: boolean;
}

export interface LabelledDecision {
  readonly envelope: DecisionEnvelope;
  readonly labelFraud: boolean;
  readonly labelSource: LabelSource;
  readonly score: number;
}

export function labelledAt(
  envelopes: readonly DecisionEnvelope[],
  truth: ReadonlyMap<string, GroundTruth>,
  opts: EvalOptions,
): LabelledDecision[] {
  const out: LabelledDecision[] = [];
  for (const e of envelopes) {
    const g = truth.get(e.txnId);
    if (!g) continue;
    if (!opts.ignoreLabelDelay && g.knownAtMs > opts.evaluatedAtMs) continue;
    let labelFraud = g.labelFraud;
    if (opts.countDeclinedAsGenuine && e.decision === "DECLINE") labelFraud = false;
    out.push({
      envelope: e,
      labelFraud,
      labelSource: g.labelSource,
      // A fallback decision carries no score. Ranking it below everything
      // scored is a choice, and it is stated here rather than buried.
      score: e.score ?? -1,
    });
  }
  return out;
}

export function confusion(rows: readonly LabelledDecision[]): ConfusionCounts {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const r of rows) {
    const alerted = isAlert(r.envelope.decision);
    if (alerted && r.labelFraud) tp += 1;
    else if (alerted) fp += 1;
    else if (r.labelFraud) fn += 1;
    else tn += 1;
  }
  return { tp, fp, tn, fn };
}

/**
 * Proportion of frauds among the k highest-scoring transactions.
 *
 * The measure that matters to whoever has to work the alerts: a control with
 * capacity for k cases per day cares what is in the top k, not what the area
 * under some curve is.
 */
export function alertPrecisionAtK(rows: readonly LabelledDecision[], k: number): number {
  const ranked = [...rows].sort((a, b) =>
    b.score - a.score || (a.envelope.txnId < b.envelope.txnId ? -1 : 1));
  const top = ranked.slice(0, k);
  if (top.length === 0) return 0;
  return round4(top.filter((r) => r.labelFraud).length / top.length);
}

export function evaluate(
  envelopes: readonly DecisionEnvelope[],
  truth: ReadonlyMap<string, GroundTruth>,
  opts: EvalOptions,
): EvalResult {
  const rows = labelledAt(envelopes, truth, opts);
  const c = confusion(rows);
  const precision = c.tp + c.fp > 0 ? round4(c.tp / (c.tp + c.fp)) : 0;
  const recall = c.tp + c.fn > 0 ? round4(c.tp / (c.tp + c.fn)) : 0;
  const f1 = precision + recall > 0 ? round4((2 * precision * recall) / (precision + recall)) : 0;
  return {
    evaluatedAtMs: opts.evaluatedAtMs,
    decisions: envelopes.length,
    labelled: rows.length,
    positives: rows.filter((r) => r.labelFraud).length,
    counts: c,
    precision,
    recall,
    f1,
    alertPrecisionAtK: alertPrecisionAtK(rows, opts.k),
    k: opts.k,
  };
}

/**
 * How many of the labels available at `evaluatedAtMs` are actually right.
 *
 * Not a metric any platform can compute about itself. It exists here because
 * the generator knows the truth, and because the gap between the label and the
 * truth is the quantity the rest of this module is reasoning about blind.
 */
export function labelAccuracy(
  envelopes: readonly DecisionEnvelope[],
  truth: ReadonlyMap<string, GroundTruth>,
  evaluatedAtMs: Ms,
): { labelled: number; wrong: number; missedFraudsLabelledGenuine: number } {
  let labelled = 0, wrong = 0, missed = 0;
  for (const e of envelopes) {
    const g = truth.get(e.txnId);
    if (!g || g.knownAtMs > evaluatedAtMs) continue;
    labelled += 1;
    if (g.labelFraud !== g.actualFraud) {
      wrong += 1;
      if (g.actualFraud) missed += 1;
    }
  }
  return { labelled, wrong, missedFraudsLabelledGenuine: missed };
}

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4;
}

/**
 * The offline number: the model scored against a held-out slice of the same
 * pipeline that produced its training set.
 *
 * This is what gets reported in a model card, and it is computed here exactly
 * as it would be in practice — same feature builder, same bands, same rules,
 * one window later. Its distance from the online result is the quantity the
 * experiments are about.
 */
export interface OfflineEval {
  readonly rows: number;
  readonly positives: number;
  readonly counts: ConfusionCounts;
  readonly precision: number;
  readonly recall: number;
  readonly alertPrecisionAtK: number;
  readonly k: number;
}

export function offlineEvaluate(
  model: ModelSpec,
  rows: readonly TrainingRow[],
  policy: DecisionPolicy,
  rulePolicy: RulePolicy,
  k: number,
): OfflineEval {
  const scored = rows.map((r) => {
    const s = modelScore(model, r.x);
    const banded = bandFor(policy, s);
    const outcome = evaluateRules(rulePolicy, { values: r.x, amountMinor: r.amountMinor });
    const decision: Decision =
      outcome.strongest !== null && RANK[outcome.strongest] > RANK[banded]
        ? outcome.strongest
        : banded;
    return { s, alerted: decision !== "APPROVE", y: r.y === 1, txnId: r.txnId };
  });
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const r of scored) {
    if (r.alerted && r.y) tp += 1;
    else if (r.alerted) fp += 1;
    else if (r.y) fn += 1;
    else tn += 1;
  }
  const ranked = [...scored].sort((a, b) => b.s - a.s || (a.txnId < b.txnId ? -1 : 1)).slice(0, k);
  return {
    rows: rows.length,
    positives: scored.filter((r) => r.y).length,
    counts: { tp, fp, tn, fn },
    precision: tp + fp > 0 ? round4(tp / (tp + fp)) : 0,
    recall: tp + fn > 0 ? round4(tp / (tp + fn)) : 0,
    alertPrecisionAtK: ranked.length > 0
      ? round4(ranked.filter((r) => r.y).length / ranked.length) : 0,
    k,
  };
}
