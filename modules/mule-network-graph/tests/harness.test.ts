// Guards on the harness itself. A detector that could read the labels, or that
// keyed on account ids or list order, would score well for the wrong reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { detect, flaggedSet } from "../src/detect.ts";
import { buildGraph } from "../src/graph.ts";
import { pairKey, type Observed } from "../src/types.ts";
import { buildWorld } from "../src/world.ts";

const w = buildWorld();
const base = flaggedSet(detect(buildGraph(w.observed, "firm"), "online"));

test("harness: what detectors read carries exactly four fields, none of them labels", () => {
  assert.deepEqual(Object.keys(w.observed).sort(), ["accounts", "deviceLinks", "knownPairs", "payments"]);
  const fields = new Set(w.observed.accounts.flatMap((a) => Object.keys(a)));
  assert.deepEqual([...fields].sort(), ["firm", "id", "kind", "openedDay", "openingBalance"]);
});

test("harness: account ids carry no role - mule and legitimate ids share one format", () => {
  const re = /^a-[a-z2-9]{7}$/;
  for (const a of w.observed.accounts) assert.match(a.id, re);
});

test("harness: renaming every account and reversing every list changes nothing that is flagged", () => {
  const rename = new Map(w.observed.accounts.map((a, i) => [a.id, `z-${String(w.observed.accounts.length - i).padStart(6, "0")}`]));
  const r = (id: string): string => rename.get(id) ?? id;
  const disguised: Observed = {
    accounts: [...w.observed.accounts].reverse().map((a) => ({ ...a, id: r(a.id) })),
    payments: w.observed.payments.map((p) => ({ ...p, from: r(p.from), to: r(p.to) })),
    deviceLinks: [...w.observed.deviceLinks].reverse().map((d) => ({ ...d, account: r(d.account) })),
    knownPairs: new Set([...w.observed.knownPairs].map((k) => {
      const [f, t] = k.split(">");
      return pairKey(r(f), r(t));
    })),
  };
  const again = flaggedSet(detect(buildGraph(disguised, "firm"), "online"));
  assert.deepEqual([...again].sort(), [...base].map(r).sort());
});

test("harness: corrupting the labels after the run changes no detector output", () => {
  const before = JSON.stringify([...base].sort());
  w.truth.muleOf.clear();
  w.truth.roleOf.clear();
  const after = JSON.stringify([...flaggedSet(detect(buildGraph(w.observed, "firm"), "online"))].sort());
  assert.equal(after, before);
});

test("harness: the detector finds something - a vacuous run would pass the guards above", () => {
  assert.ok(base.size > 10);
});
