// The synthetic bank: 5,000 customers, 28 days of logins, a few recoveries and
// contact-detail changes, and six planted attack classes. Every number here is
// invented and labelled as such in docs/MODEL.md. The scores are NOT Google's:
// they are draws from distributions I chose so that legitimate and attacker
// traffic overlap, which is the situation a threshold has to live with.

import { makeRng, type Rng } from "./rng.ts";
import type { Actor, AttackClass, Customer, LoginSignals, PlantedAttack, World, WorldEvent } from "./types.ts";

export const SEED = 34;
export const DAYS = 28;
export const MIN_PER_DAY = 1440;
export const CUSTOMER_COUNT = 5000;
/** 2027-03-01T00:00:00Z in milliseconds; used only to print dates. */
export const EPOCH_MS = Date.UTC(2027, 2, 1);

export const PLANTED = { A1: 2000, A2: 300, A3: 40, A4: 15, A5: 1500, A6: 10 } as const satisfies Record<AttackClass, number>;

const CUSTOMER: Actor = { kind: "customer" };

function pad(n: number, w: number): string {
  return String(n).padStart(w, "0");
}

function r3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** Printable UTC timestamp for minute t. */
export function stamp(t: number): string {
  return new Date(EPOCH_MS + t * 60000).toISOString().slice(0, 16).replace("T", " ");
}

function legitSignals(rng: Rng, newDevice: boolean): LoginSignals {
  const b = rng.next();
  const botScore = b < 0.005 ? (rng.next() < 0.5 ? 0.1 : 0.3) : b < 0.03 ? 0.7 : 0.9;
  const u = rng.next();
  const v = rng.next();
  const atoRisk = newDevice ? 0.2 + 0.7 * v : u < 0.01 ? 0.3 + 0.7 * v : 0.3 * v * v;
  return { botScore, atoRisk: r3(atoRisk), leaked: false };
}

function makeCustomers(rng: Rng): Customer[] {
  const out: Customer[] = [];
  for (let i = 1; i <= CUSTOMER_COUNT; i++) {
    const id = `C${pad(i, 5)}`;
    const s = rng.next();
    const strong = s < 0.4 ? "passkey" : s < 0.55 ? "totp" : null;
    const tr = rng.next();
    out.push({
      id,
      strong,
      phone: { number: `SYN-GB-${pad(i, 5)}`, region: "GB" },
      phoneTollRisk: tr < 0.002 ? 0.85 : r3(0.05 * rng.next()),
      homeDevice: `D-${id}-0`,
      loginsPerDay: r3(0.3 + 1.7 * rng.next()),
      leakedAtStart: rng.next() < 0.02,
    });
  }
  return out;
}

interface Builder {
  events: WorldEvent[];
  seq: number;
}

/** Omit distributed over the union, so each event kind keeps its own fields. */
type Unsequenced = WorldEvent extends infer E ? (E extends WorldEvent ? Omit<E, "seq"> : never) : never;

function push(b: Builder, e: Unsequenced): void {
  b.events.push({ ...e, seq: b.seq++ } as WorldEvent);
}

function legitTraffic(b: Builder, customers: Customer[], rng: Rng): void {
  const end = DAYS * MIN_PER_DAY;
  for (const c of customers) {
    let t = 0;
    let k = 0;
    for (;;) {
      t += Math.max(1, Math.round((-Math.log(1 - rng.next()) / c.loginsPerDay) * MIN_PER_DAY));
      if (t >= end) break;
      const isNew = rng.next() < 0.012;
      const device = isNew ? `D-${c.id}-${++k}` : c.homeDevice;
      push(b, { kind: "login", t, account: c.id, actor: CUSTOMER, device, cred: "own", signals: legitSignals(rng, isNew), draw: rng.next() });
    }
    // Forgotten password or lost phone: about 2% of customers in the month.
    if (rng.next() < 0.02) {
      const at = Math.floor(rng.next() * (end - 2 * MIN_PER_DAY));
      const atHand = c.strong !== null && rng.next() < 0.6;
      push(b, { kind: "recovery", t: at, account: c.id, actor: CUSTOMER, device: c.homeDevice, strongFactorAtHand: atHand });
    }
    // A change of phone number or email: about 1% of customers, half of them from a new phone.
    if (rng.next() < 0.01) {
      const at = Math.floor(rng.next() * (end - 2 * MIN_PER_DAY));
      const onNew = rng.next() < 0.5;
      const device = onNew ? `D-${c.id}-${++k}` : c.homeDevice;
      push(b, { kind: "login", t: at, account: c.id, actor: CUSTOMER, device, cred: "own", signals: legitSignals(rng, onNew), draw: rng.next() });
      push(b, { kind: "factor-change", t: at + 5, account: c.id, actor: CUSTOMER, device, draw: rng.next() });
    }
  }
}

function pickVictims(rng: Rng, customers: Customer[], n: number, used: Set<string>): Customer[] {
  const out: Customer[] = [];
  while (out.length < n) {
    const c = customers[Math.floor(rng.next() * customers.length)];
    if (used.has(c.id)) continue;
    used.add(c.id);
    out.push(c);
  }
  return out;
}

function attacker(cls: AttackClass, n: number): Actor {
  return { kind: "attacker", attackId: `${cls}-${pad(n, 4)}`, cls };
}

function dayRange(rng: Rng, from: number, to: number): number {
  return Math.floor((from + rng.next() * (to - from)) * MIN_PER_DAY);
}

function plantAttacks(b: Builder, customers: Customer[], attacks: PlantedAttack[]): void {
  const used = new Set<string>();

  // A3: a phishing page takes the password and relays any typed code for 30 minutes.
  const r3g = makeRng(SEED * 1000 + 3);
  for (const [i, c] of pickVictims(r3g, customers, PLANTED.A3, used).entries()) {
    const a = attacker("A3", i + 1);
    const t = dayRange(r3g, 3, 24);
    const device = `PH-${pad(i + 1, 4)}`;
    attacks.push({ attackId: (a as { attackId: string }).attackId, cls: "A3", account: c.id, relayUntil: t + 30 });
    push(b, { kind: "login", t: t + 2, account: c.id, actor: a, device, cred: "phished", signals: { botScore: 0.9, atoRisk: r3(0.35 + 0.6 * r3g.next()), leaked: false }, draw: r3g.next() });
    push(b, { kind: "factor-change", t: t + 5, account: c.id, actor: a, device, draw: r3g.next() });
    push(b, { kind: "login", t: t + 25 * 60, account: c.id, actor: a, device, cred: "phished", signals: { botScore: 0.9, atoRisk: r3(0.35 + 0.6 * r3g.next()), leaked: false }, draw: r3g.next() });
    push(b, { kind: "factor-change", t: t + 25 * 60 + 3, account: c.id, actor: a, device, draw: r3g.next() });
  }

  // A4: the attacker ports the customer's number, then asks for an SMS reset.
  const r4 = makeRng(SEED * 1000 + 4);
  for (const [i, c] of pickVictims(r4, customers, PLANTED.A4, used).entries()) {
    const a = attacker("A4", i + 1);
    const t = dayRange(r4, 4, 22);
    const device = `SS-${pad(i + 1, 4)}`;
    attacks.push({
      attackId: (a as { attackId: string }).attackId,
      cls: "A4",
      account: c.id,
      device,
      followUpRisk: [r3(0.35 + 0.6 * r4.next()), r3(0.35 + 0.6 * r4.next())],
    });
    push(b, { kind: "sim-swap", t, account: c.id, actor: a });
    push(b, { kind: "recovery", t: t + 30, account: c.id, actor: a, device, strongFactorAtHand: false });
  }

  // A6: a caller talks the customer into installing remote-access software, then
  // drives the customer's own signed-in device and asks them to approve a new payee.
  const r6 = makeRng(SEED * 1000 + 6);
  for (const [i, c] of pickVictims(r6, customers, PLANTED.A6, used).entries()) {
    const a = attacker("A6", i + 1);
    const t = dayRange(r6, 5, 25);
    attacks.push({ attackId: (a as { attackId: string }).attackId, cls: "A6", account: c.id });
    const v = r6.next();
    push(b, { kind: "login", t, account: c.id, actor: a, device: c.homeDevice, cred: "own", signals: { botScore: 0.9, atoRisk: r3(0.3 * v * v), leaked: false }, draw: r6.next() });
    push(b, { kind: "payee-add", t: t + 5, account: c.id, actor: a, device: c.homeDevice });
  }

  // Stuffing targets are drawn from customers who are not victims of A3, A4 or A6,
  // so no account carries two attacks and every outcome has one owner.
  const bystanders = customers.filter((c) => !used.has(c.id));

  // A1: bots replay a credential dump against bystander accounts. About 3% of pairs match.
  const r1 = makeRng(SEED * 1000 + 1);
  for (let n = 1; n <= PLANTED.A1; n++) {
    const a = attacker("A1", n);
    const c = bystanders[Math.floor(r1.next() * bystanders.length)];
    const correct = r1.next() < 0.03;
    attacks.push({ attackId: (a as { attackId: string }).attackId, cls: "A1", account: c.id });
    const signals = { botScore: r1.next() < 0.5 ? 0.1 : 0.3, atoRisk: r3(0.7 + 0.3 * r1.next()), leaked: correct };
    push(b, { kind: "login", t: dayRange(r1, 7, 20), account: c.id, actor: a, device: `BOT-${pad(n, 4)}`, cred: correct ? "stuffed-correct" : "stuffed-wrong", signals, draw: r1.next() });
  }

  // A2: a person (or a well-disguised script) tries passwords slowly. About 10% match;
  // half of the matches are in a breach corpus Password defense knows, half are not
  // (phished, guessed, or from a breach nobody has published).
  const r2 = makeRng(SEED * 1000 + 2);
  const a2Targets = pickVictims(r2, bystanders, PLANTED.A2, new Set());
  for (let n = 1; n <= PLANTED.A2; n++) {
    const a = attacker("A2", n);
    const c = a2Targets[n - 1];
    const correct = r2.next() < 0.1;
    const known = correct && r2.next() < 0.5;
    const t = dayRange(r2, 7, 20);
    const device = `HP-${pad(n, 4)}`;
    const cred = correct ? "stuffed-correct" : "stuffed-wrong";
    attacks.push({ attackId: (a as { attackId: string }).attackId, cls: "A2", account: c.id });
    const bot = (): number => (r2.next() < 0.6 ? 0.9 : 0.7);
    push(b, { kind: "login", t, account: c.id, actor: a, device, cred, signals: { botScore: bot(), atoRisk: r3(0.3 + 0.69 * r2.next()), leaked: known }, draw: r2.next() });
    push(b, { kind: "factor-change", t: t + 3, account: c.id, actor: a, device, draw: r2.next() });
    push(b, { kind: "login", t: t + 25 * 60, account: c.id, actor: a, device, cred, signals: { botScore: bot(), atoRisk: r3(0.3 + 0.69 * r2.next()), leaked: known }, draw: r2.next() });
    push(b, { kind: "factor-change", t: t + 25 * 60 + 3, account: c.id, actor: a, device, draw: r2.next() });
  }

  // A5: scripted phone-verification requests to numbers that earn the attacker a share.
  const r5 = makeRng(SEED * 1000 + 5);
  const pool = Array.from({ length: 200 }, (_, k) => (r5.next() < 0.7 ? { number: `SYN-XX-${pad(k, 4)}`, region: "XX" } : { number: `SYN-GBP-${pad(k, 4)}`, region: "GB" }));
  for (let n = 1; n <= PLANTED.A5; n++) {
    const a = attacker("A5", n);
    const phone = pool[Math.floor(r5.next() * pool.length)];
    const toll = phone.region === "GB" ? 0.75 + 0.25 * r5.next() : 0.6 + 0.4 * r5.next();
    attacks.push({ attackId: (a as { attackId: string }).attackId, cls: "A5", account: null });
    push(b, { kind: "sms-request", t: dayRange(r5, 10, 17), actor: a, phone, signals: { botScore: r5.next() < 0.7 ? 0.1 : 0.9, smsTollRisk: r3(toll) } });
  }
}

/** Build the synthetic world. Same seed, same world, byte for byte. */
export function buildWorld(): World {
  const customers = makeCustomers(makeRng(SEED));
  const b: Builder = { events: [], seq: 0 };
  legitTraffic(b, customers, makeRng(SEED + 1));
  const attacks: PlantedAttack[] = [];
  plantAttacks(b, customers, attacks);
  b.events.sort((x, y) => x.t - y.t || x.seq - y.seq);
  return { seed: SEED, days: DAYS, customers, events: b.events, attacks };
}
