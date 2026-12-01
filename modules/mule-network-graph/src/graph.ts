// An in-memory property graph with the two access paths Spanner Graph's schema
// guidance asks for: outgoing edges kept with their source account (as an edge
// table interleaved in its source node table would be), and incoming edges kept
// with their destination (as a reverse-traversal index interleaved in the
// destination node table would be). Both lists are sorted by time.
//
// It is a model of the data layout, not of Spanner. Nothing here measures
// latency, and there is no storage, no transaction and no replication.

import type { Account, DeviceLink, Observed, Payment } from "./types.ts";

/** Which payments the detecting firm can see. */
export type View = "firm" | "consortium";

export interface Graph {
  view: View;
  accounts: Map<string, Account>;
  out: Map<string, Payment[]>;
  in: Map<string, Payment[]>;
  devicesOf: Map<string, DeviceLink[]>;
  accountsOn: Map<string, DeviceLink[]>;
  knownPairs: Set<string>;
  /** The receiving firm's own accounts, the only ones it can act on. */
  firmAccounts: string[];
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};

/**
 * Build the graph a detector reads.
 *
 * In the firm view only payments with an R account on at least one end are
 * visible, and only R accounts' devices are known. In the consortium view every
 * payment is visible, which stands in for information shared between firms.
 */
export function buildGraph(obs: Observed, view: View): Graph {
  const accounts = new Map(obs.accounts.map((a) => [a.id, a]));
  const isR = (id: string): boolean => accounts.get(id)?.firm === "R";
  const out = new Map<string, Payment[]>();
  const inn = new Map<string, Payment[]>();
  for (const p of obs.payments) {
    if (view === "firm" && !isR(p.from) && !isR(p.to)) continue;
    push(out, p.from, p);
    push(inn, p.to, p);
  }
  for (const list of [...out.values(), ...inn.values()]) list.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  const devicesOf = new Map<string, DeviceLink[]>();
  const accountsOn = new Map<string, DeviceLink[]>();
  for (const d of obs.deviceLinks) {
    if (!isR(d.account)) continue;
    push(devicesOf, d.account, d);
    push(accountsOn, d.device, d);
  }
  const firmAccounts = obs.accounts.filter((a) => a.firm === "R").map((a) => a.id).sort();
  return { view, accounts, out, in: inn, devicesOf, accountsOn, knownPairs: obs.knownPairs, firmAccounts };
}

/** Payments in a time-sorted list with at in [from, to]. Binary search on the lower bound. */
export function between(list: readonly Payment[] | undefined, from: number, to: number): Payment[] {
  if (!list || list.length === 0) return [];
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at < from) lo = mid + 1;
    else hi = mid;
  }
  const res: Payment[] = [];
  for (let i = lo; i < list.length && list[i].at <= to; i++) res.push(list[i]);
  return res;
}
