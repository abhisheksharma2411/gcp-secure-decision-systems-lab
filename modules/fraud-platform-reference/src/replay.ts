// Replay: reconstructing a decision that was taken months ago, from the
// evidence it recorded.
//
// Two different questions get asked of a past decision and conflating them is
// how an audit turns into an argument.
//
//   reproduce()     Given the versions this decision cited, does the platform
//                   still produce the same answer? A failure here is a defect:
//                   something that was supposed to be immutable moved.
//
//   counterfactual() Given a version that did not exist then, what would the
//                   platform do now? A difference here is not a defect. It is
//                   the answer to "what does the threshold change buy us",
//                   and it must never be written back over the original.

import { decide } from "./decide.ts";
import { OnlineFeatureStore, type StoreConfig } from "./onlinestore.ts";
import { resolveAll, type Registry } from "./registry.ts";
import { FEATURE_NAMES, type DecisionEnvelope, type Decision } from "./types.ts";
import type { DecisionPolicy } from "./policy.ts";
import type { RulePolicy } from "./types.ts";

export interface ReplayOutcome {
  readonly txnId: string;
  readonly ok: boolean;
  readonly reasons: readonly string[];
  readonly replayed: DecisionEnvelope | null;
}

/**
 * Re-decide from the registry, using only what the envelope cited.
 *
 * The amount is taken from the event view rather than from the envelope,
 * because an envelope that carried every input would be able to reproduce
 * itself without the platform, which proves nothing about the platform.
 */
export function reproduce(
  env: DecisionEnvelope,
  reg: Registry,
  storeConfig: StoreConfig,
): ReplayOutcome {
  const r = resolveAll(reg, {
    eventViewVersion: env.versions.eventViewVersion,
    modelVersion: env.versions.modelVersion,
    rulePolicyVersion: env.versions.rulePolicyVersion,
    decisionPolicyVersion: env.versions.decisionPolicyVersion,
  });
  if ("missing" in r) {
    return { txnId: env.txnId, ok: false, reasons: r.missing.map((m) => `unresolved ${m}`), replayed: null };
  }
  const txn = r.view.byTxn.get(env.txnId);
  if (!txn) {
    return { txnId: env.txnId, ok: false, reasons: ["transaction absent from the event view"], replayed: null };
  }
  const store = new OnlineFeatureStore(r.view, storeConfig);
  const replayed = decide(txn, {
    store,
    model: r.model,
    challenger: null,
    rulePolicy: r.rules,
    policy: r.policy,
    eventViewVersion: r.view.version,
  }, env.decidedAtMs);

  const reasons: string[] = [];
  if (replayed.decision !== env.decision) {
    reasons.push(`decision ${env.decision} -> ${replayed.decision}`);
  }
  if (replayed.reason !== env.reason) reasons.push(`reason ${env.reason} -> ${replayed.reason}`);
  if (replayed.score !== env.score) reasons.push(`score ${env.score} -> ${replayed.score}`);
  if ((replayed.features === null) !== (env.features === null)) {
    reasons.push("feature presence changed");
  }
  if (replayed.features && env.features) {
    if (replayed.features.asOfMs !== env.features.asOfMs) {
      reasons.push(`feature asOf ${env.features.asOfMs} -> ${replayed.features.asOfMs}`);
    }
    for (const f of FEATURE_NAMES) {
      if (replayed.features.values[f] !== env.features.values[f]) {
        reasons.push(`feature ${f} ${env.features.values[f]} -> ${replayed.features.values[f]}`);
      }
    }
  }
  return { txnId: env.txnId, ok: reasons.length === 0, reasons, replayed };
}

export interface Counterfactual {
  readonly txnId: string;
  readonly historical: Decision;
  readonly underNewVersions: Decision;
  readonly changed: boolean;
}

/**
 * What a different policy or rule set would have decided, on the same
 * evidence, without touching the original record.
 *
 * The envelope is an input. Nothing here writes one.
 */
export function counterfactual(
  env: DecisionEnvelope,
  reg: Registry,
  storeConfig: StoreConfig,
  override: { policy?: DecisionPolicy; rules?: RulePolicy },
): Counterfactual | null {
  const r = resolveAll(reg, {
    eventViewVersion: env.versions.eventViewVersion,
    modelVersion: env.versions.modelVersion,
    rulePolicyVersion: env.versions.rulePolicyVersion,
    decisionPolicyVersion: env.versions.decisionPolicyVersion,
  });
  if ("missing" in r) return null;
  const txn = r.view.byTxn.get(env.txnId);
  if (!txn) return null;
  const store = new OnlineFeatureStore(r.view, storeConfig);
  const alt = decide(txn, {
    store,
    model: r.model,
    challenger: null,
    rulePolicy: override.rules ?? r.rules,
    policy: override.policy ?? r.policy,
    eventViewVersion: r.view.version,
  }, env.decidedAtMs);
  return {
    txnId: env.txnId,
    historical: env.decision,
    underNewVersions: alt.decision,
    changed: alt.decision !== env.decision,
  };
}
