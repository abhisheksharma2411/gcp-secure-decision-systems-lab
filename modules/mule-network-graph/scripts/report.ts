// Runs every experiment and writes results/results.json and results/report.md.
// Every figure in the article comes from one of these two files. No wall-clock
// time is written, so a re-run is byte-identical.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINES, runBaseline } from "../src/baselines.ts";
import { clusters } from "../src/cluster.ts";
import { MODES, detect, flaggedSet, type AccountResult, type Mode } from "../src/detect.ts";
import { confusion, falsePositivesByRole, ringOutcomes, roleSizes } from "../src/evaluate.ts";
import { buildGraph, type View } from "../src/graph.ts";
import { ringMoney } from "../src/money.ts";
import { oracleChain, oraclePassThrough } from "../src/oracle.ts";
import { DEFAULT_PARAMS as P, MUTATIONS, SIGNALS, chainThrough, passThrough } from "../src/signals.ts";
import { DAY, HOUR, RING_PATTERNS, type RingPattern } from "../src/types.ts";
import { DEFAULT_CONFIG, buildWorld } from "../src/world.ts";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "results");
mkdirSync(out, { recursive: true });

const world = buildWorld();
const obs = world.observed;
const truth = world.truth;
const VIEWS: View[] = ["firm", "consortium"];
const graphs = { firm: buildGraph(obs, "firm"), consortium: buildGraph(obs, "consortium") };
const pounds = (pence: number): number => Math.round(pence) / 100;
const pct = (a: number, b: number): number => (b === 0 ? 0 : Math.round((10000 * a) / b) / 100);
const hours = (min: number): number => Math.round((10 * min) / HOUR) / 10;
const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---- world -------------------------------------------------------------
const firmIds = new Set(obs.accounts.filter((a) => a.firm === "R").map((a) => a.id));
const mulesAtFirm = [...truth.muleOf.keys()].filter((m) => firmIds.has(m));
const worldSummary = {
  accounts: obs.accounts.length,
  firmAccounts: firmIds.size,
  payments: obs.payments.length,
  firmVisiblePayments: obs.payments.filter((p) => firmIds.has(p.from) || firmIds.has(p.to)).length,
  deviceLinks: obs.deviceLinks.length,
  rings: truth.rings.length,
  ringsByPattern: Object.fromEntries(RING_PATTERNS.map((p) => [p, truth.rings.filter((r) => r.pattern === p).length])),
  muleAccounts: truth.muleOf.size,
  muleAccountsAtFirm: mulesAtFirm.length,
  legitimateRoles: roleSizes(truth),
  victimPayments: truth.rings.reduce((s, r) => s + r.victimPayments.length, 0),
  victimValuePounds: pounds(obs.payments.filter((p) => truth.rings.some((r) => r.victimPayments.includes(p.id))).reduce((s, p) => s + p.amount, 0)),
};

// ---- detection, every view and mode ------------------------------------
const runs = new Map<string, Map<string, AccountResult>>();
for (const v of VIEWS) for (const m of MODES) runs.set(`${v}/${m}`, detect(graphs[v], m));

const signalTally = (r: Map<string, AccountResult>): Record<string, number> => {
  const t: Record<string, number> = {};
  for (const x of r.values()) {
    if (x.flaggedAt === null) continue;
    const who = truth.muleOf.has(x.account) ? "mule" : "legitimate";
    const k = `${who}: ${x.signalsAtFlag.join(" + ")}`;
    t[k] = (t[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(t).sort());
};

const byPattern = (outcomes: ReturnType<typeof ringOutcomes>): Record<RingPattern, { rings: number; found: number; accountsAtFirm: number; flagged: number }> =>
  Object.fromEntries(RING_PATTERNS.map((p) => {
    const xs = outcomes.filter((o) => o.pattern === p);
    return [p, {
      rings: xs.length,
      found: xs.filter((o) => o.found).length,
      accountsAtFirm: xs.reduce((s, o) => s + o.membersAtFirm, 0),
      flagged: xs.reduce((s, o) => s + o.flaggedAtFirm, 0),
    }];
  })) as Record<RingPattern, { rings: number; found: number; accountsAtFirm: number; flagged: number }>;

const detection = VIEWS.map((v) => {
  const r = runs.get(`${v}/online`) as Map<string, AccountResult>;
  const f = flaggedSet(r);
  const outcomes = ringOutcomes(obs, truth, f);
  return {
    view: v,
    confusion: confusion(obs, truth, f),
    ringsFound: outcomes.filter((o) => o.found).length,
    ringsByPattern: byPattern(outcomes),
    falsePositivesByRole: falsePositivesByRole(truth, f),
    fastOrganisersFlagged: [...truth.fastOrganisers].filter((x) => f.has(x)).length,
    fastOrganisers: truth.fastOrganisers.size,
    signalsAtFlag: signalTally(r),
  };
});

// ---- freshness: what the first flag is worth ----------------------------
const freshness = VIEWS.flatMap((v) => MODES.map((m) => {
  const money = ringMoney(obs, truth, runs.get(`${v}/${m}`) as Map<string, AccountResult>);
  const total = money.reduce((s, x) => s + x.victimIntoFirm, 0);
  const actionable = money.reduce((s, x) => s + x.actionable, 0);
  const delays = money.filter((x) => x.delay !== null).map((x) => x.delay as number);
  return {
    view: v,
    mode: m,
    ringsFlagged: delays.length,
    victimIntoFirmPounds: pounds(total),
    actionablePounds: pounds(actionable),
    actionablePct: pct(actionable, total),
    medianDelayHours: delays.length ? hours(median(delays) as number) : null,
    perRing: money.map((x) => ({
      ring: x.ring,
      pattern: x.pattern,
      delayHours: x.delay === null ? null : hours(x.delay),
      victimIntoFirmPounds: pounds(x.victimIntoFirm),
      actionablePounds: pounds(x.actionable),
    })),
  };
}));

// ---- baselines (negative controls) --------------------------------------
const firmOnline = runs.get("firm/online") as Map<string, AccountResult>;
const baselines = BASELINES.map((b) => {
  const f = runBaseline(graphs.firm, b, firmOnline);
  return {
    baseline: b,
    flagged: f.size,
    confusion: confusion(obs, truth, f),
    ringsFound: ringOutcomes(obs, truth, f).filter((o) => o.found).length,
    falsePositivesByRole: falsePositivesByRole(truth, f),
  };
});

// ---- mutations ----------------------------------------------------------
const mutations = MUTATIONS.map((m) => {
  const f = flaggedSet(detect(graphs.firm, "online", P, m));
  const outcomes = ringOutcomes(obs, truth, f);
  return {
    mutation: m,
    confusion: confusion(obs, truth, f),
    ringsFound: outcomes.filter((o) => o.found).length,
    ringsByPattern: byPattern(outcomes),
    falsePositivesByRole: falsePositivesByRole(truth, f),
  };
});

// ---- review cases -------------------------------------------------------
const flaggedFirm = flaggedSet(firmOnline);
const cases = clusters(graphs.firm, flaggedFirm);
const review = {
  flaggedAccounts: flaggedFirm.size,
  cases: cases.length,
  casesAllMules: cases.filter((c) => c.every((a) => truth.muleOf.has(a))).length,
  casesAllLegitimate: cases.filter((c) => c.every((a) => !truth.muleOf.has(a))).length,
  casesMixed: cases.filter((c) => c.some((a) => truth.muleOf.has(a)) && c.some((a) => !truth.muleOf.has(a))).length,
  casesSpanningOneRingOnly: cases.filter((c) => {
    const rings = new Set(c.filter((a) => truth.muleOf.has(a)).map((a) => truth.muleOf.get(a)));
    return rings.size === 1;
  }).length,
  caseSizes: cases.map((c) => c.length),
};

// ---- oracle agreement (a sample; the tests run a larger one) ------------
const oracle = VIEWS.map((v) => {
  const g = graphs[v];
  const sample = g.firmAccounts.filter((a, i) => truth.muleOf.has(a) || i % 25 === 0);
  let evaluations = 0, ptAgree = 0, chainAgree = 0, chainPositive = 0;
  for (const a of sample) {
    for (const d of [7, 14, 21, 28]) {
      const t = d * DAY - 1;
      evaluations++;
      const x = passThrough(g, a, t, P);
      const y = oraclePassThrough(obs, v, a, t, P.lookback, P.hopWindow);
      if (x.fastValue === y.fastValue && x.arrivedValue === y.arrivedValue) ptAgree++;
      const c = chainThrough(g, a, t, P) !== null;
      if (c) chainPositive++;
      if (c === oracleChain(obs, v, a, t, P.lookback, P.hopWindow, P.retention)) chainAgree++;
    }
  }
  return { view: v, accounts: sample.length, evaluations, passThroughAgree: ptAgree, chainAgree, chainPositive };
});

// ---- worked example -----------------------------------------------------
const exampleRing = truth.rings.find((r) => r.id === "ring-chain-1") ?? truth.rings[0];
const exMembers = new Set(exampleRing.members);
const alias = new Map<string, string>();
exampleRing.members.forEach((m, i) => alias.set(m, `${firmIds.has(m) ? "R" : "X"}-mule-${i + 1}`));
const exPays = obs.payments.filter((p) => exMembers.has(p.to) || exMembers.has(p.from));
const firstAt = Math.min(...exPays.map((p) => p.at));
const outsiders = new Map<string, string>();
const name = (id: string, isVictimEdge: boolean, isCash: boolean): string => {
  const a = alias.get(id) ?? outsiders.get(id);
  if (a) return a;
  const kind = isVictimEdge ? "victim" : isCash ? "merchant" : "other";
  const n = [...outsiders.values()].filter((x) => x.startsWith(kind)).length + 1;
  outsiders.set(id, `${kind}-${n}`);
  return `${kind}-${n}`;
};
const victimSet = new Set(exampleRing.victimPayments);
const cashSet = new Set(exampleRing.cashOutPayments);
const flagOf = (m: Mode): number | null => {
  const r = runs.get(`firm/${m}`) as Map<string, AccountResult>;
  const ts = exampleRing.members.map((x) => r.get(x)?.flaggedAt).filter((t): t is number => typeof t === "number");
  return ts.length ? Math.min(...ts) : null;
};
const exFlags = Object.fromEntries(MODES.map((m) => [m, flagOf(m)]));
const exampleRows = exPays.slice(0, 40).map((p) => ({
  minuteFromFirst: p.at - firstAt,
  from: name(p.from, victimSet.has(p.id), false),
  to: name(p.to, false, cashSet.has(p.id)),
  pounds: pounds(p.amount),
  kind: victimSet.has(p.id) ? "victim" : cashSet.has(p.id) ? "cash-out" : "mule-to-mule",
}));
const exMoney = MODES.map((m) => {
  const rm = ringMoney(obs, truth, runs.get(`firm/${m}`) as Map<string, AccountResult>).find((x) => x.ring === exampleRing.id);
  return { mode: m, flaggedMinuteFromFirst: exFlags[m] === null ? null : (exFlags[m] as number) - firstAt, actionablePounds: rm ? pounds(rm.actionable) : 0, victimIntoFirmPounds: rm ? pounds(rm.victimIntoFirm) : 0 };
});
const firstFlagged = (firmOnline.get(exampleRing.members[0])?.signalsAtFlag) ?? [];

// ---- sensitivity: mules that move money within minutes ------------------
const fastCfg = { ...DEFAULT_CONFIG, hopDelay: [1, 15] as [number, number] };
const fastWorld = buildWorld(fastCfg);
const fastGraph = buildGraph(fastWorld.observed, "firm");
const fastMules = MODES.map((m) => {
  const r = detect(fastGraph, m);
  const money = ringMoney(fastWorld.observed, fastWorld.truth, r);
  const total = money.reduce((s, x) => s + x.victimIntoFirm, 0);
  const actionable = money.reduce((s, x) => s + x.actionable, 0);
  const delays = money.filter((x) => x.delay !== null).map((x) => x.delay as number);
  const f = flaggedSet(r);
  return {
    mode: m,
    hopDelayMinutes: fastCfg.hopDelay,
    ringsFlagged: delays.length,
    confusion: confusion(fastWorld.observed, fastWorld.truth, f),
    actionablePct: pct(actionable, total),
    actionablePounds: pounds(actionable),
    victimIntoFirmPounds: pounds(total),
    medianDelayHours: delays.length ? hours(median(delays) as number) : null,
  };
});

// ---- held-out seeds: the thresholds were chosen on seed 27 ----------------
const heldOut = [28, 29, 30].map((seed) => {
  const hw = buildWorld({ ...DEFAULT_CONFIG, seed });
  const f = flaggedSet(detect(buildGraph(hw.observed, "firm"), "online"));
  const outcomes = ringOutcomes(hw.observed, hw.truth, f);
  return {
    seed,
    confusion: confusion(hw.observed, hw.truth, f),
    ringsFound: outcomes.filter((o) => o.found).length,
    falsePositivesByRole: falsePositivesByRole(hw.truth, f),
  };
});

const results = {
  label: "Simulated result. Synthetic data only; no real account, bank or payment.",
  params: { ...P, lookbackHours: P.lookback / HOUR, hopWindowHours: P.hopWindow / HOUR },
  signals: SIGNALS,
  world: worldSummary,
  detection,
  freshness,
  fastMules,
  heldOut,
  baselines,
  mutations,
  review,
  oracle,
  workedExample: {
    ring: exampleRing.id,
    pattern: exampleRing.pattern,
    members: exampleRing.members.map((m) => alias.get(m)),
    firstMuleSignalsAtFlag: firstFlagged,
    payments: exampleRows,
    paymentsTotal: exPays.length,
    byMode: exMoney,
  },
};
writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2) + "\n");

// ---- report.md ----------------------------------------------------------
const L: string[] = [];
L.push("# Mule network graph - results", "");
L.push("**Simulated result.** Synthetic data only. Regenerate with `make report`; the output is byte-identical on re-run.", "");
L.push("## World", "");
L.push(`- ${worldSummary.accounts} accounts, ${worldSummary.firmAccounts} at the receiving firm R; ${worldSummary.payments} payments, ${worldSummary.firmVisiblePayments} visible to R`);
L.push(`- ${worldSummary.rings} planted rings (${RING_PATTERNS.map((p) => `${p} ${worldSummary.ringsByPattern[p]}`).join(", ")}); ${worldSummary.muleAccounts} mule accounts, ${worldSummary.muleAccountsAtFirm} at R`);
L.push(`- ${worldSummary.victimPayments} victim payments worth £${worldSummary.victimValuePounds.toFixed(2)}`);
L.push(`- Legitimate roles at R: ${Object.entries(worldSummary.legitimateRoles).map(([k, n]) => `${k} ${n}`).join(", ")}`, "");

L.push("## Detection at the end of the window (online mode)", "");
L.push("| view | flagged | true pos | false pos | missed | precision | recall | rings found (of 16) |");
L.push("|---|---:|---:|---:|---:|---:|---:|---:|");
for (const d of detection) {
  const c = d.confusion;
  L.push(`| ${d.view} | ${c.tp + c.fp} | ${c.tp} | ${c.fp} | ${c.fn} | ${c.precision.toFixed(3)} | ${c.recall.toFixed(3)} | ${d.ringsFound} |`);
}
L.push("");
L.push("Rings found / mule accounts flagged, by pattern:", "");
L.push("| pattern | rings | firm view: found | firm view: accounts flagged | consortium: found | consortium: accounts flagged |");
L.push("|---|---:|---:|---:|---:|---:|");
for (const p of RING_PATTERNS) {
  const f = detection[0].ringsByPattern[p];
  const c = detection[1].ringsByPattern[p];
  L.push(`| ${p} | ${f.rings} | ${f.found} | ${f.flagged} of ${f.accountsAtFirm} | ${c.found} | ${c.flagged} of ${c.accountsAtFirm} |`);
}
L.push("");
L.push(`False positives by legitimate role (firm view): ${Object.entries(detection[0].falsePositivesByRole).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}. Fast organisers flagged: ${detection[0].fastOrganisersFlagged} of ${detection[0].fastOrganisers}.`, "");
L.push("Signals at the moment of flagging (firm view):", "");
for (const [k, n] of Object.entries(detection[0].signalsAtFlag)) L.push(`- ${k}: ${n}`);
L.push("");

L.push("Held-out seeds (thresholds were chosen while looking at seed 27; firm view, online):", "");
L.push("| seed | true pos | false pos | missed | precision | recall | rings found | false positives by role |");
L.push("|---:|---:|---:|---:|---:|---:|---:|---|");
for (const h of heldOut) L.push(`| ${h.seed} | ${h.confusion.tp} | ${h.confusion.fp} | ${h.confusion.fn} | ${h.confusion.precision.toFixed(3)} | ${h.confusion.recall.toFixed(3)} | ${h.ringsFound} | ${Object.entries(h.falsePositivesByRole).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ") || "none"} |`);
L.push("");

L.push("## Freshness: victim money the firm can still act on at the first flag", "");
L.push("| view | mode | rings flagged | median hours to first flag | actionable | of victim money into R mules |");
L.push("|---|---|---:|---:|---:|---:|");
for (const f of freshness) L.push(`| ${f.view} | ${f.mode} | ${f.ringsFlagged} | ${f.medianDelayHours ?? "-"} | ${f.actionablePct.toFixed(2)}% (£${f.actionablePounds.toFixed(2)}) | £${f.victimIntoFirmPounds.toFixed(2)} |`);
L.push("");

L.push(`Sensitivity: the same world with fast mules holding money ${fastCfg.hopDelay[0]}-${fastCfg.hopDelay[1]} minutes per hop instead of ${DEFAULT_CONFIG.hopDelay[0]}-${DEFAULT_CONFIG.hopDelay[1]} (firm view):`, "");
L.push("| mode | rings flagged | precision | recall | median hours to first flag | actionable |");
L.push("|---|---:|---:|---:|---:|---:|");
for (const f of fastMules) L.push(`| ${f.mode} | ${f.ringsFlagged} | ${f.confusion.precision.toFixed(3)} | ${f.confusion.recall.toFixed(3)} | ${f.medianDelayHours ?? "-"} | ${f.actionablePct.toFixed(2)}% (£${f.actionablePounds.toFixed(2)} of £${f.victimIntoFirmPounds.toFixed(2)}) |`);
L.push("");

L.push("## Negative controls: simpler detectors (firm view)", "");
L.push("| detector | flagged | true pos | false pos | precision | recall | rings found |");
L.push("|---|---:|---:|---:|---:|---:|---:|");
L.push(`| graph queries (this module) | ${detection[0].confusion.tp + detection[0].confusion.fp} | ${detection[0].confusion.tp} | ${detection[0].confusion.fp} | ${detection[0].confusion.precision.toFixed(3)} | ${detection[0].confusion.recall.toFixed(3)} | ${detection[0].ringsFound} |`);
for (const b of baselines) L.push(`| ${b.baseline} | ${b.flagged} | ${b.confusion.tp} | ${b.confusion.fp} | ${b.confusion.precision.toFixed(3)} | ${b.confusion.recall.toFixed(3)} | ${b.ringsFound} |`);
L.push("");

L.push("## Mutations: remove one constraint, measure the damage (firm view, online)", "");
L.push("| mutation | true pos | false pos | precision | recall | rings found | false positives by role |");
L.push("|---|---:|---:|---:|---:|---:|---|");
L.push(`| none | ${detection[0].confusion.tp} | ${detection[0].confusion.fp} | ${detection[0].confusion.precision.toFixed(3)} | ${detection[0].confusion.recall.toFixed(3)} | ${detection[0].ringsFound} | ${Object.entries(detection[0].falsePositivesByRole).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ")} |`);
for (const m of mutations) L.push(`| ${m.mutation} | ${m.confusion.tp} | ${m.confusion.fp} | ${m.confusion.precision.toFixed(3)} | ${m.confusion.recall.toFixed(3)} | ${m.ringsFound} | ${Object.entries(m.falsePositivesByRole).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ")} |`);
L.push("");

L.push("## Review cases (firm view, online)", "");
L.push(`- ${review.flaggedAccounts} flagged accounts group into ${review.cases} cases (connected components over payments and shared devices between flagged accounts)`);
L.push(`- ${review.casesAllMules} cases contain only mule accounts, ${review.casesAllLegitimate} only legitimate accounts, ${review.casesMixed} both`);
L.push(`- case sizes: ${review.caseSizes.join(", ")}`, "");

L.push("## Independent oracle", "");
for (const o of oracle) L.push(`- ${o.view}: ${o.evaluations} evaluations over ${o.accounts} accounts; pass-through agrees ${o.passThroughAgree}/${o.evaluations}; chain agrees ${o.chainAgree}/${o.evaluations} (${o.chainPositive} positive)`);
L.push("");

L.push(`## Worked example: ${exampleRing.id}`, "");
L.push(`Members: ${results.workedExample.members.join(", ")}. First mule's signals at its flag (online): ${firstFlagged.join(" + ") || "none"}.`, "");
L.push("| minute | from | to | £ | kind |");
L.push("|---:|---|---|---:|---|");
for (const r of exampleRows) L.push(`| ${r.minuteFromFirst} | ${r.from} | ${r.to} | ${r.pounds.toFixed(2)} | ${r.kind} |`);
L.push(exPays.length > exampleRows.length ? `\n(first ${exampleRows.length} of ${exPays.length} payments)` : "");
L.push("");
L.push("| mode | first flag (minute) | actionable £ | victim money into R mules £ |");
L.push("|---|---:|---:|---:|");
for (const e of exMoney) L.push(`| ${e.mode} | ${e.flaggedMinuteFromFirst ?? "-"} | ${e.actionablePounds.toFixed(2)} | ${e.victimIntoFirmPounds.toFixed(2)} |`);
L.push("");
writeFileSync(join(out, "report.md"), L.join("\n"));

console.log(`report: world ${worldSummary.accounts} accounts, ${worldSummary.rings} rings; firm online precision ${detection[0].confusion.precision} recall ${detection[0].confusion.recall}; oracle ${oracle.map((o) => `${o.view} ${o.passThroughAgree}+${o.chainAgree}/${2 * o.evaluations}`).join(", ")}`);
console.log("report: wrote results/results.json and results/report.md");
