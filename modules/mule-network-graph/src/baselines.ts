// Three simpler detectors a team might start with. They are negative controls:
// each is a plausible rule that reads one account's own rows, with no graph and
// no notion of whether a counterparty is new.

import type { Graph } from "./graph.ts";
import { DAY } from "./types.ts";
import type { AccountResult } from "./detect.ts";

export type Baseline = "many-senders" | "high-outflow" | "pass-through-only";
export const BASELINES: readonly Baseline[] = ["many-senders", "high-outflow", "pass-through-only"];

/** Five or more distinct payers inside any seven-day span. */
function manySenders(g: Graph, account: string): boolean {
  const ins = g.in.get(account) ?? [];
  for (let i = 0; i < ins.length; i++) {
    const s = new Set<string>();
    for (let j = i; j < ins.length && ins[j].at <= ins[i].at + 7 * DAY; j++) s.add(ins[j].from);
    if (s.size >= 5) return true;
  }
  return false;
}

/** Three thousand pounds or more paid out inside any 24 hours. */
function highOutflow(g: Graph, account: string): boolean {
  const outs = g.out.get(account) ?? [];
  let lo = 0;
  let sum = 0;
  for (let hi = 0; hi < outs.length; hi++) {
    sum += outs[hi].amount;
    while (outs[hi].at - outs[lo].at > DAY) sum -= outs[lo++].amount;
    if (sum >= 3000_00) return true;
  }
  return false;
}

export function runBaseline(g: Graph, which: Baseline, detected: Map<string, AccountResult>): Set<string> {
  const out = new Set<string>();
  for (const a of g.firmAccounts) {
    const hit = which === "many-senders"
      ? manySenders(g, a)
      : which === "high-outflow"
        ? highOutflow(g, a)
        : (detected.get(a)?.everSignals.includes("pass-through") ?? false);
    if (hit) out.add(a);
  }
  return out;
}
