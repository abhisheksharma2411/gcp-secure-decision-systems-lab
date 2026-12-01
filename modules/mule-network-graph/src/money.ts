// What a ring's first flag is worth, measured in victim money the receiving firm
// can still act on. Reads labels; shares no code with the detectors.
//
// At the moment D a ring is first flagged (any of its accounts at the firm):
//   stillHeld  - money sitting in the ring's accounts at the firm at D, which
//                the firm could freeze (balance = opening + in - out, floored at 0)
//   stillToCome - victim money that arrives into the ring's firm accounts after D,
//                which the firm could hold on arrival
// actionable = stillHeld + stillToCome, as a share of all victim money paid into
// the ring's firm accounts during the window.

import type { AccountResult } from "./detect.ts";
import type { Observed, Ring, Truth } from "./types.ts";

export interface RingMoney {
  ring: string;
  pattern: Ring["pattern"];
  firstVictimAt: number;
  flaggedAt: number | null;
  /** Minutes from the first victim payment to the first flag. */
  delay: number | null;
  victimIntoFirm: number;
  stillHeld: number;
  stillToCome: number;
  actionable: number;
}

export function ringMoney(obs: Observed, truth: Truth, results: Map<string, AccountResult>): RingMoney[] {
  const firm = new Set(obs.accounts.filter((a) => a.firm === "R").map((a) => a.id));
  const opening = new Map(obs.accounts.map((a) => [a.id, a.openingBalance]));
  const victimIds = new Set(truth.rings.flatMap((r) => r.victimPayments));
  return truth.rings.map((r) => {
    const atFirm = r.members.filter((m) => firm.has(m));
    const memberSet = new Set(atFirm);
    const flags = atFirm.map((m) => results.get(m)?.flaggedAt).filter((t): t is number => t !== null && t !== undefined);
    const flaggedAt = flags.length ? Math.min(...flags) : null;

    const victimIn = obs.payments.filter((p) => victimIds.has(p.id) && memberSet.has(p.to));
    const victimIntoFirm = victimIn.reduce((s, p) => s + p.amount, 0);
    const firstVictimAt = Math.min(...obs.payments.filter((p) => r.victimPayments.includes(p.id)).map((p) => p.at));

    let stillHeld = 0;
    let stillToCome = 0;
    if (flaggedAt !== null) {
      for (const m of atFirm) {
        let bal = opening.get(m) ?? 0;
        for (const p of obs.payments) {
          if (p.at > flaggedAt) continue;
          if (p.to === m) bal += p.amount;
          if (p.from === m) bal -= p.amount;
        }
        stillHeld += Math.max(0, bal);
      }
      stillToCome = victimIn.filter((p) => p.at > flaggedAt).reduce((s, p) => s + p.amount, 0);
    }
    const actionable = Math.min(victimIntoFirm, stillHeld + stillToCome);
    return {
      ring: r.id,
      pattern: r.pattern,
      firstVictimAt,
      flaggedAt,
      delay: flaggedAt === null ? null : flaggedAt - firstVictimAt,
      victimIntoFirm,
      stillHeld,
      stillToCome,
      actionable,
    };
  });
}
