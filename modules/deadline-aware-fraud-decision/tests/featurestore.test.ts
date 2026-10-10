// Row-key design, node placement, hot reads, and the cold start.

import test from "node:test";
import assert from "node:assert/strict";

import { OnlineFeatureStore, buildRowKey, nodeFor, windowStart } from "../src/featurestore.ts";
import { fixed } from "../src/scenarios.ts";
import { makeRng } from "../src/latency.ts";

const base = {
  nodes: 4,
  profile: fixed(8),
  hotThresholdFactor: 1.5,
  hotPenalty: 4,
  coldStartMs: 0,
};

test("the two designs put the same segments in a different order", () => {
  assert.equal(buildRowKey("ENTITY_FIRST", "e-1", 60_000), "e-1#60000");
  assert.equal(buildRowKey("TIME_FIRST", "e-1", 60_000), "60000#e-1");
});

test("entity-first keys for one window spread across nodes", () => {
  const nodes = new Set<number>();
  for (let i = 0; i < 64; i += 1) {
    nodes.add(nodeFor(buildRowKey("ENTITY_FIRST", `e-${i}`, 60_000), 4));
  }
  assert.equal(nodes.size, 4);
});

test("window-first keys for one window all land on one node", () => {
  const nodes = new Set<number>();
  for (let i = 0; i < 64; i += 1) {
    nodes.add(nodeFor(buildRowKey("TIME_FIRST", `e-${i}`, 60_000), 4));
  }
  assert.equal(nodes.size, 1);
});

test("a node serving more than its share slows the reads it serves", () => {
  const store = new OnlineFeatureStore({ ...base, design: "TIME_FIRST" });
  const rng = makeRng(1);
  const times: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    times.push(store.read(`e-${i}`, 60_000, rng, 8).serviceTimeMs);
  }
  // Even share is 2; hot above 3. The first three reads are served normally.
  assert.deepEqual(times.slice(0, 3), [8, 8, 8]);
  assert.deepEqual(times.slice(3), [32, 32, 32, 32, 32]);
  assert.equal(store.hotReads, 5);
});

test("the same reads against entity-first keys never go hot", () => {
  const store = new OnlineFeatureStore({ ...base, design: "ENTITY_FIRST" });
  const rng = makeRng(1);
  for (let i = 0; i < 8; i += 1) store.read(`e-${i}`, 60_000, rng, 8);
  assert.equal(store.hotReads, 0);
});

test("the first read after an idle period pays the cold start", () => {
  const store = new OnlineFeatureStore({
    ...base, design: "ENTITY_FIRST", coldStartMs: 30,
  });
  const rng = makeRng(1);
  assert.equal(store.read("e-0", 60_000, rng, 100).serviceTimeMs, 38);
  assert.equal(store.read("e-1", 60_000, rng, 100).serviceTimeMs, 8);
  store.goCold();
  assert.equal(store.read("e-2", 60_000, rng, 100).serviceTimeMs, 38);
});

test("a read reports a miss rather than inventing a row", () => {
  const store = new OnlineFeatureStore({ ...base, design: "ENTITY_FIRST" });
  const rng = makeRng(1);
  assert.equal(store.read("absent", 60_000, rng, 10).row, null);
});

test("window boundaries are closed below and open above", () => {
  assert.equal(windowStart(59_999, 60_000), 0);
  assert.equal(windowStart(60_000, 60_000), 60_000);
  assert.equal(windowStart(119_999, 60_000), 60_000);
});
