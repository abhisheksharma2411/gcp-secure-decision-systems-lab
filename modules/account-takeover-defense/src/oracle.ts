// An independent check of the numbers in metrics.ts.
//
// metrics.ts classifies each attack from the attack ledger the simulator updates
// as decisions are applied, and counts friction from the decision log. This file
// shares none of that. It classifies each attack from the accounts' FINAL state
// (who knows the password, whose phone and email are on file, whose payees were
// added) and the session table; it counts real-customer prompts from the prompt
// log written at the moment a prompt is shown; it counts real logins from the
// world's own event list; and it counts SMS from the carrier's log.
//
// If the ledger bookkeeping, the decision log, or the outcome rule were wrong,
// the two would disagree. They share the price table (data, not arithmetic).

import type { RunOutput } from "./simulate.ts";
import { PRICES } from "./simulate.ts";
import type { World } from "./types.ts";

export type OracleOutcome = "BLOCKED" | "CONTAINED" | "TAKEN_OVER" | "NOT_STOPPED";

export interface OracleView {
  perAttack: Record<string, OracleOutcome | null>;
  realLogins: number;
  loginPrompts: number;
  carrierSms: number;
  carrierCostCents: number;
}

export function oracle(world: World, r: RunOutput): OracleView {
  const finals = new Map(r.finals.map((f) => [f.id, f]));
  const heldBy = new Set(r.sessions.map((s) => s.holder));
  const perAttack: Record<string, OracleOutcome | null> = {};
  for (const a of world.attacks) {
    if (a.cls === "A5") {
      perAttack[a.attackId] = null;
      continue;
    }
    const f = finals.get(a.account as string);
    if (f === undefined) throw new Error(`no final state for ${a.account}`);
    if (a.cls === "A6") {
      perAttack[a.attackId] = f.payees.includes(a.attackId) ? "NOT_STOPPED" : "BLOCKED";
      continue;
    }
    // Control was lost if, at any point, the attacker set the password or put their
    // own phone or email on the account. The account's history is read, not just its
    // end state: a takeover the customer later reversed is still a takeover (the
    // first version of this oracle read only the end state and missed one; see
    // the module's research notes).
    const lost = f.pwSetBy.includes(a.attackId) || f.contactSetBy.includes(a.attackId);
    if (lost) perAttack[a.attackId] = "TAKEN_OVER";
    else if (heldBy.has(a.attackId)) perAttack[a.attackId] = "CONTAINED";
    else perAttack[a.attackId] = "BLOCKED";
  }
  let realLogins = 0;
  for (const e of world.events) if (e.kind === "login" && e.actor.kind === "customer") realLogins += 1;
  let loginPrompts = 0;
  for (const p of r.prompts) if (p.purpose === "login") loginPrompts += 1;
  let carrierCostCents = 0;
  for (const c of r.carrier) carrierCostCents += Math.round((PRICES[c.region] ?? 0) * 100);
  return { perAttack, realLogins, loginPrompts, carrierSms: r.carrier.length, carrierCostCents };
}
