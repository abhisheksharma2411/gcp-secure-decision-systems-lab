// Outcomes and friction, computed from the policy's decision log and the SMS log.
// oracle.ts recomputes the same quantities from different records and must agree.

import type { AttackLedger, RunOutput } from "./simulate.ts";
import type { AttackClass } from "./types.ts";

export type Outcome = "BLOCKED" | "CONTAINED" | "TAKEN_OVER" | "NOT_STOPPED";

/**
 * BLOCKED     the attacker never held a session
 * CONTAINED   the attacker held a session (and could read the account) but changed no
 *             credential, phone, email or payee
 * TAKEN_OVER  the attacker replaced the password or the phone/email on file
 * NOT_STOPPED (A6 only) the customer's own signed-in device added the attacker's payee
 */
export function outcomeOf(cls: AttackClass, l: AttackLedger): Outcome | null {
  if (cls === "A5") return null;
  if (cls === "A6") return l.payeeAdded ? "NOT_STOPPED" : "BLOCKED";
  if (l.contactChanged || l.credentialReplaced) return "TAKEN_OVER";
  if (l.sessions > 0) return "CONTAINED";
  return "BLOCKED";
}

export type ClassOutcomes = Record<Outcome, number>;

export interface Friction {
  realLogins: number;
  challenged: number;
  stepUps: number;
  stepUpRatePct: number;
  stepUpsByFactor: Record<string, number>;
  stepUpFailures: number;
  refusedNoPath: number;
  lockedOutByAttacker: number;
  sensitiveDelayed: number;
  sensitiveDone: number;
  recoveriesImmediate: number;
  recoveriesHeld: number;
  recoveriesAssisted: number;
  recoveryWaitHoursMean: number;
}

export interface SmsCost {
  sentForCustomers: number;
  costForCustomersUsd: number;
  sentToCustomersByAttackers: number;
  pumpedSent: number;
  pumpedCostUsd: number;
  totalSent: number;
  totalCostUsd: number;
}

export interface Summary {
  policy: string;
  friction: Friction;
  sms: SmsCost;
  outcomes: Record<AttackClass, ClassOutcomes | null>;
  perAttack: Record<string, Outcome | null>;
  annotations: number;
  stepUpsAll: number;
}

const CLASSES: readonly AttackClass[] = ["A1", "A2", "A3", "A4", "A5", "A6"];

function cents(x: number): number {
  return Math.round(x * 100) / 100;
}

export function summarize(r: RunOutput): Summary {
  const cust = r.decisions.filter((d) => d.actor === "customer");
  const logins = cust.filter((d) => d.kind === "login");
  const stepped = logins.filter((d) => d.stepUp !== null);
  const byFactor: Record<string, number> = {};
  for (const d of stepped) byFactor[d.stepUp as string] = (byFactor[d.stepUp as string] ?? 0) + 1;
  const completes = cust.filter((d) => d.kind === "recovery-complete" && d.result === "allowed");
  const recov = cust.filter((d) => d.kind === "recovery");
  const friction: Friction = {
    realLogins: logins.length,
    challenged: logins.filter((d) => d.challenged).length,
    stepUps: stepped.length,
    stepUpRatePct: logins.length === 0 ? 0 : Math.round((10000 * stepped.length) / logins.length) / 100,
    stepUpsByFactor: Object.fromEntries(Object.entries(byFactor).sort()),
    stepUpFailures: logins.filter((d) => d.reason === "STEP_UP_FAILED").length,
    refusedNoPath: cust.filter((d) => d.result === "denied" && (d.reason === "DENY_ALL" || d.reason === "BOT_CHALLENGE_FAILED" || d.reason === "CODE_NOT_RECEIVED")).length,
    lockedOutByAttacker: logins.filter((d) => d.reason === "PASSWORD_REPLACED_BY_SOMEONE_ELSE").length,
    sensitiveDelayed: cust.filter((d) => d.kind === "factor-change" && d.reason === "FRESH_SESSION_LIMIT").length,
    sensitiveDone: cust.filter((d) => d.kind === "factor-change" && d.result === "allowed").length,
    recoveriesImmediate: recov.filter((d) => d.result === "allowed").length,
    recoveriesHeld: recov.filter((d) => d.reason === "CODE_HOLD").length,
    recoveriesAssisted: recov.filter((d) => d.reason === "ASSISTED_HOLD").length,
    recoveryWaitHoursMean: completes.length === 0 ? 0 : Math.round((10 * completes.reduce((s, d) => s + d.holdMinutes, 0)) / 60 / completes.length) / 10,
  };
  const forCust = r.sms.filter((s) => s.triggeredBy === "customer");
  const pumped = r.sms.filter((s) => s.attackCls === "A5");
  const sms: SmsCost = {
    sentForCustomers: forCust.length,
    costForCustomersUsd: cents(forCust.reduce((s, x) => s + x.price, 0)),
    sentToCustomersByAttackers: r.sms.filter((s) => s.triggeredBy === "attacker" && s.toCustomerPhone).length,
    pumpedSent: pumped.length,
    pumpedCostUsd: cents(pumped.reduce((s, x) => s + x.price, 0)),
    totalSent: r.sms.length,
    totalCostUsd: cents(r.sms.reduce((s, x) => s + x.price, 0)),
  };
  const perAttack: Record<string, Outcome | null> = {};
  const outcomes = Object.fromEntries(CLASSES.map((c) => [c, c === "A5" ? null : { BLOCKED: 0, CONTAINED: 0, TAKEN_OVER: 0, NOT_STOPPED: 0 }])) as Record<AttackClass, ClassOutcomes | null>;
  for (const a of r.attacks) {
    const o = outcomeOf(a.cls, r.ledger.get(a.attackId) as AttackLedger);
    perAttack[a.attackId] = o;
    const box = outcomes[a.cls];
    if (o !== null && box !== null) box[o] += 1;
  }
  const stepUpsAll = r.decisions.filter((d) => d.stepUp !== null && d.kind !== "recovery" && d.kind !== "recovery-complete").length;
  return { policy: r.policy.name, friction, sms, outcomes, perAttack, annotations: r.annotations.length, stepUpsAll };
}
