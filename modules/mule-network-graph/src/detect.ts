// When the queries run, and over how fresh a copy of the graph.
//
//   online   - on every payment that touches the account or its next hop, over
//              data up to that payment (the Spanner Graph path, strong reads)
//   hourly   - at each hour boundary, over data up to the boundary
//   nightly  - at each midnight, over data up to midnight (a nightly batch job)
//
// The model gives every mode zero query latency. What differs is only how old
// the data is when a decision can first be made.

import type { Graph } from "./graph.ts";
import { DEFAULT_PARAMS, evaluate, type Mutation, type Params, type Signal } from "./signals.ts";
import { DAY, HOUR, WINDOW_END } from "./types.ts";

export type Mode = "online" | "hourly" | "nightly";
export const MODES: readonly Mode[] = ["online", "hourly", "nightly"];

export interface AccountResult {
  account: string;
  /** First moment the account's score reached the threshold, or null. */
  flaggedAt: number | null;
  /** Signals that fired at that moment. */
  signalsAtFlag: Signal[];
  /** Every signal that fired at any evaluation in the window. */
  everSignals: Signal[];
}

/** Moments at which an account's result can change: its own payments, its payees' payments, device links. */
export function triggerTimes(g: Graph, account: string): number[] {
  const ts = new Set<number>();
  for (const p of g.in.get(account) ?? []) ts.add(p.at);
  for (const p of g.out.get(account) ?? []) {
    ts.add(p.at);
    for (const q of g.out.get(p.to) ?? []) ts.add(q.at);
  }
  for (const link of g.devicesOf.get(account) ?? []) {
    for (const other of g.accountsOn.get(link.device) ?? []) ts.add(Math.max(0, other.at));
  }
  return [...ts].filter((t) => t >= 0 && t < WINDOW_END).sort((a, b) => a - b);
}

function roundUp(t: number, step: number): number {
  return Math.min(WINDOW_END, Math.ceil((t + 1) / step) * step);
}

export function evaluationTimes(g: Graph, account: string, mode: Mode): number[] {
  const raw = triggerTimes(g, account);
  if (mode === "online") return raw;
  const step = mode === "hourly" ? HOUR : DAY;
  return [...new Set(raw.map((t) => roundUp(t, step)))].sort((a, b) => a - b);
}

export function detectAccount(
  g: Graph, account: string, mode: Mode, p: Params = DEFAULT_PARAMS, m: Mutation = "none",
): AccountResult {
  let flaggedAt: number | null = null;
  let signalsAtFlag: Signal[] = [];
  const ever = new Set<Signal>();
  for (const t of evaluationTimes(g, account, mode)) {
    const e = evaluate(g, account, t, p, m);
    for (const s of e.signals) ever.add(s);
    if (e.flagged && flaggedAt === null) {
      flaggedAt = t;
      signalsAtFlag = e.signals;
    }
  }
  return { account, flaggedAt, signalsAtFlag, everSignals: [...ever].sort() };
}

/** Run detection over every account the firm holds. */
export function detect(g: Graph, mode: Mode, p: Params = DEFAULT_PARAMS, m: Mutation = "none"): Map<string, AccountResult> {
  const res = new Map<string, AccountResult>();
  for (const a of g.firmAccounts) res.set(a, detectAccount(g, a, mode, p, m));
  return res;
}

export const flaggedSet = (r: Map<string, AccountResult>): Set<string> =>
  new Set([...r.values()].filter((x) => x.flaggedAt !== null).map((x) => x.account));
