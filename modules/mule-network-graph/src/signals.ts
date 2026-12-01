// The five account-local graph queries, evaluated for one account at one moment
// over the data visible at that moment, and the score that combines them.
//
// Each query starts from one account and reads at most two hops around it. That
// is the shape Spanner Graph's tuning guide recommends (start from a single,
// low-cardinality node), and it is why the same query can run on every inbound
// payment. queries/*.gql holds the GQL each function corresponds to.

import { between, type Graph } from "./graph.ts";
import { HOUR, pairKey, type Payment } from "./types.ts";

export type Signal = "pass-through" | "fan-in" | "chain" | "fan-out" | "shared-device";
export const SIGNALS: readonly Signal[] = ["pass-through", "fan-in", "chain", "fan-out", "shared-device"];

/** Deliberate breakages used by the negative-control tests. */
export type Mutation =
  | "none"
  | "no-hop-window"
  | "no-new-counterparty"
  | "no-time-order"
  | "no-amount-retention"
  | "no-device";
export const MUTATIONS: readonly Exclude<Mutation, "none">[] = [
  "no-hop-window", "no-new-counterparty", "no-time-order", "no-amount-retention", "no-device",
];

export interface Params {
  /** How far back a query looks from the moment it runs. */
  lookback: number;
  /** A pound counts as passed through if it leaves within this long of arriving. */
  hopWindow: number;
  passThroughShare: number;
  passThroughMinValue: number;
  fanInWindow: number;
  fanInSenders: number;
  /**
   * Each chain hop must carry at least this share of the hop before it, and no
   * more than the hop before it: money passed on cannot exceed money received.
   */
  retention: number;
  fanOutWindow: number;
  fanOutMinInbound: number;
  fanOutRecipients: number;
  fanOutShare: number;
  deviceAccounts: number;
  deviceYoung: number;
  youngDays: number;
  weights: Record<Signal, number>;
  threshold: number;
}

export const DEFAULT_PARAMS: Params = {
  lookback: 72 * HOUR,
  hopWindow: 6 * HOUR,
  passThroughShare: 0.7,
  passThroughMinValue: 300_00,
  fanInWindow: 48 * HOUR,
  fanInSenders: 3,
  retention: 0.1,
  fanOutWindow: 2 * HOUR,
  fanOutMinInbound: 1000_00,
  fanOutRecipients: 4,
  fanOutShare: 0.7,
  deviceAccounts: 3,
  deviceYoung: 2,
  youngDays: 180,
  weights: { "pass-through": 2, "fan-in": 1, chain: 2, "fan-out": 2, "shared-device": 2 },
  threshold: 3,
};

export interface PassThrough {
  /** Share of value that arrived inside the lookback and left within the hop window. */
  share: number;
  fastValue: number;
  arrivedValue: number;
}

/**
 * First-in, first-out attribution of outgoing money to incoming money. The
 * opening balance is the oldest lot, so an account that already held money
 * spends that first. A lot counts as passed through to the extent it is spent
 * within `hopWindow` of arriving.
 */
export function passThrough(g: Graph, account: string, at: number, p: Params, m: Mutation = "none"): PassThrough {
  const window = m === "no-hop-window" ? Number.POSITIVE_INFINITY : p.hopWindow;
  const ins = between(g.in.get(account), Number.NEGATIVE_INFINITY, at);
  const outs = between(g.out.get(account), Number.NEGATIVE_INFINITY, at);
  const opening = g.accounts.get(account)?.openingBalance ?? 0;
  const lots: { arrival: number; left: number; amount: number; fast: number }[] = [
    { arrival: Number.NEGATIVE_INFINITY, left: opening, amount: opening, fast: 0 },
  ];
  let head = 0;
  let i = 0;
  let j = 0;
  while (j < outs.length) {
    // Money that arrives in the same minute as a payment out is available to it.
    if (i < ins.length && ins[i].at <= outs[j].at) {
      lots.push({ arrival: ins[i].at, left: ins[i].amount, amount: ins[i].amount, fast: 0 });
      i++;
      continue;
    }
    let need = outs[j].amount;
    while (need > 0 && head < lots.length) {
      const lot = lots[head];
      const used = Math.min(lot.left, need);
      lot.left -= used;
      need -= used;
      if (outs[j].at - lot.arrival <= window) lot.fast += used;
      if (lot.left === 0) head++;
    }
    j++;
  }
  for (; i < ins.length; i++) lots.push({ arrival: ins[i].at, left: ins[i].amount, amount: ins[i].amount, fast: 0 });

  let arrivedValue = 0;
  let fastValue = 0;
  for (const lot of lots) {
    if (lot.arrival < at - p.lookback) continue;
    arrivedValue += lot.amount;
    fastValue += lot.fast;
  }
  return { share: arrivedValue === 0 ? 0 : fastValue / arrivedValue, fastValue, arrivedValue };
}

/** Distinct payers in the fan-in window that have never paid this account before. */
export function newSenders(g: Graph, account: string, at: number, p: Params, m: Mutation = "none"): string[] {
  const senders = new Set<string>();
  for (const pay of between(g.in.get(account), at - p.fanInWindow, at)) {
    if (m === "no-new-counterparty" || !g.knownPairs.has(pairKey(pay.from, account))) senders.add(pay.from);
  }
  return [...senders].sort();
}

/**
 * A time-ordered path of three transfers with this account as the first or
 * second intermediate: each hop leaves after the one before arrived, within the
 * hop window, and carries between `retention` of it and all of it.
 */
export function chainThrough(g: Graph, account: string, at: number, p: Params, m: Mutation = "none"): Payment[] | null {
  const rho = p.retention;
  const start = at - p.lookback;
  const next = (prev: Payment, from: string): Payment[] => {
    const list = m === "no-time-order"
      ? between(g.out.get(from), start, at)
      : between(g.out.get(from), prev.at + 1, Math.min(prev.at + p.hopWindow, at));
    return list.filter((e) => e.id !== prev.id && (m === "no-amount-retention" || (e.amount >= rho * prev.amount && e.amount <= prev.amount)));
  };
  // This account as the first intermediate: e1 into it, e2 out of it, e3 out of e2's payee.
  for (const e1 of between(g.in.get(account), start, at)) {
    for (const e2 of next(e1, account)) {
      const e3 = next(e2, e2.to)[0];
      if (e3) return [e1, e2, e3];
    }
  }
  // This account as the second intermediate: e1 into its payer, e2 into it, e3 out of it.
  for (const e2 of between(g.in.get(account), start, at)) {
    const priors = between(g.in.get(e2.from), start, at).filter((e1) =>
      m === "no-time-order" ? e1.id !== e2.id : e1.at < e2.at && e2.at <= e1.at + p.hopWindow,
    );
    for (const e1 of priors) {
      if (m !== "no-amount-retention" && (e2.amount < rho * e1.amount || e2.amount > e1.amount)) continue;
      const e3 = next(e2, account)[0];
      if (e3) return [e1, e2, e3];
    }
  }
  return null;
}

/** One large arrival split quickly across several payees this account has never paid. */
export function fanOut(g: Graph, account: string, at: number, p: Params, m: Mutation = "none"): boolean {
  for (const c of between(g.in.get(account), at - p.lookback, at)) {
    if (c.amount < p.fanOutMinInbound) continue;
    const payees = new Set<string>();
    let sum = 0;
    for (const o of between(g.out.get(account), c.at + 1, Math.min(c.at + p.fanOutWindow, at))) {
      if (m !== "no-new-counterparty" && g.knownPairs.has(pairKey(account, o.to))) continue;
      payees.add(o.to);
      sum += o.amount;
    }
    if (payees.size >= p.fanOutRecipients && sum >= p.fanOutShare * c.amount) return true;
  }
  return false;
}

/** A device this account uses that is shared with enough of the firm's accounts, enough of them new. */
export function sharedDevice(g: Graph, account: string, at: number, p: Params, m: Mutation = "none"): string | null {
  if (m === "no-device") return null;
  for (const link of g.devicesOf.get(account) ?? []) {
    if (link.at > at) continue;
    const others = (g.accountsOn.get(link.device) ?? []).filter((l) => l.at <= at).map((l) => l.account);
    const distinct = [...new Set(others)];
    if (distinct.length < p.deviceAccounts) continue;
    const young = distinct.filter((id) => (g.accounts.get(id)?.openedDay ?? -1e9) > -p.youngDays).length;
    if (young >= p.deviceYoung) return link.device;
  }
  return null;
}

export interface Evaluation {
  signals: Signal[];
  score: number;
  flagged: boolean;
  chain: Payment[] | null;
}

/** Run all five queries for one account at one moment and combine them. */
export function evaluate(g: Graph, account: string, at: number, p: Params = DEFAULT_PARAMS, m: Mutation = "none"): Evaluation {
  const signals: Signal[] = [];
  const pt = passThrough(g, account, at, p, m);
  if (pt.share >= p.passThroughShare && pt.fastValue >= p.passThroughMinValue) signals.push("pass-through");
  if (newSenders(g, account, at, p, m).length >= p.fanInSenders) signals.push("fan-in");
  const chain = chainThrough(g, account, at, p, m);
  if (chain) signals.push("chain");
  if (fanOut(g, account, at, p, m)) signals.push("fan-out");
  if (sharedDevice(g, account, at, p, m)) signals.push("shared-device");
  const score = signals.reduce((s, x) => s + p.weights[x], 0);
  return { signals, score, flagged: score >= p.threshold, chain };
}
