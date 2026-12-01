// The detectors against independent re-implementations that share no helper
// with them (see src/oracle.ts). If the lot queue or the time index were wrong,
// the two would disagree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph } from "../src/graph.ts";
import { oracleChain, oraclePassThrough } from "../src/oracle.ts";
import { DEFAULT_PARAMS as P, chainThrough, passThrough } from "../src/signals.ts";
import { DAY, HOUR } from "../src/types.ts";
import { buildWorld } from "../src/world.ts";

const w = buildWorld();

for (const view of ["firm", "consortium"] as const) {
  const g = buildGraph(w.observed, view);
  const sample = g.firmAccounts.filter((a, i) => w.truth.muleOf.has(a) || i % 20 === 0);
  const times = [3, 7, 10, 14, 17, 21, 24, 28].map((d) => d * DAY - 1);

  test(`oracle (${view}): pass-through value matches on every sampled account and time`, () => {
    for (const a of sample) for (const t of times) {
      const x = passThrough(g, a, t, P);
      const y = oraclePassThrough(w.observed, view, a, t, P.lookback, P.hopWindow);
      assert.deepEqual([x.fastValue, x.arrivedValue], [y.fastValue, y.arrivedValue], `${a}@${t}`);
    }
  });

  test(`oracle (${view}): chain existence matches, with positives in the sample`, () => {
    let positives = 0;
    for (const a of sample) for (const t of times) {
      const x = chainThrough(g, a, t, P) !== null;
      if (x) positives++;
      assert.equal(x, oracleChain(w.observed, view, a, t, P.lookback, P.hopWindow, P.retention), `${a}@${t}`);
    }
    assert.ok(positives >= 10, `only ${positives} positives`);
  });
}

test("oracle guard: given a different hop window, the oracle DISAGREES somewhere - it is not a rubber stamp", () => {
  const g = buildGraph(w.observed, "firm");
  const mules = g.firmAccounts.filter((a) => w.truth.muleOf.has(a));
  let differ = 0;
  for (const a of mules) for (const d of [7, 14, 21, 28]) {
    const t = d * DAY - 1;
    if (passThrough(g, a, t, P).fastValue !== oraclePassThrough(w.observed, "firm", a, t, P.lookback, 1 * HOUR).fastValue) differ++;
    if ((chainThrough(g, a, t, P) !== null) !== oracleChain(w.observed, "firm", a, t, P.lookback, 1 * HOUR, P.retention)) differ++;
  }
  assert.ok(differ > 0);
});
