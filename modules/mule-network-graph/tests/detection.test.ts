// What the queries find in the default world, what they miss, what they get
// wrong, and what freshness is worth. These pin the figures the article quotes;
// results/report.md is generated from the same functions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { clusters } from "../src/cluster.ts";
import { detect, flaggedSet, type Mode } from "../src/detect.ts";
import { confusion, falsePositivesByRole, ringOutcomes } from "../src/evaluate.ts";
import { buildGraph, type View } from "../src/graph.ts";
import { ringMoney } from "../src/money.ts";
import { buildWorld } from "../src/world.ts";

const w = buildWorld();
const o = w.observed;
const g = { firm: buildGraph(o, "firm"), consortium: buildGraph(o, "consortium") };
const runs = new Map<string, ReturnType<typeof detect>>();
const run = (v: View, m: Mode): ReturnType<typeof detect> => {
  const k = `${v}/${m}`;
  const hit = runs.get(k);
  if (hit) return hit;
  const r = detect(g[v], m);
  runs.set(k, r);
  return r;
};
const firm = flaggedSet(run("firm", "online"));
const actionable = (v: View, m: Mode): number => {
  const money = ringMoney(o, w.truth, run(v, m));
  return money.reduce((s, x) => s + x.actionable, 0) / money.reduce((s, x) => s + x.victimIntoFirm, 0);
};

test("detection, firm view: 32 of 43 mule accounts flagged, 5 legitimate accounts flagged", () => {
  const c = confusion(o, w.truth, firm);
  assert.deepEqual([c.tp, c.fn, c.fp], [32, 11, 5]);
});

test("detection, firm view: every collector ring found; both slow rings missed", () => {
  const out = ringOutcomes(o, w.truth, firm);
  assert.ok(out.filter((x) => x.pattern === "collector").every((x) => x.found));
  assert.ok(out.filter((x) => x.pattern === "slow").every((x) => !x.found));
});

test("detection: the false positives are fast organisers and one payroll employer, nothing else", () => {
  const fp = falsePositivesByRole(w.truth, firm);
  assert.deepEqual(Object.entries(fp).filter(([, n]) => n > 0), [["organiser", 4], ["payroll", 1]]);
  const organisers = [...firm].filter((a) => w.truth.roleOf.get(a) === "organiser");
  for (const a of organisers) assert.ok(w.truth.fastOrganisers.has(a), a);
});

test("visibility: the consortium view finds every mule the firm view finds, and more", () => {
  const cons = flaggedSet(run("consortium", "online"));
  const mules = (s: Set<string>): string[] => [...s].filter((a) => w.truth.muleOf.has(a));
  for (const a of mules(firm)) assert.ok(cons.has(a), a);
  assert.ok(mules(cons).length > mules(firm).length);
});

test("freshness: online >= hourly > nightly in money still actionable at the first flag, in both views", () => {
  for (const v of ["firm", "consortium"] as const) {
    assert.ok(actionable(v, "online") >= actionable(v, "hourly"), v);
    assert.ok(actionable(v, "hourly") > actionable(v, "nightly") + 0.15, v);
  }
});

test("freshness: the mode changes WHEN a ring is flagged, never WHETHER", () => {
  const found = (m: Mode): string[] => ringOutcomes(o, w.truth, flaggedSet(run("firm", m))).filter((x) => x.found).map((x) => x.ring);
  assert.deepEqual(found("nightly"), found("online"));
  assert.deepEqual(found("hourly"), found("online"));
});

test("review: flagged accounts group into fewer cases, and no case mixes mules with legitimate accounts", () => {
  const cs = clusters(g.firm, firm);
  assert.ok(cs.length < firm.size);
  for (const c of cs) {
    const m = c.filter((a) => w.truth.muleOf.has(a)).length;
    assert.ok(m === 0 || m === c.length, c.join(","));
  }
});
