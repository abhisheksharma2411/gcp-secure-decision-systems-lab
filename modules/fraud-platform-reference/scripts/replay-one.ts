// Print one decision envelope and replay it.
//
//   node scripts/replay-one.ts            a decision a rule declined
//   node scripts/replay-one.ts --reason FALLBACK_STALE_FEATURES
//   node scripts/replay-one.ts --txn txn-ent-00123-f0002

import { counterfactual, reproduce } from "../src/replay.ts";
import { POLICY_2026_10_2 } from "../src/policy.ts";
import { runFor } from "../src/scenarios.ts";
import type { DecisionEnvelope } from "../src/types.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes("--help")) {
  console.log("usage: node scripts/replay-one.ts [--reason CODE] [--txn ID]");
  process.exit(0);
}

const run = runFor(null);
const wantTxn = flag("--txn");
const wantReason = flag("--reason") ?? "RULE_DECLINE";
const env: DecisionEnvelope | undefined = wantTxn
  ? run.envelopes.find((e) => e.txnId === wantTxn)
  : run.envelopes.find((e) => e.reason === wantReason);

if (!env) {
  console.error(`no decision matched. reasons present: ${
    [...new Set(run.envelopes.map((e) => e.reason))].join(", ")}`);
  process.exit(1);
}

const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
const L: string[] = [];
L.push(`transaction      ${env.txnId}`);
L.push(`entity           ${env.entityId}`);
L.push(`decided at       ${iso(env.decidedAtMs)}`);
L.push("");
L.push(`decision         ${env.decision}  (${env.reason})`);
L.push(`rules fired      ${env.firedRules.join(", ") || "none"}`);
L.push(`score            ${env.score ?? "none — the model was not consulted"}`);
if (env.features) {
  L.push(`features as of   ${iso(env.features.asOfMs)}  (age ${env.featureAgeMs} ms at use)`);
  for (const [k, v] of Object.entries(env.features.values)) {
    L.push(`  ${k.padEnd(22)} ${v}`);
  }
} else {
  L.push("features         none");
}
L.push(`degraded         ${env.degraded.join(", ") || "none"}`);
L.push("");
L.push("versions");
for (const [k, v] of Object.entries(env.versions)) L.push(`  ${k.padEnd(22)} ${v}`);
L.push("");

const r = reproduce(env, run.registry, run.config.store);
L.push(`replay           ${r.ok ? "reproduced exactly" : `DIVERGED: ${r.reasons.join("; ")}`}`);
const c = counterfactual(env, run.registry, run.config.store, { policy: POLICY_2026_10_2 });
if (c) {
  L.push(`under ${POLICY_2026_10_2.version}  ${c.underNewVersions}`
    + `${c.changed ? "  (would differ; the stored record is unchanged)" : "  (same)"}`);
}
L.push("");
L.push("Simulated result. No cloud project, no credentials, no network.");
console.log(L.join("\n"));
