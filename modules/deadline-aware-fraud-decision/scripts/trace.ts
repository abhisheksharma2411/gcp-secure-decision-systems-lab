// Print one decision envelope, stage by stage.
//
//   node scripts/trace.ts --case C09
//   node scripts/trace.ts --list
//
// The point of the envelope is that this output is enough to re-derive the
// decision without the system that produced it.

import { MATRIX, runCase, TOTAL_BUDGET_MS } from "../src/scenarios.ts";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: node scripts/trace.ts [--case C09] [--list]");
  process.exit(0);
}

if (argv.includes("--list")) {
  for (const c of MATRIX) console.log(`${c.id}  ${c.title}`);
  process.exit(0);
}

const id = flag("case") ?? "C09";
const chosen = MATRIX.find((c) => c.id === id);
if (!chosen) {
  console.error(`no such case: ${id}. Try --list.`);
  process.exit(1);
}

const result = runCase(chosen);
const e = result.envelope;
const zero = e.deadlineMs - TOTAL_BUDGET_MS;
const rel = (t: number) => `+${String(t - zero).padStart(3)} ms`;

console.log(`case ${chosen.id}: ${chosen.title}`);
console.log(`transaction ${e.transactionId}   tier ${e.riskTier}`);
console.log("");
console.log(`network event        ${rel(zero)}`);
console.log(`received             ${rel(e.startedAtMs)}   (event lag ${e.eventLagMs} ms)`);
for (const s of e.stages) {
  const span = s.outcome === "SKIPPED"
    ? "not started"
    : `${rel(s.startedAtMs)} -> ${rel(s.endedAtMs)}  spent ${s.spentMs} of ${s.allowanceMs} allowed`;
  console.log(`${s.stage.padEnd(20)} ${span}   ${s.outcome}`);
}
console.log(`decision emitted     ${rel(e.emittedAtMs)}   deadline ${rel(e.deadlineMs)}`);
console.log("");
console.log(`decision   ${e.decision}  (${e.reason}, ${e.path} path)`);
console.log(`deadline   ${e.deadlineMet ? "met" : "MISSED"} with ${e.remainingAtEmitMs} ms remaining`);
console.log(`score      ${e.score ?? "none"}`);
console.log(`features   ${e.featureSetVersion ?? "none"}` +
  (e.featureStalenessMs === null ? "" : `  age ${e.featureStalenessMs} ms at use`));
console.log(`model      ${e.modelId ?? "none"} ${e.modelVersion ?? ""}`.trimEnd());
console.log(`policy     ${e.policyVersion}`);
console.log(`degraded   ${e.degraded.length ? e.degraded.join(", ") : "nothing"}`);
