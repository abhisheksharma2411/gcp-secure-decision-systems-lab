// The whole platform, end to end, in one deterministic function.
//
// Ingest -> event view -> point-in-time training set -> model -> registry ->
// online store -> decisions -> cases -> labels -> evaluation -> replay.
//
// Every mutation this module tests is a named, single-line departure from that
// path, applied through `Mutation`. A control that changed two things at once
// would prove nothing about either.

import { buildEventView, type EventView, type Leak } from "./features.ts";
import { DAY, DEFAULT_WORLD, generateWorld, T0, type World } from "./generate.ts";
import { buildTrainingSet, type TrainingSet } from "./training.ts";
import { DEFAULT_TRAIN, trainLogistic } from "./model.ts";
import { OnlineFeatureStore, DEFAULT_STORE, type StoreConfig } from "./onlinestore.ts";
import { POLICY_2026_10_1, type DecisionPolicy } from "./policy.ts";
import { RULES_2026_10_1 } from "./rules.ts";
import { decide } from "./decide.ts";
import { openCases, DEFAULT_QUEUE, type QueueResult } from "./cases.ts";
import { MutableRegistry, type Registry } from "./registry.ts";
import { offlineEvaluate, type OfflineEval } from "./evaluate.ts";
import { completeMs, DEFAULT_PROFILE, stageCosts, summarise, type LatencySummary } from "./latency.ts";
import type { DecisionEnvelope, ModelSpec, Ms, RulePolicy } from "./types.ts";

/**
 * The mechanisms this module claims to implement, each expressed as its own
 * removal. Running the matrix under one of these must turn a named set of
 * cases red and leave the rest green.
 */
export const MUTATIONS = [
  "leak-future-window",
  "ignore-label-delay",
  "investigator-labels-only",
  "count-declined-as-genuine",
  "rules-may-weaken",
  "envelope-omits-feature-asof",
] as const;

export type Mutation = (typeof MUTATIONS)[number];

export const EVENT_VIEW_VERSION = "events-2026.10.1";

/** Transport lag from the network event to the decision service, in ms. */
export const DECISION_LAG_MS = 12;

/** Which past instant a training row's features describe. */
export type Alignment = "EVENT_TIME" | "SERVED_AS_OF";

export interface PipelineConfig {
  readonly trainFromDay: number;
  readonly trainToDay: number;
  /** Offline holdout: after the training window, before the decisions. */
  readonly holdoutToDay: number;
  readonly labelCutoffDay: number;
  readonly decideFromDay: number;
  readonly decideToDay: number;
  readonly alignment: Alignment;
  readonly store: StoreConfig;
  readonly policy: DecisionPolicy;
  readonly rules: RulePolicy;
  readonly modelVersion: string;
  readonly mutation: Mutation | null;
  /** A second model, scored on every decision and never allowed to bind. */
  readonly challenger: ModelSpec | null;
}

export const DEFAULT_PIPELINE: PipelineConfig = {
  trainFromDay: 0,
  trainToDay: 21,
  holdoutToDay: 28,
  // 28 + 45: the day every label from the training and holdout windows has
  // matured. Choosing it any earlier would mean training on a label mix the
  // platform could not actually have had.
  labelCutoffDay: 73,
  decideFromDay: 70,
  decideToDay: 77,
  alignment: "EVENT_TIME",
  store: DEFAULT_STORE,
  policy: POLICY_2026_10_1,
  rules: RULES_2026_10_1,
  modelVersion: "1.0.0",
  mutation: null,
  challenger: null,
};

export interface PipelineRun {
  readonly config: PipelineConfig;
  readonly world: World;
  readonly view: EventView;
  readonly training: TrainingSet;
  readonly holdout: TrainingSet;
  readonly model: ModelSpec;
  readonly offline: OfflineEval;
  readonly store: OnlineFeatureStore;
  readonly envelopes: readonly DecisionEnvelope[];
  readonly eventTimeOf: ReadonlyMap<string, Ms>;
  readonly cases: QueueResult;
  readonly registry: Registry;
  readonly latency: { complete: LatencySummary; inference: LatencySummary };
  readonly fallbacks: number;
}

let cachedWorld: World | null = null;
let cachedView: EventView | null = null;

/** The world is independent of every mutation, so it is generated once. */
export function world(): World {
  if (cachedWorld === null) cachedWorld = generateWorld(DEFAULT_WORLD);
  return cachedWorld;
}

/**
 * The event view is immutable and identical across every run in a process, so
 * it is built once. Nothing downstream may mutate it; `buildEventView` is
 * still exported for the truncation oracle, which needs a different one.
 */
export function eventView(): EventView {
  if (cachedView === null) cachedView = buildEventView(EVENT_VIEW_VERSION, world().txns);
  return cachedView;
}

export function runPipeline(cfg: PipelineConfig = DEFAULT_PIPELINE): PipelineRun {
  const w = world();
  const m = cfg.mutation;
  const leak: Leak = m === "leak-future-window" ? "FUTURE_WINDOW" : "NONE";
  const view = eventView();
  const store = new OnlineFeatureStore(view, cfg.store);

  const resolver = cfg.alignment === "SERVED_AS_OF"
    ? (entityId: string, eventTimeMs: Ms) => store.asOfAt(entityId, eventTimeMs + DECISION_LAG_MS)
    : null;
  const common = {
    labelCutoffMs: T0 + cfg.labelCutoffDay * DAY,
    leak,
    ignoreLabelDelay: m === "ignore-label-delay",
    investigatorLabelsOnly: m === "investigator-labels-only",
    asOfResolver: resolver,
  };

  const training = buildTrainingSet(view, w.txns, w.truth, {
    ...common,
    fromMs: T0 + cfg.trainFromDay * DAY,
    toMs: T0 + cfg.trainToDay * DAY,
  });
  const holdout = buildTrainingSet(view, w.txns, w.truth, {
    ...common,
    fromMs: T0 + cfg.trainToDay * DAY,
    toMs: T0 + cfg.holdoutToDay * DAY,
  });

  const model = trainLogistic(training.rows, training.manifest, {
    ...DEFAULT_TRAIN,
    version: cfg.modelVersion,
  });

  const reg = new MutableRegistry();
  reg.registerEventView(view);
  reg.registerModel(model);
  reg.registerRulePolicy(cfg.rules);
  reg.registerDecisionPolicy(cfg.policy);

  const fromMs = T0 + cfg.decideFromDay * DAY;
  const toMs = T0 + cfg.decideToDay * DAY;
  const envelopes: DecisionEnvelope[] = [];
  const eventTimeOf = new Map<string, Ms>();
  const complete: number[] = [];
  const inference: number[] = [];
  let seq = 0;

  for (const t of w.txns) {
    if (t.eventTimeMs < fromMs || t.eventTimeMs >= toMs) continue;
    const env = decide(t, {
      store,
      model,
      challenger: cfg.challenger,
      rulePolicy: cfg.rules,
      policy: cfg.policy,
      eventViewVersion: view.version,
    }, t.eventTimeMs + DECISION_LAG_MS);
    const mutated = applyEnvelopeMutation(env, m);
    envelopes.push(mutated);
    eventTimeOf.set(t.txnId, t.eventTimeMs);
    const costs = stageCosts(seq + 1, DEFAULT_PROFILE, mutated.score !== null);
    complete.push(completeMs(costs));
    if (mutated.score !== null) inference.push(costs.inferenceMs);
    seq += 1;
  }

  return {
    config: cfg,
    world: w,
    view,
    training,
    holdout,
    model,
    offline: offlineEvaluate(model, holdout.rows, cfg.policy, cfg.rules, 200),
    store,
    envelopes,
    eventTimeOf,
    cases: openCases(envelopes, w.truth, fromMs, toMs, DEFAULT_QUEUE),
    registry: reg.freeze(),
    latency: { complete: summarise(complete), inference: summarise(inference) },
    fallbacks: envelopes.filter((e) => e.features === null).length,
  };
}

/**
 * Envelope-level controls.
 *
 * Both are applied to the finished record rather than inside `decide`, so the
 * mechanism being removed is visible in one place and cannot quietly change
 * anything else about how the decision was reached.
 */
function applyEnvelopeMutation(env: DecisionEnvelope, m: Mutation | null): DecisionEnvelope {
  if (m === "rules-may-weaken") {
    // Let a rule that fired turn a decline back into a review.
    if (env.firedRules.length === 0 || env.decision !== "DECLINE") return env;
    return { ...env, decision: "REVIEW", reason: "RULE_REVIEW" };
  }
  if (m === "envelope-omits-feature-asof") {
    // Keep the values, drop the instant they describe. The record still looks
    // complete; nothing downstream can check freshness, parity or replay.
    if (env.features === null) return env;
    return {
      ...env,
      features: { ...env.features, asOfMs: 0 },
      featureAgeMs: null,
    };
  }
  return env;
}
