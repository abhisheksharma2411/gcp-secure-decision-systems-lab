// Runs every experiment and writes results/ deterministically.
//
//   node scripts/report.ts
//
// No cloud project, no credentials, no network. Re-running produces
// byte-identical output.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DAY, T0 } from "../src/generate.ts";
import { leaksFuture, type Leak } from "../src/features.ts";
import { evaluate, labelAccuracy } from "../src/evaluate.ts";
import { distributionShift, parityReport } from "../src/parity.ts";
import { counterfactual, reproduce } from "../src/replay.ts";
import { POLICY_2026_10_2 } from "../src/policy.ts";
import { RULES_2026_10_2 } from "../src/rules.ts";
import { DEFAULT_STORE } from "../src/onlinestore.ts";
import {
  DEFAULT_PIPELINE, MUTATIONS, runPipeline, type Mutation,
} from "../src/pipeline.ts";
import { ALERT_BUDGET, MATURITY_DAY, MATRIX, runFor, runMatrix } from "../src/scenarios.ts";
import type { DecisionEnvelope } from "../src/types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, "..", "results");
mkdirSync(RESULTS, { recursive: true });

const base = runFor(null);

// --- E1: the property matrix ------------------------------------------------

const matrix = runMatrix(null).map((r) => ({
  id: r.id, title: r.title, covers: r.covers, passed: r.passed, note: r.note,
}));

// --- E2: what the labels look like as they arrive ---------------------------

const labelCurve = [
  DEFAULT_PIPELINE.decideToDay, 80, 84, 91, 98, 105, MATURITY_DAY,
].map((day) => {
  const e = evaluate(base.envelopes, base.world.truth, {
    evaluatedAtMs: T0 + day * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
  });
  const acc = labelAccuracy(base.envelopes, base.world.truth, T0 + day * DAY);
  return {
    day,
    daysAfterLastDecision: day - DEFAULT_PIPELINE.decideToDay,
    labelled: e.labelled,
    positives: e.positives,
    precision: e.precision,
    recall: e.recall,
    alertPrecisionAtK: e.alertPrecisionAtK,
    labelsWrong: acc.wrong,
  };
});

// --- E3: four feature builders, one oracle ----------------------------------

const LEAKS: Leak[] = ["NONE", "INCLUSIVE", "FUTURE_WINDOW", "FULL_HISTORY"];
const leakDetection = LEAKS.map((leak) => {
  const rows = base.training.rows;
  const step = Math.max(1, Math.floor(rows.length / 200));
  let checked = 0;
  let detected = 0;
  for (let i = 0; i < rows.length && checked < 200; i += step) {
    const r = rows[i] as (typeof rows)[number];
    checked += 1;
    if (leaksFuture(base.view, r.entityId, r.eventTimeMs, leak)) detected += 1;
  }
  return { leak, sampled: checked, detectedByTruncation: detected };
});

// --- E4: what a leak buys the offline number, and costs the online one ------

const leaked = runPipeline({ ...DEFAULT_PIPELINE, mutation: "leak-future-window" });
const leakImpact = [
  { build: "point-in-time", run: base },
  { build: "window closes an hour late", run: leaked },
].map(({ build, run }) => {
  const online = evaluate(run.envelopes, run.world.truth, {
    evaluatedAtMs: T0 + MATURITY_DAY * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
  });
  return {
    build,
    offline: {
      rows: run.offline.rows,
      precision: run.offline.precision,
      recall: run.offline.recall,
      alertPrecisionAtK: run.offline.alertPrecisionAtK,
    },
    online: {
      decisions: online.decisions,
      precision: online.precision,
      recall: online.recall,
      alertPrecisionAtK: online.alertPrecisionAtK,
    },
  };
});

// --- E5: distribution monitoring against row-level parity -------------------

const servingValues = base.envelopes
  .filter((e) => e.features !== null)
  .map((e) => (e.features as NonNullable<typeof e.features>).values);
const leakedServing = leaked.envelopes
  .filter((e) => e.features !== null)
  .map((e) => (e.features as NonNullable<typeof e.features>).values);

const monitoringComparison = [
  { build: "point-in-time", run: base, serving: servingValues, leak: "NONE" as Leak },
  {
    build: "window closes an hour late",
    run: leaked,
    serving: leakedServing,
    leak: "FUTURE_WINDOW" as Leak,
  },
].map(({ build, run, serving, leak }) => {
  const shift = distributionShift(run.training.rows.map((r) => r.x), serving);
  const worst = shift.reduce((a, c) => (c.lInfinity > a.lInfinity ? c : a), shift[0] as typeof shift[0]);
  const sampled = leakDetection.find((d) => d.leak === leak);
  const rowParity = parityReport(run.view, run.envelopes, run.eventTimeOf, "EVENT_TIME", leak);
  return {
    build,
    worstFeature: worst.feature,
    worstLInfinity: worst.lInfinity,
    rowMismatchRate: rowParity.rowMismatchRate,
    perFeature: shift,
    rowsLeakingInSample: sampled ? sampled.detectedByTruncation : 0,
    sampleSize: sampled ? sampled.sampled : 0,
  };
});

// --- E6: online/offline parity under two alignments -------------------------

const parity = (["EVENT_TIME", "SERVED_AS_OF"] as const).map((alignment) => {
  const p = parityReport(base.view, base.envelopes, base.eventTimeOf, alignment);
  return {
    alignment,
    rows: p.rows,
    rowMismatchRate: p.rowMismatchRate,
    byFeature: p.byFeature,
  };
});

const servedAligned = runPipeline({ ...DEFAULT_PIPELINE, alignment: "SERVED_AS_OF" });
const alignmentOutcome = [
  { alignment: "EVENT_TIME", run: base },
  { alignment: "SERVED_AS_OF", run: servedAligned },
].map(({ alignment, run }) => {
  const online = evaluate(run.envelopes, run.world.truth, {
    evaluatedAtMs: T0 + MATURITY_DAY * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
  });
  return {
    alignment,
    trainingRows: run.training.rows.length,
    offlineRecall: run.offline.recall,
    onlinePrecision: online.precision,
    onlineRecall: online.recall,
    alertPrecisionAtK: online.alertPrecisionAtK,
  };
});

// --- E7: freshness as a function of how busy the key is ---------------------

const freshnessSweep = [0, 15_000, 45_000, 110_000, 240_000].map((lagMsPerEvent) => {
  const run = runPipeline({
    ...DEFAULT_PIPELINE,
    store: { ...DEFAULT_STORE, lagMsPerEvent },
  });
  const ages = run.envelopes
    .filter((e) => e.featureAgeMs !== null)
    .map((e) => e.featureAgeMs as number)
    .sort((a, b) => a - b);
  const online = evaluate(run.envelopes, run.world.truth, {
    evaluatedAtMs: T0 + MATURITY_DAY * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
  });
  const stale = run.envelopes.filter((e) => e.reason === "FALLBACK_STALE_FEATURES").length;
  return {
    lagMsPerEvent,
    p50AgeMs: ages.length > 0 ? (ages[Math.floor(ages.length * 0.5)] as number) : 0,
    p99AgeMs: ages.length > 0 ? (ages[Math.floor(ages.length * 0.99)] as number) : 0,
    staleFallbacks: stale,
    recall: online.recall,
    precision: online.precision,
  };
});

// --- E8: a pipeline that stops advancing ------------------------------------

const frozenAt = T0 + (DEFAULT_PIPELINE.decideFromDay + 3) * DAY;
const frozen = runPipeline({
  ...DEFAULT_PIPELINE,
  store: { ...DEFAULT_STORE, frozenAfterMs: frozenAt },
});
const frozenReasons: Record<string, number> = {};
for (const e of frozen.envelopes) frozenReasons[e.reason] = (frozenReasons[e.reason] ?? 0) + 1;
const frozenEval = evaluate(frozen.envelopes, frozen.world.truth, {
  evaluatedAtMs: T0 + MATURITY_DAY * DAY,
  k: ALERT_BUDGET,
  countDeclinedAsGenuine: false,
  ignoreLabelDelay: false,
});

// --- E9: a threshold change, and what it does to history --------------------

const sample = base.envelopes.filter((e) => e.features !== null);
const cf = sample
  .map((e) => counterfactual(e, base.registry, base.config.store, { policy: POLICY_2026_10_2 }))
  .filter((c) => c !== null);
const cfRules = sample
  .map((e) => counterfactual(e, base.registry, base.config.store, { rules: RULES_2026_10_2 }))
  .filter((c) => c !== null);
const replayAfterChange = sample.filter((_, i) => i % 50 === 0)
  .map((e) => reproduce(e, base.registry, base.config.store));

// --- E9b: how fresh a training window can be, given how late labels arrive --

const windowSweep = [21, 35, 49, 63, 70].map((trainToDay) => {
  const run = runPipeline({
    ...DEFAULT_PIPELINE,
    trainToDay,
    holdoutToDay: trainToDay + 7,
  });
  const online = evaluate(run.envelopes, run.world.truth, {
    evaluatedAtMs: T0 + MATURITY_DAY * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: false,
    ignoreLabelDelay: false,
  });
  const s2 = run.training.manifest.bySource;
  return {
    trainToDay,
    daysBeforeTheCutoff: DEFAULT_PIPELINE.labelCutoffDay - trainToDay,
    rows: run.training.rows.length,
    positives: run.training.manifest.positives,
    positiveShare: run.training.rows.length > 0
      ? Math.round((run.training.manifest.positives / run.training.rows.length) * 1e6) / 1e6 : 0,
    droppedForWantOfALabel: run.training.unlabelledInWindow,
    assumedGenuine: s2.ASSUMED_GENUINE,
    precision: online.precision,
    recall: online.recall,
  };
});

// --- E10: champion and challenger -------------------------------------------

const challengerModel = runPipeline({
  ...DEFAULT_PIPELINE,
  trainFromDay: 7,
  trainToDay: 28,
  holdoutToDay: 35,
  modelVersion: "2.0.0",
}).model;
const shadowRun = runPipeline({ ...DEFAULT_PIPELINE, challenger: challengerModel });
let shadowDisagree = 0;
let shadowBound = 0;
for (const e of shadowRun.envelopes) {
  if (e.shadow === null) continue;
  if (e.shadow.challengerDecision !== e.decision) shadowDisagree += 1;
  if (e.shadow.bound as boolean) shadowBound += 1;
}

// --- E10b: two transactions, one score, two outcomes ------------------------

const scored = base.envelopes
  .filter((e) => e.score !== null)
  .sort((a, b) => (a.score as number) - (b.score as number));
const pairs: {
  score: [number, number];
  decision: [string, string];
  reason: [string, string];
  rules: [string, string];
  featureAgeMs: [number | null, number | null];
  txn: [string, string];
}[] = [];
for (let i = 1; i < scored.length && pairs.length < 3; i += 1) {
  const a = scored[i - 1] as DecisionEnvelope;
  const b = scored[i] as DecisionEnvelope;
  if (a.decision === b.decision) continue;
  if (Math.abs((a.score as number) - (b.score as number)) > 0.005) continue;
  pairs.push({
    score: [a.score as number, b.score as number],
    decision: [a.decision, b.decision],
    reason: [a.reason, b.reason],
    rules: [a.firedRules.join("+") || "none", b.firedRules.join("+") || "none"],
    featureAgeMs: [a.featureAgeMs, b.featureAgeMs],
    txn: [a.txnId, b.txnId],
  });
  i += 1; // do not reuse b as the left half of the next pair
}

// --- E11: negative controls -------------------------------------------------

const controls = MUTATIONS.map((m: Mutation) => {
  const red = runMatrix(m).filter((r) => !r.passed).map((r) => r.id);
  const run = runFor(m);
  const online = evaluate(run.envelopes, run.world.truth, {
    evaluatedAtMs: T0 + MATURITY_DAY * DAY,
    k: ALERT_BUDGET,
    countDeclinedAsGenuine: m === "count-declined-as-genuine",
    ignoreLabelDelay: false,
  });
  let changed = 0;
  for (let i = 0; i < base.envelopes.length; i += 1) {
    if ((base.envelopes[i] as DecisionEnvelope).decision !== (run.envelopes[i] as DecisionEnvelope).decision) {
      changed += 1;
    }
  }
  return {
    removed: m,
    casesTurnedRed: red,
    detected: red.length > 0,
    blunt: red.length === MATRIX.length,
    decisionsChanged: changed,
    trainingRows: run.training.rows.length,
    trainingPositives: run.training.manifest.positives,
    precision: online.precision,
    recall: online.recall,
  };
});

// --- E12: complete decision latency against model inference -----------------

const latency = {
  complete: base.latency.complete,
  inference: base.latency.inference,
  note: "Stage costs are assumptions. Article 8 owns the budget argument.",
};

// --- write -------------------------------------------------------------------

const payload = {
  generatedFrom: "scripts/report.ts",
  evaluatedAt: new Date(T0).toISOString(),
  note: "Simulated result. Deterministic. No cloud project, no credentials, no network.",
  world: {
    entities: base.world.config.entities,
    days: base.world.config.days,
    transactions: base.world.txns.length,
    compromisedEntities: base.world.compromised.length,
    seed: base.world.config.seed,
  },
  windows: {
    trainFromDay: DEFAULT_PIPELINE.trainFromDay,
    trainToDay: DEFAULT_PIPELINE.trainToDay,
    holdoutToDay: DEFAULT_PIPELINE.holdoutToDay,
    labelCutoffDay: DEFAULT_PIPELINE.labelCutoffDay,
    decideFromDay: DEFAULT_PIPELINE.decideFromDay,
    decideToDay: DEFAULT_PIPELINE.decideToDay,
    maturityDay: MATURITY_DAY,
  },
  training: {
    rows: base.training.manifest.rows,
    positives: base.training.manifest.positives,
    bySource: base.training.manifest.bySource,
    droppedForWantOfALabel: base.training.unlabelledInWindow,
    featureSetVersion: base.training.manifest.featureSetVersion,
  },
  model: {
    name: base.model.name,
    version: base.model.version,
    weights: base.model.weights,
    bias: base.model.bias,
  },
  matrix,
  labelCurve,
  leakDetection,
  leakImpact,
  monitoringComparison,
  parity,
  alignmentOutcome,
  freshnessSweep,
  windowSweep,
  frozenPipeline: {
    frozenAfterDay: DEFAULT_PIPELINE.decideFromDay + 3,
    reasons: frozenReasons,
    precision: frozenEval.precision,
    recall: frozenEval.recall,
  },
  thresholdChange: {
    sampled: cf.length,
    changedByPolicy: cf.filter((c) => c.changed).length,
    changedByRules: cfRules.filter((c) => c.changed).length,
    storedDecisionsStillReplay: replayAfterChange.filter((r) => r.ok).length,
    storedDecisionsReplayed: replayAfterChange.length,
  },
  shadow: {
    decisionsWithChallenger: shadowRun.envelopes.filter((e) => e.shadow !== null).length,
    challengerDisagreed: shadowDisagree,
    challengerBound: shadowBound,
  },
  cases: {
    routed: base.cases.routed,
    capacity: base.cases.capacity,
    unworked: base.cases.overCapacity,
    shownFields: base.cases.opened[0]?.shownFields ?? [],
  },
  similarScoresDifferentOutcomes: pairs,
  negativeControls: controls,
  latency,
};
writeFileSync(join(RESULTS, "platform.json"), JSON.stringify(payload, null, 2) + "\n");

// --- the readable version ----------------------------------------------------

const L: string[] = [];
const pct = (n: number, d: number) => `${((n / d) * 100).toFixed(2)}%`;
const secs = (ms: number) => `${Math.round(ms / 1000)}`;

L.push("# fraud-platform-reference results");
L.push("");
L.push("Generated by `scripts/report.ts`. **Simulated result.** Deterministic:");
L.push("no cloud project, no credentials, no network. Every rate, amount and");
L.push("delay below is an assumption chosen to exercise the machinery, not a");
L.push("measurement of anything. See `docs/MODEL.md`.");
L.push("");
L.push(`World: ${base.world.config.entities} entities, ${base.world.config.days} days, `
  + `${base.world.txns.length} transactions, ${base.world.compromised.length} compromised entities.`);
L.push(`Train days ${DEFAULT_PIPELINE.trainFromDay}-${DEFAULT_PIPELINE.trainToDay}, `
  + `holdout to day ${DEFAULT_PIPELINE.holdoutToDay}, label cutoff day ${DEFAULT_PIPELINE.labelCutoffDay}, `
  + `decisions days ${DEFAULT_PIPELINE.decideFromDay}-${DEFAULT_PIPELINE.decideToDay}, `
  + `labels mature day ${MATURITY_DAY}.`);
L.push("");

L.push("## The same decisions, measured on five different days");
L.push("");
L.push("Nothing about the decisions changes between these rows. Only the labels");
L.push("arrive.");
L.push("");
L.push("| day | days after the last decision | labelled | positives | precision | recall | alert precision @" + ALERT_BUDGET + " |");
L.push("|---:|---:|---:|---:|---:|---:|---:|");
for (const r of labelCurve) {
  L.push(`| ${r.day} | ${r.daysAfterLastDecision} | ${r.labelled} | ${r.positives} `
    + `| ${r.precision} | ${r.recall} | ${r.alertPrecisionAtK} |`);
}
L.push("");

L.push("## Four feature builders and one oracle");
L.push("");
L.push("The oracle deletes everything at or after the instant a value claims to");
L.push("describe and recomputes. A value that moves was reading the future.");
L.push("");
L.push("| builder | rows sampled | rows that moved |");
L.push("|---|---:|---:|");
for (const d of leakDetection) L.push(`| ${d.leak} | ${d.sampled} | ${d.detectedByTruncation} |`);
L.push("");

L.push("## What an hour of leakage buys, and what it costs");
L.push("");
L.push("| build | offline precision | offline recall | offline alert precision | online precision | online recall | online alert precision |");
L.push("|---|---:|---:|---:|---:|---:|---:|");
for (const r of leakImpact) {
  L.push(`| ${r.build} | ${r.offline.precision} | ${r.offline.recall} | ${r.offline.alertPrecisionAtK} `
    + `| ${r.online.precision} | ${r.online.recall} | ${r.online.alertPrecisionAtK} |`);
}
L.push("");

L.push("## Distribution monitoring against row-level parity");
L.push("");
L.push("The first number is the statistic a managed monitoring service computes");
L.push("between the training and serving populations. The last two are row-level:");
L.push("how often the offline builder disagrees with what was served, and how many");
L.push("sampled rows change when the future is deleted.");
L.push("");
L.push("| build | largest L-infinity across features | feature | rows disagreeing with serving | rows leaking in sample |");
L.push("|---|---:|---|---:|---:|");
for (const r of monitoringComparison) {
  L.push(`| ${r.build} | ${r.worstLInfinity} | ${r.worstFeature} | ${r.rowMismatchRate} `
    + `| ${r.rowsLeakingInSample} / ${r.sampleSize} |`);
}
L.push("");

L.push("## Online/offline parity");
L.push("");
for (const p of parity) {
  L.push(`**${p.alignment}** — ${p.rows} decisions replayed, `
    + `${p.rowMismatchRate} of rows disagree on at least one feature.`);
  L.push("");
  L.push("| feature | rows disagreeing | rate | mean offline − online |");
  L.push("|---|---:|---:|---:|");
  for (const f of p.byFeature) {
    L.push(`| ${f.feature} | ${f.mismatched} | ${f.rate} | ${f.meanDelta} |`);
  }
  L.push("");
}
L.push("| training alignment | rows | offline recall | online precision | online recall | alert precision |");
L.push("|---|---:|---:|---:|---:|---:|");
for (const a of alignmentOutcome) {
  L.push(`| ${a.alignment} | ${a.trainingRows} | ${a.offlineRecall} | ${a.onlinePrecision} `
    + `| ${a.onlineRecall} | ${a.alertPrecisionAtK} |`);
}
L.push("");

L.push("## Freshness as a function of how busy the key is");
L.push("");
L.push("Only the refresh cost per event changes.");
L.push("");
L.push("| lag added per event in the trailing day (ms) | p50 age (s) | p99 age (s) | stale fallbacks | precision | recall |");
L.push("|---:|---:|---:|---:|---:|---:|");
for (const f of freshnessSweep) {
  L.push(`| ${f.lagMsPerEvent} | ${secs(f.p50AgeMs)} | ${secs(f.p99AgeMs)} | ${f.staleFallbacks} `
    + `| ${f.precision} | ${f.recall} |`);
}
L.push("");

L.push("## A pipeline that stops advancing");
L.push("");
L.push(`Feature publication freezes on day ${DEFAULT_PIPELINE.decideFromDay + 3}. `
  + "Decisions continue.");
L.push("");
L.push("| reason | count |");
L.push("|---|---:|");
for (const [k, v] of Object.entries(frozenReasons).sort()) L.push(`| ${k} | ${v} |`);
L.push("");
L.push(`Precision ${frozenEval.precision}, recall ${frozenEval.recall} `
  + `against ${base.envelopes.length} decisions.`);
L.push("");

L.push("## Changing a threshold without rewriting history");
L.push("");
L.push(`Of ${cf.length} stored decisions, a lower decline threshold would change `
  + `${cf.filter((c) => c.changed).length}, and an added rule would change `
  + `${cfRules.filter((c) => c.changed).length}. `
  + `All ${replayAfterChange.length} sampled decisions still replay to what they `
  + `originally said: ${replayAfterChange.filter((r) => r.ok).length} of `
  + `${replayAfterChange.length}.`);
L.push("");

L.push("## How fresh a training window can be");
L.push("");
L.push(`The cutoff is fixed at day ${DEFAULT_PIPELINE.labelCutoffDay}. Only the end of the`);
L.push("training window moves, so later windows contain transactions whose labels");
L.push("have not arrived.");
L.push("");
L.push("| window ends on day | days before the cutoff | rows | positives | positive share | rows with no label yet | precision | recall |");
L.push("|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const w of windowSweep) {
  L.push(`| ${w.trainToDay} | ${w.daysBeforeTheCutoff} | ${w.rows} | ${w.positives} `
    + `| ${w.positiveShare} | ${w.droppedForWantOfALabel} | ${w.precision} | ${w.recall} |`);
}
L.push("");

L.push("## Champion and challenger");
L.push("");
L.push(`${shadowRun.envelopes.filter((e) => e.shadow !== null).length} decisions carried a `
  + `challenger score. The challenger disagreed on ${shadowDisagree} of them `
  + `(${pct(shadowDisagree, Math.max(1, shadowRun.envelopes.filter((e) => e.shadow !== null).length))}) `
  + `and bound ${shadowBound}.`);
L.push("");

L.push("## Investigation");
L.push("");
L.push(`${base.cases.routed} decisions were routed to review against a capacity of `
  + `${base.cases.capacity}; ${base.cases.overCapacity} were never worked. `
  + `A case record shows: ${(base.cases.opened[0]?.shownFields ?? []).join(", ")}.`);
L.push("");

L.push("## Two transactions, almost the same score, different answers");
L.push("");
L.push("| score | decision | reason | rules fired | feature age (ms) |");
L.push("|---:|---|---|---|---:|");
for (const p of pairs) {
  for (const i of [0, 1] as const) {
    L.push(`| ${p.score[i]} | ${p.decision[i]} | ${p.reason[i]} | ${p.rules[i]} `
      + `| ${p.featureAgeMs[i] ?? "n/a"} |`);
  }
}
L.push("");
L.push("The envelope answers the question the score cannot: the second answer");
L.push("came from a rule or a policy band, not from a different opinion about");
L.push("the entity.");
L.push("");

L.push("## Complete decision latency against model inference");
L.push("");
L.push("| measured | n | p50 | p95 | p99 | max |");
L.push("|---|---:|---:|---:|---:|---:|");
L.push(`| model inference alone | ${latency.inference.n} | ${latency.inference.p50} `
  + `| ${latency.inference.p95} | ${latency.inference.p99} | ${latency.inference.max} |`);
L.push(`| complete decision | ${latency.complete.n} | ${latency.complete.p50} `
  + `| ${latency.complete.p95} | ${latency.complete.p99} | ${latency.complete.max} |`);
L.push("");
L.push("Stage costs are assumptions. The deadline argument belongs to Article 8.");
L.push("");

L.push("## Negative controls");
L.push("");
L.push("| mechanism removed | cases that turn red | decisions changed | training rows | positives | precision | recall |");
L.push("|---|---|---:|---:|---:|---:|---:|");
for (const c of controls) {
  L.push(`| ${c.removed} | ${c.casesTurnedRed.join(", ") || "**none**"} | ${c.decisionsChanged} `
    + `| ${c.trainingRows} | ${c.trainingPositives} | ${c.precision} | ${c.recall} |`);
}
L.push("");

L.push("## Property matrix");
L.push("");
L.push("| case | covers | result | note |");
L.push("|---|---|---|---|");
for (const r of matrix) {
  L.push(`| **${r.id}** ${r.title} | ${r.covers} | ${r.passed ? "PASS" : "FAIL"} | ${r.note} |`);
}
L.push("");
L.push(`**${matrix.filter((m) => m.passed).length}/${matrix.length} cases pass.**`);
L.push("");
writeFileSync(join(RESULTS, "report.md"), L.join("\n"));

console.log("wrote results/platform.json and results/report.md");
