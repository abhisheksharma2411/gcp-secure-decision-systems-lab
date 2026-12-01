// Independent re-implementations of the two queries with real arithmetic in
// them, used only by tests. They share no helper with src/signals.ts or
// src/graph.ts: no time-sorted index, no binary search, no lot queue.
//
//   pass-through: instead of a queue of lots, one running total D of money
//   consumed. Lot k occupies [C_k, C_k + amount_k) on the cumulative-inflow axis,
//   so the part of it spent by time t is clamp(D(t) - C_k, 0, amount_k).
//
//   chain: brute force over a flat list of payments, filtered by visibility
//   that is recomputed here from the account list.

import type { Observed, Payment } from "./types.ts";

function visible(obs: Observed, view: "firm" | "consortium"): Payment[] {
  if (view === "consortium") return obs.payments;
  const firm = new Set<string>();
  for (const a of obs.accounts) if (a.firm === "R") firm.add(a.id);
  return obs.payments.filter((p) => firm.has(p.from) || firm.has(p.to));
}

export interface OraclePassThrough {
  fastValue: number;
  arrivedValue: number;
}

export function oraclePassThrough(
  obs: Observed, view: "firm" | "consortium", account: string, at: number, lookback: number, hopWindow: number,
): OraclePassThrough {
  const pays = visible(obs, view).filter((p) => p.at <= at && (p.to === account || p.from === account));
  const opening = obs.accounts.find((a) => a.id === account)?.openingBalance ?? 0;
  // Events in time order; at the same minute, money in comes before money out.
  const events = pays
    .map((p) => ({ t: p.at, inflow: p.to === account ? p.amount : 0, outflow: p.from === account ? p.amount : 0, id: p.id }))
    .sort((x, y) => x.t - y.t || (y.inflow - x.inflow) || x.id.localeCompare(y.id));

  // consumedBy(tau): money consumed by time tau, never more than had arrived.
  const consumedBy = (tau: number): number => {
    let arrived = opening;
    let consumed = 0;
    for (const e of events) {
      if (e.t > tau) break;
      arrived += e.inflow;
      if (e.outflow > 0) consumed += Math.min(e.outflow, arrived - consumed);
    }
    return consumed;
  };

  let cumulative = opening;
  let fastValue = 0;
  let arrivedValue = 0;
  for (const e of events) {
    if (e.inflow === 0) continue;
    const start = cumulative;
    cumulative += e.inflow;
    if (e.t < at - lookback) continue;
    arrivedValue += e.inflow;
    const spent = consumedBy(Math.min(e.t + hopWindow, at)) - start;
    fastValue += Math.max(0, Math.min(e.inflow, spent));
  }
  return { fastValue, arrivedValue };
}

/** Is there any three-hop, time-ordered, value-bounded path with this account as an intermediate? */
export function oracleChain(
  obs: Observed, view: "firm" | "consortium", account: string, at: number,
  lookback: number, hopWindow: number, retention: number,
): boolean {
  // Every hop of a qualifying path lies inside the lookback, because e1 does and the others follow it.
  const pays = visible(obs, view).filter((p) => p.at <= at && p.at >= at - lookback);
  const follows = (a: Payment, b: Payment): boolean =>
    b.from === a.to && b.id !== a.id && b.at > a.at && b.at - a.at <= hopWindow &&
    b.amount <= a.amount && b.amount >= retention * a.amount;
  for (const e2 of pays) {
    if (e2.from !== account && e2.to !== account) continue;
    const e1s = pays.filter((e1) => follows(e1, e2) && (e1.to === account || e2.to === account));
    if (e1s.length === 0) continue;
    if (pays.some((e3) => follows(e2, e3))) return true;
  }
  return false;
}
