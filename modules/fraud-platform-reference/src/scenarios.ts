// The property matrix.
//
// Each case is a claim the article makes, written as something that can go
// red. A case is worth having only if some deliberate change to the platform
// breaks it, so `tests/scenarios.test.ts` runs the whole matrix once per
// mutation and asserts exactly which cases fall over.

import { featuresAsOf, featuresAsOfReference, leaksFuture, sameValues } from "./features.ts";
import { FORBIDDEN_CASE_FIELDS } from "./cases.ts";
import { evaluate } from "./evaluate.ts";
import { DAY, T0 } from "./generate.ts";
import { parityReport } from "./parity.ts";
import { reproduce } from "./replay.ts";
import { DEFAULT_PIPELINE, runPipeline, type Mutation, type PipelineRun } from "./pipeline.ts";
import { FEATURE_NAMES, type DecisionEnvelope } from "./types.ts";

/** The instant every label from the decision window has matured. */
export const MATURITY_DAY = DEFAULT_PIPELINE.decideToDay + 45;
export const ALERT_BUDGET = 200;

const runs = new Map<string, PipelineRun>();

/** One pipeline run per mutation, kept because a run is not cheap. */
export function runFor(m: Mutation | null): PipelineRun {
  const key = m ?? "-";
  const cached = runs.get(key);
  if (cached) return cached;
  const r = runPipeline({ ...DEFAULT_PIPELINE, mutation: m });
  runs.set(key, r);
  return r;
}

export interface CaseResult {
  readonly id: string;
  readonly title: string;
  readonly covers: string;
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly note: string;
}

export interface MatrixCase {
  readonly id: string;
  readonly title: string;
  readonly covers: string;
  readonly check: (run: PipelineRun, m: Mutation | null) => { failures: string[]; note: string };
}

/** Deterministic sample of decisions that consulted the model. */
function sampleScored(envelopes: readonly DecisionEnvelope[], n: number): DecisionEnvelope[] {
  const scored = envelopes.filter((e) => e.features !== null);
  const step = Math.max(1, Math.floor(scored.length / n));
  const out: DecisionEnvelope[] = [];
  for (let i = 0; i < scored.length && out.length < n; i += step) {
    out.push(scored[i] as DecisionEnvelope);
  }
  return out;
}

export const MATRIX: readonly MatrixCase[] = [
  {
    id: "P01",
    title: "training features do not read the future",
    covers: "point-in-time correctness; leakage",
    check: (run) => {
      const rows = run.training.rows;
      const step = Math.max(1, Math.floor(rows.length / 60));
      let leaked = 0;
      let checked = 0;
      for (let i = 0; i < rows.length && checked < 60; i += step) {
        const r = rows[i] as (typeof rows)[number];
        checked += 1;
        if (leaksFuture(run.view, r.entityId, r.eventTimeMs, leakOf(run))) leaked += 1;
      }
      return {
        failures: leaked > 0 ? [`${leaked} of ${checked} sampled rows change when the future is deleted`] : [],
        note: `${checked} rows sampled, ${leaked} leaking`,
      };
    },
  },
  {
    id: "P02",
    title: "the indexed builder and the reference scan agree",
    covers: "independent oracle for the aggregate itself",
    check: (run) => {
      const rows = run.training.rows;
      const step = Math.max(1, Math.floor(rows.length / 40));
      const bad: string[] = [];
      let checked = 0;
      for (let i = 0; i < rows.length && checked < 40; i += step) {
        const r = rows[i] as (typeof rows)[number];
        checked += 1;
        const a = featuresAsOf(run.view, r.entityId, r.eventTimeMs).values;
        const b = featuresAsOfReference(run.view, r.entityId, r.eventTimeMs).values;
        if (!sameValues(a, b)) bad.push(r.txnId);
      }
      return {
        failures: bad.length > 0 ? [`${bad.length} disagreements, first ${bad[0]}`] : [],
        note: `${checked} rows compared against the linear scan`,
      };
    },
  },
  {
    id: "P03",
    title: "no training label was unavailable at the cutoff",
    covers: "label delay; verification latency",
    check: (run) => {
      const cutoff = T0 + run.config.labelCutoffDay * DAY;
      let early = 0;
      for (const r of run.training.rows) {
        const g = run.world.truth.get(r.txnId);
        if (g && g.knownAtMs > cutoff) early += 1;
      }
      return {
        failures: early > 0 ? [`${early} rows carry a label that had not arrived`] : [],
        note: `${run.training.unlabelledInWindow} rows in the window were dropped for want of a label`,
      };
    },
  },
  {
    id: "P04",
    title: "the training manifest describes the set that was built",
    covers: "model card; release gate",
    check: (run) => {
      const f: string[] = [];
      if (!run.training.manifest.pointInTime) f.push("manifest reports a non-point-in-time build");
      if (run.training.manifest.rows !== run.training.rows.length) f.push("row count disagrees");
      const pos = run.training.rows.reduce((n, r) => n + r.y, 0);
      if (run.training.manifest.positives !== pos) f.push("positive count disagrees");
      return { failures: f, note: `${run.training.manifest.rows} rows, ${pos} positive` };
    },
  },
  {
    id: "P05",
    title: "online and offline features are compared row by row, not in aggregate",
    covers: "training/serving skew; parity measurement",
    check: (run) => {
      const p = parityReport(run.view, run.envelopes, run.eventTimeOf, "EVENT_TIME");
      const q = parityReport(run.view, run.envelopes, run.eventTimeOf, "SERVED_AS_OF");
      const f: string[] = [];
      if (q.rowMismatchRate !== 0) f.push(`served-aligned parity is ${q.rowMismatchRate}, not 0`);
      if (p.rowMismatchRate > 0.2) f.push(`event-time parity mismatch ${p.rowMismatchRate} exceeds 0.2`);
      return {
        failures: f,
        note: `event-time mismatch ${p.rowMismatchRate}, served-aligned ${q.rowMismatchRate}`,
      };
    },
  },
  {
    id: "P06",
    title: "every envelope names all five versions",
    covers: "decision evidence; reproducibility",
    check: (run) => {
      let bad = 0;
      for (const e of run.envelopes) {
        const v = e.versions;
        if (!v.eventViewVersion || !v.featureSetVersion || !v.modelVersion
          || !v.rulePolicyVersion || !v.decisionPolicyVersion) bad += 1;
      }
      return {
        failures: bad > 0 ? [`${bad} envelopes missing a version`] : [],
        note: `${run.envelopes.length} envelopes checked`,
      };
    },
  },
  {
    id: "P07",
    title: "a score is present exactly when the model was consulted",
    covers: "envelope contract",
    check: (run) => {
      let bad = 0;
      for (const e of run.envelopes) {
        if ((e.score === null) !== (e.features === null)) bad += 1;
      }
      return {
        failures: bad > 0 ? [`${bad} envelopes break the score/feature biconditional`] : [],
        note: `${run.fallbacks} decisions reached without the model`,
      };
    },
  },
  {
    id: "P08",
    title: "a used feature row records how old it was",
    covers: "freshness; auditability",
    check: (run) => {
      let bad = 0;
      for (const e of run.envelopes) {
        if (e.features === null) continue;
        if (e.featureAgeMs === null || e.features.asOfMs <= 0) bad += 1;
      }
      return {
        failures: bad > 0 ? [`${bad} envelopes used a row without recording its age`] : [],
        note: `${run.envelopes.length - run.fallbacks} rows used`,
      };
    },
  },
  {
    id: "P09",
    title: "a stored decision replays to the same answer",
    covers: "replay; registry; versioned evidence",
    check: (run) => {
      const sample = sampleScored(run.envelopes, 40);
      const bad: string[] = [];
      for (const e of sample) {
        const r = reproduce(e, run.registry, run.config.store);
        if (!r.ok) bad.push(`${e.txnId}: ${r.reasons.join(", ")}`);
      }
      return {
        failures: bad.length > 0 ? [`${bad.length} of ${sample.length} did not replay`, bad[0] as string] : [],
        note: `${sample.length} decisions replayed`,
      };
    },
  },
  {
    id: "P10",
    title: "a rule can only make a decision stricter",
    covers: "rule precedence; score versus rule versus policy",
    check: (run) => {
      let bad = 0;
      for (const e of run.envelopes) {
        if (e.firedRules.length === 0) continue;
        if (e.reason === "RULE_REVIEW" && e.score !== null && e.score > run.config.policy.declineAbove) {
          bad += 1;
        }
      }
      return {
        failures: bad > 0 ? [`${bad} decisions were weakened by a rule`] : [],
        note: `${run.envelopes.filter((e) => e.firedRules.length > 0).length} decisions had a rule fire`,
      };
    },
  },
  {
    id: "P11",
    title: "almost nothing is labelled at the moment it is decided",
    covers: "verification latency; why same-day evaluation is not evaluation",
    check: (run) => {
      const atEnd = evaluate(run.envelopes, run.world.truth, evalOpts(run, run.config.decideToDay, null));
      const atMaturity = evaluate(run.envelopes, run.world.truth, evalOpts(run, MATURITY_DAY, null));
      const share = atMaturity.labelled > 0 ? atEnd.labelled / atMaturity.labelled : 1;
      return {
        failures: share > 0.05 ? [`${(share * 100).toFixed(1)}% of labels were available immediately`] : [],
        note: `${atEnd.labelled} labels at the decision window's end, ${atMaturity.labelled} at maturity`,
      };
    },
  },
  {
    id: "P12",
    title: "the platform still finds most frauds once the labels arrive",
    covers: "measured accuracy; recall at maturity",
    check: (run, m) => {
      const e = evaluate(run.envelopes, run.world.truth, evalOpts(run, MATURITY_DAY, m));
      return {
        failures: e.recall < 0.5 ? [`recall at maturity is ${e.recall}`] : [],
        note: `P ${e.precision} R ${e.recall} alert-precision@${ALERT_BUDGET} ${e.alertPrecisionAtK}`,
      };
    },
  },
  {
    id: "P13",
    title: "the training set draws on more than one label source",
    covers: "sample selection bias; investigator feedback",
    check: (run) => {
      const s = run.training.manifest.bySource;
      const used = (Object.keys(s) as (keyof typeof s)[]).filter((k) => s[k] > 0);
      return {
        failures: used.length < 2 ? [`only ${used.join(", ")} contributed labels`] : [],
        note: `INVESTIGATOR ${s.INVESTIGATOR}, DISPUTE ${s.DISPUTE}, ASSUMED_GENUINE ${s.ASSUMED_GENUINE}`,
      };
    },
  },
  {
    id: "P14",
    title: "a case record carries a reference, not an identity",
    covers: "data minimisation; investigation",
    check: (run) => {
      const f: string[] = [];
      for (const c of run.cases.opened) {
        for (const forbidden of FORBIDDEN_CASE_FIELDS) {
          if (Object.prototype.hasOwnProperty.call(c, forbidden)) {
            f.push(`case record exposes ${forbidden}`);
          }
        }
        if (c.entityRef.includes("ent-")) f.push("entity reference contains the raw identifier");
      }
      if (run.cases.opened.length > run.cases.capacity) f.push("more cases opened than capacity allows");
      return {
        failures: [...new Set(f)],
        note: `${run.cases.routed} routed, ${run.cases.capacity} capacity, ${run.cases.overCapacity} unworked`,
      };
    },
  },
  {
    id: "P15",
    title: "the busiest entities are served the oldest rows",
    covers: "hot key; feature freshness",
    check: (run) => {
      const pairs: { n: number; age: number }[] = [];
      for (const e of run.envelopes) {
        if (e.features === null || e.featureAgeMs === null) continue;
        const idx = run.view.byEntity.get(e.entityId);
        if (!idx) continue;
        let n = 0;
        for (const t of idx.times) {
          if (t >= e.decidedAtMs - DAY && t < e.decidedAtMs) n += 1;
        }
        pairs.push({ n, age: e.featureAgeMs });
      }
      const busy = pairs.filter((p) => p.n >= 6);
      const quiet = pairs.filter((p) => p.n <= 2);
      const mean = (xs: { age: number }[]) =>
        xs.length > 0 ? xs.reduce((a, c) => a + c.age, 0) / xs.length : 0;
      const mb = mean(busy);
      const mq = mean(quiet);
      return {
        failures: busy.length > 0 && mb <= mq ? ["busy entities were not served older rows"] : [],
        note: `mean age ${Math.round(mq / 1000)}s for quiet entities, ${Math.round(mb / 1000)}s for busy ones`,
      };
    },
  },
  {
    id: "P16",
    title: "a challenger is recorded and never binds",
    covers: "shadow mode; champion/challenger",
    check: (run) => {
      const challenger = runPipeline({
        ...DEFAULT_PIPELINE,
        mutation: run.config.mutation,
        challenger: run.model,
        modelVersion: "1.0.0-champion-copy",
      });
      let bound = 0;
      let recorded = 0;
      for (const e of challenger.envelopes) {
        if (e.shadow === null) continue;
        recorded += 1;
        if (e.shadow.bound as boolean) bound += 1;
      }
      return {
        failures: bound > 0 ? [`${bound} shadow results were allowed to bind`] : [],
        note: `${recorded} decisions carried a challenger score`,
      };
    },
  },
];

function leakOf(run: PipelineRun) {
  return run.config.mutation === "leak-future-window" ? "FUTURE_WINDOW" as const : "NONE" as const;
}

function evalOpts(run: PipelineRun, day: number, m: Mutation | null) {
  return {
    evaluatedAtMs: T0 + day * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: m === "count-declined-as-genuine",
    ignoreLabelDelay: false,
  };
}

export function runCase(c: MatrixCase, m: Mutation | null = null): CaseResult {
  const run = runFor(m);
  const { failures, note } = c.check(run, m);
  return { id: c.id, title: c.title, covers: c.covers, passed: failures.length === 0, failures, note };
}

const matrixCache = new Map<string, CaseResult[]>();

/**
 * The whole matrix for one mutation.
 *
 * Memoised because the checks are not cheap — several of them replay thousands
 * of decisions — and because a cached result is the same result, which is the
 * property the determinism gate depends on.
 */
export function runMatrix(m: Mutation | null = null): CaseResult[] {
  const key = m ?? "-";
  const cached = matrixCache.get(key);
  if (cached) return cached;
  const out = MATRIX.map((c) => runCase(c, m));
  matrixCache.set(key, out);
  return out;
}

export { FEATURE_NAMES };
