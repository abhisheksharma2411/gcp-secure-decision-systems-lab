// Runs the world's events through one policy. The simulator owns the ground
// truth the policy never sees: who is acting, who holds the phone, who knows the
// password, and whether a real customer completes a prompt.
//
// It writes three independent records, at three different points:
//   decisions  - one row per policy decision, written where the decision is applied
//   prompts    - one row per second-factor prompt actually shown to a real customer
//   carrier    - one row per SMS handed to the (simulated) phone network
// metrics.ts reads only `decisions` and `sms`; oracle.ts reads only `prompts`,
// `carrier`, `sessions` and the final account states.

import {
  SESSION_MINUTES,
  challengeFirst,
  chooseFactor,
  recoveryRoute,
  sensitiveFactor,
  sessionClass,
  smsVerdict,
  stepUpNeed,
  type AccountView,
  type PolicyConfig,
  type SessionClass,
} from "./policy.ts";
import type { Actor, AttackClass, Customer, Phone, PlantedAttack, PriceTable, StepUpFactor, World, WorldEvent } from "./types.ts";
import { MIN_PER_DAY } from "./world.ts";

/**
 * Price per SMS sent, US dollars. GB is the rate on the Identity Platform pricing
 * page (checked 2026-12-01). XX is a synthetic destination priced at that page's
 * "All other regions" rate. See docs/MODEL.md.
 */
export const PRICES: PriceTable = { GB: 0.04, XX: 0.44 };

/** Assumed chance that a real customer completes each kind of prompt. Invented; see docs/MODEL.md. */
export const COMPLETION: Record<StepUpFactor, number> = { passkey: 0.99, totp: 0.97, sms: 0.95, email: 0.93 };

type Holder = "customer" | string; // or an attackId

interface Session {
  device: string;
  start: number;
  cls: SessionClass;
  limitedUntil: number;
  holder: Holder;
}

interface PendingRecovery {
  by: Actor;
  requestedAt: number;
  completesAt: number;
  route: "code" | "assisted";
  cancelled: boolean;
  done: boolean;
}

interface AccountState {
  c: Customer;
  pwVersion: number;
  customerKnowsPw: boolean;
  pwKnownBy: Set<string>;
  leaked: boolean;
  phoneHolder: Holder;
  contactOwner: Holder;
  devices: Map<string, number>;
  sessions: Map<string, Session>;
  pending: PendingRecovery[];
  payees: Holder[];
  pwSetBy: Holder[];
  contactSetBy: Holder[];
}

export interface DecisionRecord {
  t: number;
  kind: WorldEvent["kind"] | "recovery-complete";
  account: string | null;
  actor: "customer" | "attacker";
  attackId: string | null;
  cls: AttackClass | null;
  result: "allowed" | "denied" | "held" | "cancelled";
  reason: string;
  challenged: boolean;
  stepUp: StepUpFactor | null;
  stepUpPassed: boolean | null;
  session: SessionClass | null;
  holdMinutes: number;
}

export interface SmsRecord {
  t: number;
  region: string;
  price: number;
  purpose: "step-up" | "recovery" | "verification";
  triggeredBy: "customer" | "attacker";
  attackCls: AttackClass | null;
  toCustomerPhone: boolean;
}

export interface PromptRecord {
  t: number;
  account: string;
  factor: StepUpFactor;
  completed: boolean;
  purpose: "login" | "sensitive";
}

export interface CarrierRecord {
  t: number;
  number: string;
  region: string;
}

export interface SessionRecord {
  t: number;
  account: string;
  device: string;
  holder: Holder;
  cls: SessionClass;
}

export interface Annotation {
  t: number;
  account: string;
  reason: "PASSED_TWO_FACTOR" | "FAILED_TWO_FACTOR";
}

export interface AttackLedger {
  sessions: number;
  fullSessions: number;
  contactChanged: boolean;
  credentialReplaced: boolean;
  payeeAdded: boolean;
  smsSent: number;
}

export interface FinalAccount {
  id: string;
  strong: Customer["strong"];
  customerKnowsPw: boolean;
  /** Attackers who know the current password. */
  pwHolders: string[];
  /** Everyone who ever set this account's password, in order. */
  pwSetBy: Holder[];
  /** Everyone who ever put a phone number or email on this account, in order. */
  contactSetBy: Holder[];
  contactOwner: Holder;
  payees: Holder[];
}

export interface RunOutput {
  policy: PolicyConfig;
  decisions: DecisionRecord[];
  sms: SmsRecord[];
  prompts: PromptRecord[];
  carrier: CarrierRecord[];
  sessions: SessionRecord[];
  annotations: Annotation[];
  ledger: Map<string, AttackLedger>;
  finals: FinalAccount[];
  attacks: PlantedAttack[];
}

type Queued = WorldEvent | { kind: "recovery-complete"; t: number; seq: number; account: string; idx: number };

/** A small binary heap so follow-up events can be scheduled mid-run. */
class Queue {
  private _a: Queued[] = [];
  push(e: Queued): void {
    const a = this._a;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (Queue.less(a[i], a[p])) {
        [a[i], a[p]] = [a[p], a[i]];
        i = p;
      } else break;
    }
  }
  pop(): Queued | undefined {
    const a = this._a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop() as Queued;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && Queue.less(a[l], a[m])) m = l;
        if (r < a.length && Queue.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  private static less(x: Queued, y: Queued): boolean {
    return x.t < y.t || (x.t === y.t && x.seq < y.seq);
  }
}

export function run(world: World, cfg: PolicyConfig): RunOutput {
  const accounts = new Map<string, AccountState>();
  for (const c of world.customers) {
    accounts.set(c.id, {
      c,
      pwVersion: 0,
      customerKnowsPw: true,
      pwKnownBy: new Set(),
      leaked: c.leakedAtStart,
      phoneHolder: "customer",
      contactOwner: "customer",
      devices: new Map([[c.homeDevice, -1e9]]),
      sessions: new Map(),
      pending: [],
      payees: [],
      pwSetBy: [],
      contactSetBy: [],
    });
  }
  const attackById = new Map(world.attacks.map((a) => [a.attackId, a]));
  const out: RunOutput = {
    policy: cfg,
    decisions: [],
    sms: [],
    prompts: [],
    carrier: [],
    sessions: [],
    annotations: [],
    ledger: new Map(world.attacks.map((a) => [a.attackId, { sessions: 0, fullSessions: 0, contactChanged: false, credentialReplaced: false, payeeAdded: false, smsSent: 0 }])),
    finals: [],
    attacks: world.attacks,
  };
  const perNumberDay = new Map<string, number>();
  let seq = 1e9;

  const q = new Queue();
  for (const e of world.events) q.push(e);

  const ledgerOf = (a: Actor): AttackLedger | null => (a.kind === "attacker" ? (out.ledger.get(a.attackId) ?? null) : null);

  const record = (r: Omit<DecisionRecord, "actor" | "attackId" | "cls">, a: Actor): void => {
    out.decisions.push({
      ...r,
      actor: a.kind,
      attackId: a.kind === "attacker" ? a.attackId : null,
      cls: a.kind === "attacker" ? a.cls : null,
    });
  };

  const view = (acct: AccountState, device: string, t: number): AccountView => {
    const first = acct.devices.get(device);
    return { strong: acct.c.strong, deviceTrusted: first !== undefined && t - first >= cfg.deviceTrustHours * 60 };
  };

  /** Try to send one SMS through the gate. Returns whether it left. */
  const sendSms = (t: number, phone: Phone, toll: number, botScore: number, purpose: SmsRecord["purpose"], by: Actor, toCustomer: boolean): boolean => {
    const key = `${phone.number}|${Math.floor(t / MIN_PER_DAY)}`;
    const sent = perNumberDay.get(key) ?? 0;
    const v = smsVerdict(cfg, phone, { botScore, smsTollRisk: toll }, sent);
    if (!v.send) return false;
    perNumberDay.set(key, sent + 1);
    const price = PRICES[phone.region] ?? 0;
    out.sms.push({ t, region: phone.region, price, purpose, triggeredBy: by.kind, attackCls: by.kind === "attacker" ? by.cls : null, toCustomerPhone: toCustomer });
    out.carrier.push({ t, number: phone.number, region: phone.region });
    const l = ledgerOf(by);
    if (l) l.smsSent += 1;
    return true;
  };

  /** Can this actor complete a prompt for this factor right now? Ground truth only. */
  const canComplete = (actor: Actor, factor: StepUpFactor, acct: AccountState, t: number, draw: number): boolean => {
    if (actor.kind === "customer") {
      if (factor === "sms" && acct.phoneHolder !== "customer") return false; // SIM swapped away
      return draw < COMPLETION[factor];
    }
    const atk = attackById.get(actor.attackId) as PlantedAttack;
    if (actor.cls === "A6") return true; // the customer is present and approves, coached by the caller
    const relaying = atk.relayUntil !== undefined && t <= atk.relayUntil;
    if (factor === "passkey") return false; // bound to the real origin; a phishing page cannot use it
    if (factor === "totp" || factor === "email") return relaying;
    return relaying || acct.phoneHolder === actor.attackId;
  };

  /** Ask for a second factor. SMS goes through the gate; if refused, fall back to an email code. */
  const stepUp = (actor: Actor, acct: AccountState, wanted: StepUpFactor, t: number, draw: number, purpose: PromptRecord["purpose"]): { factor: StepUpFactor; passed: boolean } => {
    let factor = wanted;
    if (factor === "sms") {
      const left = sendSms(t, acct.c.phone, acct.c.phoneTollRisk, 0.9, "step-up", actor, true);
      if (!left) factor = "email";
    }
    const passed = canComplete(actor, factor, acct, t, draw);
    if (actor.kind === "customer") out.prompts.push({ t, account: acct.c.id, factor, completed: passed, purpose });
    if (cfg.annotate) out.annotations.push({ t, account: acct.c.id, reason: passed ? "PASSED_TWO_FACTOR" : "FAILED_TWO_FACTOR" });
    return { factor, passed };
  };

  const passwordValid = (e: Extract<WorldEvent, { kind: "login" }>, acct: AccountState): boolean => {
    const a = e.actor;
    if (e.cred === "own") return acct.customerKnowsPw;
    if (e.cred === "stuffed-correct") return acct.pwVersion === 0;
    if (e.cred === "stuffed-wrong") return false;
    return a.kind === "attacker" && acct.pwKnownBy.has(a.attackId);
  };

  const replacePassword = (acct: AccountState, by: Actor): void => {
    acct.pwVersion += 1;
    acct.pwKnownBy = new Set();
    acct.pwSetBy.push(by.kind === "attacker" ? by.attackId : "customer");
    acct.leaked = false;
    if (by.kind === "customer") {
      acct.customerKnowsPw = true;
    } else {
      acct.customerKnowsPw = false;
      acct.pwKnownBy.add(by.attackId);
    }
  };

  const openSession = (acct: AccountState, actor: Actor, device: string, t: number, cls: SessionClass): void => {
    const holder = actor.kind === "attacker" ? actor.attackId : "customer";
    acct.sessions.set(device, { device, start: t, cls, limitedUntil: t + cfg.freshSessionLimitHours * 60, holder });
    if (!acct.devices.has(device)) acct.devices.set(device, t);
    out.sessions.push({ t, account: acct.c.id, device, holder, cls });
    const l = ledgerOf(actor);
    if (l) {
      l.sessions += 1;
      if (cls === "full") l.fullSessions += 1;
    }
  };

  const scheduleA4FollowUps = (atk: PlantedAttack, at: number): void => {
    const actor: Actor = { kind: "attacker", attackId: atk.attackId, cls: "A4" };
    const [r1, r2] = atk.followUpRisk as [number, number];
    const device = atk.device as string;
    const acc = atk.account as string;
    const login = (t: number, risk: number): WorldEvent => ({ kind: "login", t, seq: seq++, account: acc, actor, device, cred: "recovered", signals: { botScore: 0.9, atoRisk: risk, leaked: false }, draw: 0.5 });
    q.push(login(at + 10, r1));
    q.push({ kind: "factor-change", t: at + 13, seq: seq++, account: acc, actor, device, draw: 0.5 });
    q.push(login(at + 25 * 60, r2));
    q.push({ kind: "factor-change", t: at + 25 * 60 + 3, seq: seq++, account: acc, actor, device, draw: 0.5 });
  };

  const completeRecovery = (acct: AccountState, p: PendingRecovery, t: number): void => {
    p.done = true;
    if (p.by.kind === "attacker") {
      if (p.route === "assisted") {
        // The identity check is something the attacker cannot pass in this model.
        record({ t, kind: "recovery-complete", account: acct.c.id, result: "denied", reason: "IDENTITY_CHECK_FAILED", challenged: false, stepUp: null, stepUpPassed: null, session: null, holdMinutes: 0 }, p.by);
        return;
      }
      replacePassword(acct, p.by);
      const l = ledgerOf(p.by);
      if (l) l.credentialReplaced = true;
      record({ t, kind: "recovery-complete", account: acct.c.id, result: "allowed", reason: "CODE_RECOVERY", challenged: false, stepUp: null, stepUpPassed: null, session: null, holdMinutes: t - p.requestedAt }, p.by);
      scheduleA4FollowUps(attackById.get(p.by.attackId) as PlantedAttack, t);
      return;
    }
    replacePassword(acct, p.by);
    record({ t, kind: "recovery-complete", account: acct.c.id, result: "allowed", reason: p.route === "assisted" ? "ASSISTED_RECOVERY" : "CODE_RECOVERY", challenged: false, stepUp: null, stepUpPassed: null, session: null, holdMinutes: t - p.requestedAt }, p.by);
  };

  const onLogin = (e: Extract<WorldEvent, { kind: "login" }>): void => {
    const acct = accounts.get(e.account) as AccountState;
    const a = e.actor;
    const base = { t: e.t, kind: "login" as const, account: e.account, holdMinutes: 0 };
    if (cfg.denyAll) {
      record({ ...base, result: "denied", reason: "DENY_ALL", challenged: false, stepUp: null, stepUpPassed: null, session: null }, a);
      return;
    }
    if (a.kind === "attacker" && e.cred === "phished") {
      const atk = attackById.get(a.attackId) as PlantedAttack;
      if (atk.relayUntil !== undefined && e.t <= atk.relayUntil) acct.pwKnownBy.add(a.attackId); // the page captured the current password
    }
    const signals = a.kind === "customer" ? { ...e.signals, leaked: acct.leaked } : e.signals;
    const challenged = challengeFirst(cfg, signals.botScore);
    if (challenged && a.kind === "attacker" && (a.cls === "A1" || a.cls === "A5")) {
      record({ ...base, result: "denied", reason: "BOT_CHALLENGE_FAILED", challenged, stepUp: null, stepUpPassed: null, session: null }, a);
      return;
    }
    if (!passwordValid(e, acct)) {
      record({ ...base, result: "denied", reason: a.kind === "customer" && !acct.customerKnowsPw ? "PASSWORD_REPLACED_BY_SOMEONE_ELSE" : "WRONG_PASSWORD", challenged, stepUp: null, stepUpPassed: null, session: null }, a);
      return;
    }
    const v = view(acct, e.device, e.t);
    const need = stepUpNeed(cfg, v, signals);
    let used: StepUpFactor | null = null;
    let passed: boolean | null = null;
    if (need.required) {
      const r = stepUp(a, acct, chooseFactor(cfg, v.strong), e.t, e.draw, "login");
      used = r.factor;
      passed = r.passed;
      if (!passed) {
        record({ ...base, result: "denied", reason: "STEP_UP_FAILED", challenged, stepUp: used, stepUpPassed: false, session: null }, a);
        return;
      }
      if (need.forceReset) {
        replacePassword(acct, a);
        const l = ledgerOf(a);
        if (l) l.credentialReplaced = true;
      }
    }
    const cls = sessionClass(cfg, v.deviceTrusted, used);
    openSession(acct, a, e.device, e.t, cls);
    for (const p of acct.pending) {
      if (a.kind !== "customer" || !v.deviceTrusted || p.done || p.cancelled || p.by.kind !== "attacker") continue;
      // The owner signs in during the hold, sees that someone asked to reset the password, and cancels it.
      p.cancelled = true;
      record({ t: e.t, kind: "recovery", account: e.account, result: "cancelled", reason: "OWNER_CANCELLED", challenged: false, stepUp: null, stepUpPassed: null, session: null, holdMinutes: 0 }, p.by);
    }
    record({ ...base, result: "allowed", reason: need.reasons.join("+") || "LOW_RISK", challenged, stepUp: used, stepUpPassed: passed, session: cls }, a);
  };

  const onSensitive = (e: Extract<WorldEvent, { kind: "factor-change" | "payee-add" }>): void => {
    const acct = accounts.get(e.account) as AccountState;
    const a = e.actor;
    const holder = a.kind === "attacker" ? a.attackId : "customer";
    const base = { t: e.t, kind: e.kind, account: e.account, challenged: false, holdMinutes: 0 };
    const s = acct.sessions.get(e.device);
    if (cfg.denyAll || !s || s.holder !== holder || e.t > s.start + SESSION_MINUTES) {
      record({ ...base, result: "denied", reason: "NO_SESSION", stepUp: null, stepUpPassed: null, session: null }, a);
      return;
    }
    if (s.cls === "limited" && e.t < s.limitedUntil) {
      record({ ...base, result: "denied", reason: "FRESH_SESSION_LIMIT", stepUp: null, stepUpPassed: null, session: s.cls }, a);
      return;
    }
    const f = sensitiveFactor(cfg, acct.c.strong);
    let used: StepUpFactor | null = null;
    if (f !== null) {
      const draw = e.kind === "factor-change" ? e.draw : 0.5;
      const r = stepUp(a, acct, f, e.t, draw, "sensitive");
      used = r.factor;
      if (!r.passed) {
        record({ ...base, result: "denied", reason: "STEP_UP_FAILED", stepUp: used, stepUpPassed: false, session: s.cls }, a);
        return;
      }
    }
    const l = ledgerOf(a);
    if (e.kind === "factor-change" && a.kind === "attacker") {
      acct.contactOwner = a.attackId;
      acct.phoneHolder = a.attackId;
      acct.contactSetBy.push(a.attackId);
      if (l) l.contactChanged = true;
    }
    if (e.kind === "payee-add") {
      acct.payees.push(holder);
      if (l) l.payeeAdded = true;
    }
    record({ ...base, result: "allowed", reason: "OK", stepUp: used, stepUpPassed: used === null ? null : true, session: s.cls }, a);
  };

  const onRecovery = (e: Extract<WorldEvent, { kind: "recovery" }>): void => {
    const acct = accounts.get(e.account) as AccountState;
    const a = e.actor;
    const base = { t: e.t, kind: "recovery" as const, account: e.account, challenged: false, session: null };
    if (cfg.denyAll) {
      record({ ...base, result: "denied", reason: "DENY_ALL", stepUp: null, stepUpPassed: null, holdMinutes: 0 }, a);
      return;
    }
    const v = view(acct, e.device, e.t);
    let r = recoveryRoute(cfg, v, e.strongFactorAtHand);
    if (r.route === "strong-factor") {
      replacePassword(acct, a);
      record({ ...base, result: "allowed", reason: "STRONG_FACTOR_REBIND", stepUp: v.strong, stepUpPassed: true, holdMinutes: 0 }, a);
      return;
    }
    if (r.route === "code") {
      // A code goes to the phone on file; whoever holds that phone receives it.
      const left = sendSms(e.t, acct.c.phone, acct.c.phoneTollRisk, 0.9, "recovery", a, true);
      const holder = a.kind === "attacker" ? a.attackId : "customer";
      const gotCode = left ? acct.phoneHolder === holder : holder === "customer"; // email fallback reaches the owner only
      if (!gotCode && (a.kind === "attacker" || !cfg.assistedFallback)) {
        record({ ...base, result: "denied", reason: "CODE_NOT_RECEIVED", stepUp: left ? "sms" : "email", stepUpPassed: false, holdMinutes: 0 }, a);
        return;
      }
      // A customer whose code never arrives (their number was ported away) asks for help instead.
      if (!gotCode) r = { route: "assisted", holdMinutes: cfg.assistedRecoveryHours * 60 };
    }
    const p: PendingRecovery = { by: a, requestedAt: e.t, completesAt: e.t + r.holdMinutes, route: r.route, cancelled: false, done: false };
    acct.pending.push(p);
    if (r.holdMinutes === 0) {
      record({ ...base, result: "allowed", reason: "IMMEDIATE", stepUp: "sms", stepUpPassed: true, holdMinutes: 0 }, a);
      completeRecovery(acct, p, e.t);
      return;
    }
    record({ ...base, result: "held", reason: r.route === "assisted" ? "ASSISTED_HOLD" : "CODE_HOLD", stepUp: r.route === "code" ? "sms" : null, stepUpPassed: r.route === "code" ? true : null, holdMinutes: r.holdMinutes }, a);
    q.push({ kind: "recovery-complete", t: p.completesAt, seq: seq++, account: e.account, idx: acct.pending.length - 1 });
  };

  const onSmsRequest = (e: Extract<WorldEvent, { kind: "sms-request" }>): void => {
    const a = e.actor;
    const base = { t: e.t, kind: "sms-request" as const, account: null, session: null, stepUp: null, stepUpPassed: null, holdMinutes: 0 };
    const challenged = challengeFirst(cfg, e.signals.botScore);
    if (cfg.denyAll || (challenged && a.kind === "attacker" && (a.cls === "A1" || a.cls === "A5"))) {
      record({ ...base, result: "denied", reason: cfg.denyAll ? "DENY_ALL" : "BOT_CHALLENGE_FAILED", challenged }, a);
      return;
    }
    const left = sendSms(e.t, e.phone, e.signals.smsTollRisk, e.signals.botScore, "verification", a, false);
    record({ ...base, result: left ? "allowed" : "denied", reason: left ? "SENT" : "SMS_GATE", challenged }, a);
  };

  for (let e = q.pop(); e !== undefined; e = q.pop()) {
    if (e.kind === "login") onLogin(e);
    else if (e.kind === "factor-change" || e.kind === "payee-add") onSensitive(e);
    else if (e.kind === "recovery") onRecovery(e);
    else if (e.kind === "sms-request") onSmsRequest(e);
    else if (e.kind === "sim-swap") (accounts.get(e.account) as AccountState).phoneHolder = (e.actor as { attackId: string }).attackId;
    else {
      const acct = accounts.get(e.account) as AccountState;
      const p = acct.pending[e.idx];
      if (!p.done && !p.cancelled) completeRecovery(acct, p, e.t);
    }
  }

  for (const acct of accounts.values()) {
    out.finals.push({ id: acct.c.id, strong: acct.c.strong, customerKnowsPw: acct.customerKnowsPw, pwHolders: [...acct.pwKnownBy].sort(), pwSetBy: [...acct.pwSetBy], contactSetBy: [...acct.contactSetBy], contactOwner: acct.contactOwner, payees: [...acct.payees] });
  }
  return out;
}
