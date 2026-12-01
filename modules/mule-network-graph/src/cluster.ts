// Group flagged accounts into review cases: weakly connected components over
// flagged accounts, joined by any visible payment between them or a shared
// device. In the proposed design this is Spanner Graph's WeaklyConnectedComponents
// algorithm (Preview) run as a batch job; here it is a union-find.

import type { Graph } from "./graph.ts";

export function clusters(g: Graph, flagged: Set<string>): string[][] {
  const parent = new Map<string, string>();
  for (const a of flagged) parent.set(a, a);
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c) as string;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  for (const a of flagged) {
    for (const p of g.out.get(a) ?? []) if (flagged.has(p.to)) union(a, p.to);
    for (const link of g.devicesOf.get(a) ?? []) {
      for (const other of g.accountsOn.get(link.device) ?? []) if (flagged.has(other.account)) union(a, other.account);
    }
  }
  const groups = new Map<string, string[]>();
  for (const a of [...flagged].sort()) {
    const r = find(a);
    const list = groups.get(r) ?? [];
    list.push(a);
    groups.set(r, list);
  }
  return [...groups.values()].sort((x, y) => y.length - x.length || x[0].localeCompare(y[0]));
}
