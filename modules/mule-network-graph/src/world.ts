// A seeded synthetic payments world: one receiving firm (R), everyone else (X),
// ordinary customers, eight kinds of legitimate look-alike, and five kinds of
// planted mule ring.
//
// Nothing here is sampled from real data. The ring shapes follow the FCA's
// published description of mule chains (cash-out usually between the second and
// fifth mule account, most often the second; funds split into smaller payments;
// some accounts reused). That description is an INPUT to this world, so the lab
// cannot be used as evidence for it.

import { makeRng, type Rng } from "./rng.ts";
import {
  DAY, HOUR, WINDOW_DAYS, WINDOW_END, pairKey,
  type Account, type AccountKind, type BenignRole, type DeviceLink, type Firm,
  type Observed, type Payment, type Ring, type RingPattern, type Truth, type World,
} from "./types.ts";

export interface WorldConfig {
  seed: number;
  ordinary: number;
  families: number;
  landlords: number;
  lettingAgents: number;
  merchants: number;
  shufflers: number;
  organisers: number;
  payroll: number;
  rings: Record<RingPattern, number>;
  /** Minutes a fast mule holds money before passing it on: [min, max]. */
  hopDelay: [number, number];
}

export const DEFAULT_CONFIG: WorldConfig = {
  seed: 27,
  ordinary: 2000,
  families: 40,
  landlords: 40,
  lettingAgents: 20,
  merchants: 60,
  shufflers: 120,
  organisers: 30,
  payroll: 25,
  rings: { collector: 5, chain: 4, "shared-device": 3, distributor: 2, slow: 2 },
  hopDelay: [10, 180],
};

const POUND = 100;

class Builder {
  readonly rng: Rng;
  readonly accounts: Account[] = [];
  readonly raw: Omit<Payment, "id">[] = [];
  readonly deviceLinks: DeviceLink[] = [];
  readonly knownPairs = new Set<string>();
  readonly roleOf = new Map<string, BenignRole>();
  readonly fastOrganisers = new Set<string>();
  private readonly used = new Set<string>();

  constructor(seed: number) {
    this.rng = makeRng(seed);
  }

  /** Opaque ids drawn from the generator, so nothing about an id reveals its role. */
  private id(prefix: string): string {
    for (;;) {
      let s = prefix;
      for (let i = 0; i < 7; i++) s += "abcdefghjkmnpqrstuvwxyz23456789"[this.rng.int(0, 30)];
      if (!this.used.has(s)) {
        this.used.add(s);
        return s;
      }
    }
  }

  account(firm: Firm, kind: AccountKind, openedDay: number, openingBalance: number): string {
    const id = this.id("a-");
    this.accounts.push({ id, firm, kind, openedDay, openingBalance: firm === "R" ? openingBalance : 0 });
    return id;
  }

  device(): string {
    return this.id("d-");
  }

  link(account: string, device: string, at: number): void {
    this.deviceLinks.push({ account, device, at });
  }

  /** Each R account gets its own device, used from before the window. */
  ownDevice(account: string): string {
    const d = this.device();
    this.link(account, d, -this.rng.int(1, 400) * DAY);
    return d;
  }

  pay(from: string, to: string, amount: number, at: number): number {
    const a = Math.max(1, Math.round(amount));
    if (at >= 0 && at < WINDOW_END) this.raw.push({ from, to, amount: a, at: Math.round(at) });
    return a;
  }

  know(from: string, to: string): void {
    this.knownPairs.add(pairKey(from, to));
  }

  money(minPounds: number, maxPounds: number): number {
    return this.rng.int(minPounds * POUND, maxPounds * POUND);
  }

  pick<T>(xs: readonly T[]): T {
    return xs[this.rng.int(0, xs.length - 1)];
  }

  chance(p: number): boolean {
    return this.rng.next() < p;
  }

  /** A daytime minute on a given day. */
  daytime(day: number): number {
    return day * DAY + this.rng.int(8 * HOUR, 21 * HOUR);
  }
}

interface Pools {
  employers: string[];
  friends: string[];
  shops: string[];
  cashOut: string[];
  suppliers: string[];
  savings: string[];
  victims: string[];
  externalLandlords: string[];
}

function makePools(b: Builder): Pools {
  const many = (n: number, kind: AccountKind): string[] =>
    Array.from({ length: n }, () => b.account("X", kind, -b.rng.int(100, 4000), 0));
  return {
    employers: many(200, "business"),
    friends: many(1500, "personal"),
    shops: many(200, "business"),
    // Card-like cash-out destinations. Ordinary customers also spend here.
    cashOut: many(30, "business"),
    suppliers: many(100, "business"),
    savings: many(300, "personal"),
    victims: many(260, "personal"),
    externalLandlords: many(150, "personal"),
  };
}

function ordinaryLife(b: Builder, p: Pools, me: string, young: boolean): void {
  const employer = b.pick(p.employers);
  b.know(employer, me);
  const payday = b.rng.int(0, WINDOW_DAYS - 1);
  const salaryAt = payday * DAY + 9 * HOUR + b.rng.int(-60, 60);
  b.pay(employer, me, young ? b.money(300, 1200) : b.money(1200, 3500), salaryAt);

  const landlord = b.pick(p.externalLandlords);
  b.know(me, landlord);
  b.pay(me, landlord, young ? b.money(300, 600) : b.money(500, 1200), salaryAt + b.rng.int(1, 3) * DAY);

  const outs = b.rng.int(4, 10);
  for (let i = 0; i < outs; i++) {
    const to = b.chance(0.5) ? b.pick(p.shops) : b.chance(0.1) ? b.pick(p.cashOut) : b.pick(p.friends);
    if (b.chance(0.6)) b.know(me, to);
    b.pay(me, to, b.money(10, 150), b.daytime(b.rng.int(0, WINDOW_DAYS - 1)));
  }
  const ins = b.rng.int(0, 3);
  for (let i = 0; i < ins; i++) {
    const from = b.pick(p.friends);
    if (b.chance(0.6)) b.know(from, me);
    b.pay(from, me, b.money(10, 200), b.daytime(b.rng.int(0, WINDOW_DAYS - 1)));
  }
}

function makeBenign(b: Builder, p: Pools, cfg: WorldConfig): void {
  const personal = (young: boolean, lo: number, hi: number): string =>
    b.account("R", "personal", young ? -b.rng.int(10, 300) : -b.rng.int(400, 3650), b.money(lo, hi));
  const business = (lo: number, hi: number): string =>
    b.account("R", "business", -b.rng.int(200, 4000), b.money(lo, hi));

  for (let i = 0; i < cfg.ordinary; i++) {
    const young = b.chance(0.15);
    const me = personal(young, 200, 5000);
    b.roleOf.set(me, "ordinary");
    b.ownDevice(me);
    if (b.chance(0.2)) b.ownDevice(me);
    ordinaryLife(b, p, me, young);
  }

  // Families: three accounts on one shared tablet. Usually one young account,
  // sometimes two, which is what makes a shared device look like a ring.
  for (let i = 0; i < cfg.families; i++) {
    const youngCount = b.chance(0.3) ? 2 : 1;
    const shared = b.device();
    const members = [0, 1, 2].map((k) => {
      const young = k >= 3 - youngCount;
      const me = personal(young, young ? 20 : 500, young ? 200 : 6000);
      b.roleOf.set(me, "family");
      b.ownDevice(me);
      b.link(me, shared, -b.rng.int(30, 300) * DAY);
      return me;
    });
    for (const me of members.slice(0, 3 - youngCount)) ordinaryLife(b, p, me, false);
    for (const kid of members.slice(3 - youngCount)) {
      const parent = members[0];
      b.know(parent, kid);
      for (let w = 0; w < 4; w++) {
        const at = b.daytime(w * 7 + b.rng.int(0, 6));
        b.pay(parent, kid, b.money(10, 40), at);
        b.pay(kid, b.pick(p.shops), b.money(5, 30), at + b.rng.int(30, 300));
      }
    }
  }

  // Landlords: several known tenants pay in on days 0-3; one mortgage payment days later.
  for (let i = 0; i < cfg.landlords; i++) {
    const me = personal(false, 1000, 10000);
    b.roleOf.set(me, "landlord");
    b.ownDevice(me);
    let total = 0;
    const tenants = b.rng.int(4, 10);
    for (let t = 0; t < tenants; t++) {
      const tenant = b.pick(p.friends);
      b.know(tenant, me);
      total += b.pay(tenant, me, b.money(500, 1200), b.daytime(b.rng.int(0, 3)));
    }
    const lender = b.pick(p.suppliers);
    b.know(me, lender);
    b.pay(me, lender, total * (0.5 + 0.2 * b.rng.next()), b.daytime(b.rng.int(5, 12)));
  }

  // Letting agents: collect rent from known tenants and pass it on within hours,
  // less a fee. Fast pass-through, many senders - but every sender is known.
  for (let i = 0; i < cfg.lettingAgents; i++) {
    const me = business(100, 1500);
    b.roleOf.set(me, "letting-agent");
    b.ownDevice(me);
    const tenants = b.rng.int(10, 30);
    for (let t = 0; t < tenants; t++) {
      const tenant = b.pick(p.friends);
      const owner = b.pick(p.externalLandlords);
      b.know(tenant, me);
      b.know(me, owner);
      const at = b.daytime(b.rng.int(0, 2));
      const rent = b.pay(tenant, me, b.money(600, 1500), at);
      b.pay(me, owner, rent * 0.9, at + b.rng.int(60, 300));
    }
  }

  // Merchants: many small payments from new customers; a weekly sweep of most of
  // the balance to the owner's own account at another firm.
  for (let i = 0; i < cfg.merchants; i++) {
    const me = business(300, 3000);
    b.roleOf.set(me, "merchant");
    b.ownDevice(me);
    const own = b.pick(p.savings);
    b.know(me, own);
    let balance = 0;
    for (let d = 0; d < WINDOW_DAYS; d++) {
      const n = b.rng.int(3, 10);
      for (let k = 0; k < n; k++) balance += b.pay(b.pick(p.friends), me, b.money(5, 120), b.daytime(d));
      if (d % 7 === 6) {
        b.pay(me, own, balance * 0.85, d * DAY + 21 * HOUR + b.rng.int(0, 90));
        balance = Math.round(balance * 0.15);
      }
    }
  }

  // Shufflers: salary in, most of it to their own savings elsewhere within the hour.
  for (let i = 0; i < cfg.shufflers; i++) {
    const me = personal(b.chance(0.2), 50, 300);
    b.roleOf.set(me, "shuffler");
    b.ownDevice(me);
    const employer = b.pick(p.employers);
    const own = b.pick(p.savings);
    b.know(employer, me);
    b.know(me, own);
    const at = b.rng.int(0, WINDOW_DAYS - 1) * DAY + 9 * HOUR + b.rng.int(-60, 60);
    const salary = b.pay(employer, me, b.money(1500, 3000), at);
    b.pay(me, own, salary * (0.85 + 0.1 * b.rng.next()), at + b.rng.int(10, 50));
  }

  // Organisers: friends chip in for a trip or a gift, the organiser pays a supplier.
  // Half of them do it inside a few hours; that half is the planted hard look-alike.
  for (let i = 0; i < cfg.organisers; i++) {
    const me = personal(b.chance(0.3), 100, 2000);
    b.roleOf.set(me, "organiser");
    b.ownDevice(me);
    const fast = i % 2 === 0;
    if (fast) b.fastOrganisers.add(me);
    const day = b.rng.int(1, WINDOW_DAYS - 3);
    const start = b.daytime(day);
    const spread = fast ? 3 * HOUR : 36 * HOUR;
    let total = 0;
    let last = start;
    const friends = b.rng.int(5, 12);
    for (let f = 0; f < friends; f++) {
      const friend = b.pick(p.friends);
      if (b.chance(0.5)) b.know(friend, me);
      const at = start + b.rng.int(0, spread);
      last = Math.max(last, at);
      total += b.pay(friend, me, b.money(30, 300), at);
    }
    b.pay(me, b.pick(p.suppliers), total * (0.9 + 0.1 * b.rng.next()), last + b.rng.int(fast ? 20 : 8 * HOUR, fast ? 60 : 30 * HOUR));
  }

  // Payroll: a client pays the small employer, who pays known staff within the hour or two.
  for (let i = 0; i < cfg.payroll; i++) {
    const me = business(2000, 20000);
    b.roleOf.set(me, "payroll");
    b.ownDevice(me);
    const client = b.pick(p.employers);
    b.know(client, me);
    const at = b.daytime(b.rng.int(0, WINDOW_DAYS - 2));
    const inbound = b.pay(client, me, b.money(8000, 30000), at);
    const staff = b.rng.int(5, 12);
    const share = (0.8 + 0.15 * b.rng.next()) / staff;
    for (let s = 0; s < staff; s++) {
      const emp = b.pick(p.friends);
      b.know(me, emp);
      b.pay(me, emp, inbound * share, at + b.rng.int(30, 90));
    }
  }
}

interface RingCtx {
  ring: Ring;
  victimEdges: Omit<Payment, "id">[];
  cashEdges: Omit<Payment, "id">[];
}

/** Cash-out position: second mule most often, fifth least (FCA's description, used as an input). */
function cashOutPosition(b: Builder): number {
  const r = b.rng.next();
  if (r < 0.4) return 2;
  if (r < 0.7) return 3;
  if (r < 0.9) return 4;
  return 5;
}

function mule(b: Builder, firm: Firm): string {
  const young = b.chance(0.6);
  const id = b.account(firm, "personal", young ? -b.rng.int(1, 180) : -b.rng.int(200, 2000), b.money(0, 60));
  if (firm === "R") b.ownDevice(id);
  return id;
}

/**
 * Move one parcel of money down a chain of mules starting at hop index `hop`.
 * Hop 0 holds the money first. From hop 1 on, parcels are split into smaller
 * payments. At the cash-out position the parcel leaves as several card-like
 * payments to cash-out merchants.
 */
function moveParcel(
  b: Builder, p: Pools, ctx: RingCtx, chain: string[], hop: number, amount: number, at: number,
  delay: () => number, cashAt: number,
): void {
  const holder = chain[hop];
  if (hop + 1 >= cashAt || hop + 1 >= chain.length) {
    const n = b.rng.int(3, 8);
    let t = at + delay();
    for (let i = 0; i < n; i++) {
      const to = b.pick(p.cashOut);
      const amt = b.pay(holder, to, (amount * 0.98) / n, t);
      if (t < WINDOW_END) ctx.cashEdges.push({ from: holder, to, amount: amt, at: t });
      t += b.rng.int(10, 150);
    }
    return;
  }
  const next = chain[hop + 1];
  const parts = hop === 0 ? 1 : b.rng.int(2, 3);
  const keep = 0.92 + 0.06 * b.rng.next();
  for (let i = 0; i < parts; i++) {
    const t = at + delay();
    const amt = b.pay(holder, next, (amount * keep) / parts, t);
    moveParcel(b, p, ctx, chain, hop + 1, amt, t, delay, cashAt);
  }
}

function victimPay(b: Builder, ctx: RingCtx, victim: string, to: string, amount: number, at: number): number {
  const a = b.pay(victim, to, amount, at);
  if (at >= 0 && at < WINDOW_END) ctx.victimEdges.push({ from: victim, to, amount: a, at: Math.round(at) });
  return a;
}

function sharePhone(b: Builder, rMembers: string[]): void {
  if (rMembers.length < 2) return;
  for (const m of rMembers) {
    if (b.chance(0.3)) {
      const other = b.pick(rMembers.filter((x) => x !== m));
      const d = b.device();
      b.link(m, d, -b.rng.int(1, 60) * DAY);
      b.link(other, d, -b.rng.int(1, 60) * DAY);
    }
  }
}

function makeRing(b: Builder, p: Pools, pattern: RingPattern, n: number, hopDelay: [number, number]): RingCtx {
  const ring: Ring = { id: `ring-${pattern}-${n}`, pattern, members: [], victimPayments: [], cashOutPayments: [] };
  const ctx: RingCtx = { ring, victimEdges: [], cashEdges: [] };
  const fast = (): number => b.rng.int(hopDelay[0], hopDelay[1]);
  const slow = (): number => b.rng.int(26 * HOUR, 40 * HOUR);

  const buildChain = (len: number): string[] => {
    const chain = [mule(b, "R")];
    for (let i = 1; i < len; i++) chain.push(mule(b, b.chance(0.4) ? "R" : "X"));
    return chain;
  };

  if (pattern === "collector" || pattern === "slow") {
    const cashAt = cashOutPosition(b);
    const chain = buildChain(cashAt);
    ring.members.push(...chain);
    const episodes = pattern === "slow" ? 1 : b.rng.int(1, 3);
    for (let e = 0; e < episodes; e++) {
      const start = b.rng.int(1, WINDOW_DAYS - 6) * DAY + b.rng.int(0, DAY - 1);
      const victims = b.rng.int(3, 6);
      for (let v = 0; v < victims; v++) {
        const at = start + b.rng.int(2 * HOUR, 30 * HOUR);
        const amt = victimPay(b, ctx, b.pick(p.victims), chain[0], b.money(300, 4000), at);
        moveParcel(b, p, ctx, chain, 0, amt, at, pattern === "slow" ? slow : fast, cashAt);
      }
    }
    sharePhone(b, chain.filter((m) => b.accounts.find((a) => a.id === m)?.firm === "R"));
  } else if (pattern === "chain") {
    const cashAt = Math.max(3, cashOutPosition(b));
    const chain = buildChain(cashAt);
    ring.members.push(...chain);
    const episodes = b.rng.int(1, 2);
    for (let e = 0; e < episodes; e++) {
      const at = b.rng.int(1, WINDOW_DAYS - 4) * DAY + b.rng.int(0, DAY - 1);
      const amt = victimPay(b, ctx, b.pick(p.victims), chain[0], b.money(2000, 15000), at);
      moveParcel(b, p, ctx, chain, 0, amt, at, fast, cashAt);
    }
    sharePhone(b, chain.filter((m) => b.accounts.find((a) => a.id === m)?.firm === "R"));
  } else if (pattern === "shared-device") {
    const k = b.rng.int(4, 6);
    const rMules = Array.from({ length: k }, () => mule(b, "R"));
    const consolidator = mule(b, "X");
    ring.members.push(...rMules, consolidator);
    const controller = [b.device(), b.device()];
    for (const m of rMules) {
      b.link(m, controller[0], -b.rng.int(1, 90) * DAY);
      if (b.chance(0.5)) b.link(m, controller[1], -b.rng.int(1, 90) * DAY);
      const at = b.rng.int(1, WINDOW_DAYS - 3) * DAY + b.rng.int(0, DAY - 1);
      const amt = victimPay(b, ctx, b.pick(p.victims), m, b.money(400, 2500), at);
      moveParcel(b, p, ctx, [m, consolidator], 0, amt, at, fast, 3);
    }
  } else {
    // distributor
    const hub = mule(b, "R");
    const fan = b.rng.int(4, 6);
    const spokes = Array.from({ length: fan }, () => mule(b, b.chance(0.5) ? "R" : "X"));
    ring.members.push(hub, ...spokes);
    const at = b.rng.int(1, WINDOW_DAYS - 4) * DAY + b.rng.int(0, DAY - 1);
    const amt = victimPay(b, ctx, b.pick(p.victims), hub, b.money(5000, 20000), at);
    for (const s of spokes) {
      const t = at + b.rng.int(15, 60);
      const part = b.pay(hub, s, amt * (0.15 + 0.08 * b.rng.next()), t);
      // Each spoke cashes out itself.
      moveParcel(b, p, ctx, [s], 0, part, t, fast, 1);
    }
    sharePhone(b, [hub, ...spokes].filter((m) => b.accounts.find((a) => a.id === m)?.firm === "R"));
  }
  return ctx;
}

/** Build the world. Deterministic for a given config. */
export function buildWorld(cfg: WorldConfig = DEFAULT_CONFIG): World {
  const b = new Builder(cfg.seed);
  const pools = makePools(b);
  makeBenign(b, pools, cfg);

  const ctxs: RingCtx[] = [];
  for (const pattern of Object.keys(cfg.rings) as RingPattern[]) {
    for (let n = 1; n <= cfg.rings[pattern]; n++) ctxs.push(makeRing(b, pools, pattern, n, cfg.hopDelay));
  }

  // Sort payments by time, then assign ids, so a payment id reveals only its order.
  const sorted = [...b.raw].sort((x, y) => x.at - y.at || x.from.localeCompare(y.from) || x.to.localeCompare(y.to) || x.amount - y.amount);
  const payments: Payment[] = sorted.map((r, i) => ({ id: `p-${String(i).padStart(6, "0")}`, ...r }));
  const idOf = new Map<string, string[]>();
  for (const pmt of payments) {
    const k = `${pmt.from}|${pmt.to}|${pmt.amount}|${pmt.at}`;
    const list = idOf.get(k) ?? [];
    list.push(pmt.id);
    idOf.set(k, list);
  }
  const take = (r: Omit<Payment, "id">): string => {
    const list = idOf.get(`${r.from}|${r.to}|${r.amount}|${r.at}`);
    if (!list || list.length === 0) throw new Error("planted payment missing from the ledger");
    return list[0];
  };

  const muleOf = new Map<string, string>();
  for (const c of ctxs) {
    c.ring.victimPayments = c.victimEdges.map(take);
    c.ring.cashOutPayments = c.cashEdges.map(take);
    for (const m of c.ring.members) muleOf.set(m, c.ring.id);
  }

  // Shuffle accounts so list order carries no information about role.
  const accounts = [...b.accounts];
  for (let i = accounts.length - 1; i > 0; i--) {
    const j = b.rng.int(0, i);
    [accounts[i], accounts[j]] = [accounts[j], accounts[i]];
  }

  const observed: Observed = {
    accounts,
    payments,
    deviceLinks: [...b.deviceLinks].sort((x, y) => x.at - y.at || x.account.localeCompare(y.account)),
    knownPairs: b.knownPairs,
  };
  const truth: Truth = {
    rings: ctxs.map((c) => c.ring),
    muleOf,
    roleOf: b.roleOf,
    fastOrganisers: b.fastOrganisers,
  };
  return { observed, truth };
}
