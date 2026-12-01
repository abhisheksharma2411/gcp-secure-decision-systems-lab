// Scoring the detectors against the planted truth. This is the only module in
// src/ besides world.ts that reads labels, and it shares no code with the
// detectors: it counts set membership and sums payments, nothing more.

import type { Observed, RingPattern, Truth, BenignRole } from "./types.ts";

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
}

const ratio = (a: number, b: number): number => (b === 0 ? 0 : Math.round((10000 * a) / b) / 10000);

/** Account-level confusion over the receiving firm's own accounts. */
export function confusion(obs: Observed, truth: Truth, flagged: Set<string>): Confusion {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const a of obs.accounts) {
    if (a.firm !== "R") continue;
    const isMule = truth.muleOf.has(a.id);
    const hit = flagged.has(a.id);
    if (isMule && hit) tp++;
    else if (isMule) fn++;
    else if (hit) fp++;
    else tn++;
  }
  return { tp, fp, fn, tn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
}

export interface RingOutcome {
  ring: string;
  pattern: RingPattern;
  membersAtFirm: number;
  flaggedAtFirm: number;
  found: boolean;
}

/** A ring is found when at least one of its accounts at the firm is flagged: the firm can act there. */
export function ringOutcomes(obs: Observed, truth: Truth, flagged: Set<string>): RingOutcome[] {
  const firm = new Set(obs.accounts.filter((a) => a.firm === "R").map((a) => a.id));
  return truth.rings.map((r) => {
    const atFirm = r.members.filter((m) => firm.has(m));
    const hit = atFirm.filter((m) => flagged.has(m)).length;
    return { ring: r.id, pattern: r.pattern, membersAtFirm: atFirm.length, flaggedAtFirm: hit, found: hit > 0 };
  });
}

/** False positives by the planted legitimate role. */
export function falsePositivesByRole(truth: Truth, flagged: Set<string>): Record<BenignRole, number> {
  const out: Record<BenignRole, number> = {
    ordinary: 0, family: 0, landlord: 0, "letting-agent": 0, merchant: 0, shuffler: 0, organiser: 0, payroll: 0,
  };
  for (const id of flagged) {
    const role = truth.roleOf.get(id);
    if (role) out[role]++;
  }
  return out;
}

export function roleSizes(truth: Truth): Record<BenignRole, number> {
  const out: Record<BenignRole, number> = {
    ordinary: 0, family: 0, landlord: 0, "letting-agent": 0, merchant: 0, shuffler: 0, organiser: 0, payroll: 0,
  };
  for (const role of truth.roleOf.values()) out[role]++;
  return out;
}
