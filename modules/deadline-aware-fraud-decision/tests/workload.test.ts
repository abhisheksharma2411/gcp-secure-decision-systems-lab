// Population-level claims: percentiles, the reserve sweep, and the row-key
// comparison. These are the claims the article quotes numbers for.

import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_WORKLOAD, runWorkload } from "../src/workload.ts";
import { percentile, summarise } from "../src/latency.ts";

test("percentiles use nearest rank and do not interpolate", () => {
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(percentile(v, 50), 5);
  assert.equal(percentile(v, 95), 10);
  assert.equal(percentile(v, 100), 10);
  assert.equal(percentile([], 99), 0);
  assert.equal(summarise(v).max, 10);
});

test("the inference statistic is computed over fewer samples than there are decisions", () => {
  // The survivorship problem, asserted rather than asserted-in-prose: a call
  // that exceeded its allowance contributes no latency sample, so the
  // inference percentile is taken over the calls that finished.
  const w = runWorkload(DEFAULT_WORKLOAD);
  assert.ok(
    w.stats.inferenceMs.n < w.stats.decisions,
    "no inference call was cancelled, so the workload is not exercising the tail",
  );
});

test("end-to-end latency is measured from the network event", () => {
  const w = runWorkload(DEFAULT_WORKLOAD);
  assert.ok(
    w.stats.endToEndMs.p99 > w.stats.inferenceMs.p99 * 2,
    "end-to-end p99 should dwarf inference p99; if not, the budget is mis-set",
  );
  assert.ok(w.stats.endToEndMs.max <= DEFAULT_WORKLOAD.totalBudgetMs);
});

test("a reserve smaller than the fallback costs is not a reserve", () => {
  const noReserve = runWorkload({ ...DEFAULT_WORKLOAD, fallbackReserveMs: 0 });
  assert.ok(noReserve.stats.deadlineMisses > 0);
  const enough = runWorkload({ ...DEFAULT_WORKLOAD, fallbackReserveMs: 4 });
  assert.equal(enough.stats.deadlineMisses, 0);
});

test("raising the reserve past the fallback cost buys nothing and costs decisions", () => {
  const at4 = runWorkload({ ...DEFAULT_WORKLOAD, fallbackReserveMs: 4 });
  const at30 = runWorkload({ ...DEFAULT_WORKLOAD, fallbackReserveMs: 30 });
  assert.equal(at4.stats.deadlineMisses, 0);
  assert.equal(at30.stats.deadlineMisses, 0);
  assert.ok(
    at30.stats.fallbacks > at4.stats.fallbacks,
    "a larger reserve should degrade more decisions, not fewer",
  );
});

test("window-first row keys concentrate every read on one node", () => {
  const w = runWorkload({ ...DEFAULT_WORKLOAD, design: "TIME_FIRST" });
  const loaded = w.nodeLoad.filter((n) => n.reads > 0);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0]?.reads, DEFAULT_WORKLOAD.n);
});

test("entity-first row keys spread reads evenly", () => {
  const w = runWorkload(DEFAULT_WORKLOAD);
  const reads = w.nodeLoad.map((n) => n.reads);
  const even = DEFAULT_WORKLOAD.n / reads.length;
  for (const r of reads) assert.ok(Math.abs(r - even) < even * 0.1, `node load ${reads.join("/")}`);
  assert.equal(w.hotReads, 0);
});

test("skew degrades decision quality without missing the deadline", () => {
  // The result worth taking away. A deadline-aware system converts a latency
  // regression into a quality regression, which a deadline SLO cannot see.
  const even = runWorkload(DEFAULT_WORKLOAD);
  const skewed = runWorkload({ ...DEFAULT_WORKLOAD, design: "TIME_FIRST" });
  assert.equal(even.stats.deadlineMisses, 0);
  assert.equal(skewed.stats.deadlineMisses, 0);
  assert.ok(skewed.stats.fallbacks > even.stats.fallbacks * 2);
});
