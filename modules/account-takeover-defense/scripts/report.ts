// Runs every policy, sweep and mutation, and writes results/results.json and
// results/report.md. Byte-identical on every run: no clock, fixed seeds, sorted keys.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLAIMS, FRICTION_BUDGET, failing, ownerSignedInDuringHold, type ClaimId } from "../src/claims.ts";
import { summarize, type Summary } from "../src/metrics.ts";
import { oracle } from "../src/oracle.ts";
import { MUTATIONS, baseline, design, mutate, type Mutation, type PolicyConfig } from "../src/policy.ts";
import { COMPLETION, PRICES, run, type RunOutput } from "../src/simulate.ts";
import type { AttackClass, World } from "../src/types.ts";
import { CUSTOMER_COUNT, DAYS, PLANTED, buildWorld, stamp } from "../src/world.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "results");
mkdirSync(outDir, { recursive: true });

const world = buildWorld();
let failures = 0;

function agree(w: World, r: RunOutput, s: Summary): { outcomes: number; disagreements: number; promptsMatch: boolean; loginsMatch: boolean; smsMatch: boolean } {
  const o = oracle(w, r);
  const ids = Object.keys(s.perAttack);
  const dis = ids.filter((k) => s.perAttack[k] !== o.perAttack[k]).length;
  return {
    outcomes: ids.length,
    disagreements: dis,
    promptsMatch: o.loginPrompts === s.friction.stepUps,
    loginsMatch: o.realLogins === s.friction.realLogins,
    smsMatch: o.carrierSms === s.sms.totalSent && o.carrierCostCents === Math.round(s.sms.totalCostUsd * 100),
  };
}

const takeovers = (s: Summary): number => (["A1", "A2", "A3", "A4"] as AttackClass[]).reduce((n, c) => n + (s.outcomes[c]?.TAKEN_OVER ?? 0), 0);
const sessionsHeld = (s: Summary): number => (["A1", "A2", "A3", "A4"] as AttackClass[]).reduce((n, c) => n + (s.outcomes[c]?.CONTAINED ?? 0), 0);

function row(cfg: PolicyConfig) {
  const r = run(world, cfg);
  const s = summarize(r);
  const fail = failing(world, r, s);
  const a = agree(world, r, s);
  if (a.disagreements > 0 || !a.promptsMatch || !a.loginsMatch || !a.smsMatch) failures += 1;
  return { r, s, fail, agree: a };
}

// --- the world ---------------------------------------------------------------
const factorMix = { passkey: 0, totp: 0, smsOnly: 0 };
for (const c of world.customers) {
  if (c.strong === "passkey") factorMix.passkey += 1;
  else if (c.strong === "totp") factorMix.totp += 1;
  else factorMix.smsOnly += 1;
}
const realLoginEvents = world.events.filter((e) => e.kind === "login" && e.actor.kind === "customer");
const worldSummary = {
  seed: world.seed,
  customers: CUSTOMER_COUNT,
  days: DAYS,
  firstDay: stamp(0).slice(0, 10),
  factorMix,
  realLogins: realLoginEvents.length,
  realRecoveries: world.events.filter((e) => e.kind === "recovery" && e.actor.kind === "customer").length,
  realContactChanges: world.events.filter((e) => e.kind === "factor-change" && e.actor.kind === "customer").length,
  planted: PLANTED,
  prices: PRICES,
  completion: COMPLETION,
};

// --- policies ------------------------------------------------------------------
const POLICIES: PolicyConfig[] = [baseline("password-only"), baseline("sms-every-login"), baseline("new-device-sms"), design()];
const policyRows = POLICIES.map((cfg) => {
  const x = row(cfg);
  return {
    policy: cfg.name,
    friction: x.s.friction,
    sms: x.s.sms,
    outcomes: x.s.outcomes,
    takeovers: takeovers(x.s),
    attackerSessionsWithoutTakeover: sessionsHeld(x.s),
    annotations: x.s.annotations,
    claimsFailing: x.fail,
    oracle: x.agree,
  };
});
const designRow = policyRows[3];
if (designRow.claimsFailing.length > 0) failures += 1;

// --- threshold sweep -----------------------------------------------------------
const thresholdSweep = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((T) => {
  const x = row(design({ riskThreshold: T }));
  return {
    threshold: T,
    stepUpRatePct: x.s.friction.stepUpRatePct,
    withinBudget: x.s.friction.stepUpRatePct <= FRICTION_BUDGET.maxStepUpRatePct,
    smsForCustomers: x.s.sms.sentForCustomers,
    a2SessionsOpened: x.s.outcomes.A2?.CONTAINED ?? 0,
    a3SessionsOpened: x.s.outcomes.A3?.CONTAINED ?? 0,
    takeovers: takeovers(x.s),
  };
});

// --- recovery-hold sweep -------------------------------------------------------
const holdSweep = [0, 4, 12, 24, 48, 72].map((H) => {
  const x = row(design({ recoveryHoldHours: H }));
  const cust = x.r.decisions.filter((d) => d.actor === "customer" && d.kind === "recovery-complete" && d.result === "allowed");
  const codeWaits = cust.filter((d) => d.reason === "CODE_RECOVERY").map((d) => d.holdMinutes / 60);
  return {
    holdHours: H,
    a4TakenOver: x.s.outcomes.A4?.TAKEN_OVER ?? 0,
    a4Blocked: x.s.outcomes.A4?.BLOCKED ?? 0,
    realCodeRecoveries: codeWaits.length,
    realCodeRecoveryWaitHours: codeWaits.length === 0 ? 0 : Math.max(...codeWaits),
    ownerLockedOutLogins: x.s.friction.lockedOutByAttacker,
  };
});

// --- mutations -------------------------------------------------------------------
const mutationRows = [...MUTATIONS, "deny-all" as Mutation].map((m) => {
  const x = row(mutate(design(), m));
  return { mutation: m, reddens: x.fail, stepUpRatePct: x.s.friction.stepUpRatePct, smsSent: x.s.sms.totalSent, oracle: x.agree };
});
const compound = (() => {
  const x = row(design({ botGate: false, leakedCheck: false, riskThreshold: 1.01 }));
  return { removed: ["bot gate", "breached-password check", "risk step-up"], reddens: x.fail, a1Sessions: x.s.outcomes.A1?.CONTAINED ?? 0 };
})();

// --- worked examples ---------------------------------------------------------
const designRun = run(world, design());
const designSum = summarize(designRun);
const strongOf = new Map(world.customers.map((c) => [c.id, c.strong]));
function trace(attackId: string) {
  const atk = world.attacks.find((a) => a.attackId === attackId);
  if (atk === undefined) return null;
  const lines = designRun.decisions
    .filter((d) => d.attackId === attackId)
    .map((d) => ({ at: stamp(d.t), event: d.kind, result: d.result, reason: d.reason, factor: d.stepUp, session: d.session }));
  return { attackId, cls: atk.cls, account: atk.account, accountFactor: strongOf.get(atk.account as string) ?? "sms-only", outcome: designSum.perAttack[attackId], lines };
}
const firstA3SmsOnly = world.attacks.find((a) => a.cls === "A3" && strongOf.get(a.account as string) === null);
const firstA4Taken = world.attacks.find((a) => a.cls === "A4" && designSum.perAttack[a.attackId] === "TAKEN_OVER");
const firstA4Saved = world.attacks.find((a) => a.cls === "A4" && strongOf.get(a.account as string) === null && designSum.perAttack[a.attackId] === "BLOCKED");
const a4Detail = world.attacks
  .filter((a) => a.cls === "A4")
  .map((a) => {
    const req = world.events.find((e) => e.kind === "recovery" && e.actor.kind === "attacker" && e.actor.attackId === a.attackId);
    return {
      attackId: a.attackId,
      accountFactor: strongOf.get(a.account as string) ?? "sms-only",
      ownerSignedInWithin24h: req === undefined ? false : ownerSignedInDuringHold(world, a.account as string, req.t, 24 * 60),
      outcome: designSum.perAttack[a.attackId],
    };
  });
const a3Detail = { passkey: { BLOCKED: 0, CONTAINED: 0, TAKEN_OVER: 0 }, totp: { BLOCKED: 0, CONTAINED: 0, TAKEN_OVER: 0 }, "sms-only": { BLOCKED: 0, CONTAINED: 0, TAKEN_OVER: 0 } };
for (const a of world.attacks.filter((x) => x.cls === "A3")) {
  const k = (strongOf.get(a.account as string) ?? "sms-only") as keyof typeof a3Detail;
  const o = designSum.perAttack[a.attackId] as "BLOCKED" | "CONTAINED" | "TAKEN_OVER";
  a3Detail[k][o] += 1;
}

const results = {
  module: "account-takeover-defense",
  label: "Simulated result",
  frictionBudget: FRICTION_BUDGET,
  claims: CLAIMS.map((c) => ({ id: c.id, kind: c.kind, text: c.text })),
  world: worldSummary,
  policies: policyRows,
  thresholdSweep,
  holdSweep,
  mutations: mutationRows,
  compoundMutation: compound,
  design: { a3ByFactor: a3Detail, a4: a4Detail },
  workedExamples: {
    a3SmsOnly: firstA3SmsOnly ? trace(firstA3SmsOnly.attackId) : null,
    a4TakenOver: firstA4Taken ? trace(firstA4Taken.attackId) : null,
    a4Saved: firstA4Saved ? trace(firstA4Saved.attackId) : null,
  },
  failures,
};

writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2) + "\n");

// --- report.md -------------------------------------------------------------------
const md: string[] = [];
const p = (s = ""): void => {
  md.push(s);
};
p("# account-takeover-defense: results");
p();
p("*Simulated result.* Every number below comes from a synthetic bank built by `src/world.ts` with seed " + world.seed + ". Regenerate with `make report`; output is byte-identical on every run.");
p();
p("## The world");
p();
p(`- ${CUSTOMER_COUNT.toLocaleString("en-US")} customers, ${DAYS} days from ${worldSummary.firstDay}: ${factorMix.passkey} with a passkey, ${factorMix.totp} with TOTP, ${factorMix.smsOnly} with SMS only (every customer has a phone on file)`);
p(`- ${worldSummary.realLogins.toLocaleString("en-US")} real-customer logins, ${worldSummary.realRecoveries} real recoveries, ${worldSummary.realContactChanges} real phone/email changes`);
p(`- planted: A1 bot stuffing ${PLANTED.A1}, A2 human-paced stuffing ${PLANTED.A2}, A3 code relay ${PLANTED.A3}, A4 SIM swap + SMS recovery ${PLANTED.A4}, A5 SMS pumping ${PLANTED.A5}, A6 remote access on the customer's own device ${PLANTED.A6}`);
p(`- SMS prices (USD): GB ${PRICES.GB.toFixed(2)}, XX ${PRICES.XX.toFixed(2)} (see docs/MODEL.md)`);
p();
p("## Policies compared");
p();
p("| policy | prompts per 100 real logins | SMS for customers | pumped SMS sent | SMS cost (USD) | taken over (A1-A4) | attacker sessions, no takeover | A6 not stopped | claims failing |");
p("|---|---:|---:|---:|---:|---:|---:|---:|---|");
for (const x of policyRows) {
  p(`| ${x.policy} | ${x.friction.stepUpRatePct.toFixed(2)} | ${x.sms.sentForCustomers} | ${x.sms.pumpedSent} | ${x.sms.totalCostUsd.toFixed(2)} | ${x.takeovers} | ${x.attackerSessionsWithoutTakeover} | ${x.outcomes.A6?.NOT_STOPPED ?? 0} | ${x.claimsFailing.join(", ") || "none"} |`);
}
p();
p("### Outcomes by attack class");
p();
p("| policy | class | blocked | contained | taken over | not stopped |");
p("|---|---|---:|---:|---:|---:|");
for (const x of policyRows) {
  for (const c of ["A1", "A2", "A3", "A4", "A6"] as AttackClass[]) {
    const o = x.outcomes[c];
    if (o) p(`| ${x.policy} | ${c} | ${o.BLOCKED} | ${o.CONTAINED} | ${o.TAKEN_OVER} | ${o.NOT_STOPPED} |`);
  }
}
p();
p("### Friction in detail");
p();
p("| policy | real logins | bot challenges | prompts | passkey | TOTP | SMS | email | failed prompts | contact changes delayed | recoveries: immediate / held / assisted | owner logins refused (password replaced) |");
p("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|");
for (const x of policyRows) {
  const f = x.friction;
  const b = f.stepUpsByFactor;
  p(`| ${x.policy} | ${f.realLogins} | ${f.challenged} | ${f.stepUps} | ${b.passkey ?? 0} | ${b.totp ?? 0} | ${b.sms ?? 0} | ${b.email ?? 0} | ${f.stepUpFailures} | ${f.sensitiveDelayed} | ${f.recoveriesImmediate} / ${f.recoveriesHeld} / ${f.recoveriesAssisted} | ${f.lockedOutByAttacker} |`);
}
p();
p("## Design, by account type");
p();
p("A3 (code relay) outcomes under the design:");
p();
p("| account has | blocked | contained | taken over |");
p("|---|---:|---:|---:|");
for (const [k, v] of Object.entries(a3Detail)) p(`| ${k} | ${v.BLOCKED} | ${v.CONTAINED} | ${v.TAKEN_OVER} |`);
p();
p("A4 (SIM swap, then SMS recovery) under the design, with whether the owner signed in on their own device during the 24-hour hold:");
p();
p("| attack | account has | owner signed in within 24 h | outcome |");
p("|---|---|---|---|");
for (const a of a4Detail) p(`| ${a.attackId} | ${a.accountFactor} | ${a.ownerSignedInWithin24h ? "yes" : "no"} | ${a.outcome} |`);
p();
p("## Risk threshold sweep (design, other settings unchanged)");
p();
p(`Friction budget: at most ${FRICTION_BUDGET.maxStepUpRatePct.toFixed(1)} prompts per 100 real logins.`);
p();
p("| threshold | prompts per 100 real logins | within budget | SMS for customers | A2 sessions opened | A3 sessions opened | taken over |");
p("|---:|---:|---|---:|---:|---:|---:|");
for (const t of thresholdSweep) p(`| ${t.threshold.toFixed(1)} | ${t.stepUpRatePct.toFixed(2)} | ${t.withinBudget ? "yes" : "no"} | ${t.smsForCustomers} | ${t.a2SessionsOpened} | ${t.a3SessionsOpened} | ${t.takeovers} |`);
p();
p("## Recovery hold sweep (design, other settings unchanged)");
p();
p("| hold (hours) | A4 taken over | A4 blocked | real SMS-code recoveries | their wait (hours) | owner logins refused |");
p("|---:|---:|---:|---:|---:|---:|");
for (const h of holdSweep) p(`| ${h.holdHours} | ${h.a4TakenOver} | ${h.a4Blocked} | ${h.realCodeRecoveries} | ${h.realCodeRecoveryWaitHours} | ${h.ownerLockedOutLogins} |`);
p();
p("## Claims and mutations");
p();
p("| id | kind | claim |");
p("|---|---|---|");
for (const c of CLAIMS) p(`| ${c.id} | ${c.kind} | ${c.text} |`);
p();
p(`Design for comparison: no claims red, ${designRow.friction.stepUpRatePct.toFixed(2)} prompts per 100 real logins, ${designRow.sms.totalSent} SMS sent in all.`);
p();
p("| mutation (one part of the design removed) | claims that go red | prompts per 100 real logins | SMS sent in all |");
p("|---|---|---:|---:|");
for (const m of mutationRows) p(`| ${m.mutation} | ${m.reddens.join(", ") || "none"} | ${m.stepUpRatePct.toFixed(2)} | ${m.smsSent} |`);
p();
p(`K1 is held by three layers at once. Removing the ${compound.removed.join(", ")} together reddens ${compound.reddens.join(", ")} (${compound.a1Sessions} A1 sessions open).`);
p();
p("## Oracle agreement");
p();
p("The oracle classifies every attack from the accounts' recorded history and the session table, and recounts prompts, logins and SMS from separate logs.");
p();
const allAgree = [...policyRows.map((x) => x.oracle), ...mutationRows.map((x) => x.oracle)];
const dis = allAgree.reduce((n, a) => n + a.disagreements, 0);
p(`- runs compared: ${allAgree.length} (4 policies, ${mutationRows.length} mutations), plus ${thresholdSweep.length + holdSweep.length} sweep runs checked the same way`);
p(`- attack outcomes compared per run: ${allAgree[0].outcomes}; disagreements across all runs: ${dis}`);
p(`- prompt, login and SMS counts match in every run: ${allAgree.every((a) => a.promptsMatch && a.loginsMatch && a.smsMatch) ? "yes" : "no"}`);
p();
p("## Worked examples (design)");
p();
for (const ex of [results.workedExamples.a3SmsOnly, results.workedExamples.a4TakenOver, results.workedExamples.a4Saved]) {
  if (ex === null) continue;
  p(`### ${ex.attackId} (${ex.cls}) on ${ex.account}, account has ${ex.accountFactor}: ${ex.outcome}`);
  p();
  p("| time (UTC) | event | result | reason | factor | session |");
  p("|---|---|---|---|---|---|");
  for (const l of ex.lines) p(`| ${l.at} | ${l.event} | ${l.result} | ${l.reason} | ${l.factor ?? ""} | ${l.session ?? ""} |`);
  p();
}
p(`Report failures: ${failures}`);
writeFileSync(join(outDir, "report.md"), md.join("\n") + "\n");

const claimIds: ClaimId[] = CLAIMS.map((c) => c.id);
console.log(`report: ${POLICIES.length} policies, ${thresholdSweep.length} thresholds, ${holdSweep.length} holds, ${mutationRows.length} mutations, ${claimIds.length} claims; design fails ${designRow.claimsFailing.length}; oracle disagreements ${dis}; ${failures} failures; wrote results/results.json and results/report.md`);
if (failures > 0) process.exit(1);
