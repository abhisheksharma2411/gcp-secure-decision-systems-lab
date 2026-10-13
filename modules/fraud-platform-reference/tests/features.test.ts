// The point-in-time boundary, checked three ways: by hand on a tiny log, by a
// second implementation, and by the truncation oracle.

import test from "node:test";
import assert from "node:assert/strict";

import {
  buildEventView, DAY_MS, featuresAsOf, featuresAsOfReference, HOUR_MS,
  leaksFuture, sameValues,
} from "../src/features.ts";
import type { Txn } from "../src/types.ts";

const T = 1_000_000_000_000;

function txn(id: string, atMs: number, over: Partial<Txn> = {}): Txn {
  return {
    txnId: id,
    entityId: "e1",
    deviceId: "d1",
    merchantId: "m1",
    amountMinor: 1_000,
    eventTimeMs: atMs,
    ...over,
  };
}

test("the boundary is strict: an event at the instant itself is not counted", () => {
  const view = buildEventView("v", [
    txn("a", T - 60_000),
    txn("b", T),
    txn("c", T + 60_000),
  ]);
  const f = featuresAsOf(view, "e1", T);
  assert.equal(f.values.txnCount1h, 1, "only the earlier event belongs to this instant");
  assert.equal(f.asOfMs, T);
});

test("hand-computed values on a log small enough to check by eye", () => {
  const view = buildEventView("v", [
    txn("a", T - 30 * 60_000, { amountMinor: 200, merchantId: "m1", deviceId: "d1" }),
    txn("b", T - 10 * 60_000, { amountMinor: 400, merchantId: "m2", deviceId: "d2" }),
    txn("c", T - 20 * HOUR_MS, { amountMinor: 900, merchantId: "m3", deviceId: "d1" }),
    txn("d", T - 5 * DAY_MS, { amountMinor: 100, merchantId: "m4", deviceId: "d1" }),
  ]);
  const v = featuresAsOf(view, "e1", T).values;
  assert.equal(v.txnCount1h, 2);
  assert.equal(v.amountSum1hMinor, 600);
  assert.equal(v.txnCount24h, 3);
  assert.equal(v.distinctMerchants24h, 3);
  assert.equal(v.distinctDevices24h, 2);
  // mean over the hour is 300; mean over the week is (200+400+900+100)/4 = 400.
  assert.equal(v.amountRatio7d, 0.75);
});

test("an entity with no events gets zeros and a ratio of one, not a crash", () => {
  const view = buildEventView("v", [txn("a", T)]);
  const v = featuresAsOf(view, "nobody", T).values;
  assert.equal(v.txnCount1h, 0);
  assert.equal(v.amountRatio7d, 1);
});

test("the indexed builder and the linear scan agree across a generated log", () => {
  const events: Txn[] = [];
  for (let i = 0; i < 400; i += 1) {
    events.push(txn(`t${i}`, T - i * 97_000, {
      amountMinor: 100 + ((i * 37) % 900),
      merchantId: `m${i % 11}`,
      deviceId: `d${i % 4}`,
      entityId: i % 3 === 0 ? "e1" : "e2",
    }));
  }
  const view = buildEventView("v", events);
  for (let k = 0; k < 40; k += 1) {
    const at = T - k * 600_000;
    for (const e of ["e1", "e2"]) {
      assert.ok(
        sameValues(featuresAsOf(view, e, at).values, featuresAsOfReference(view, e, at).values),
        `${e} at ${at}`,
      );
    }
  }
});

test("the truncation oracle is silent on a correct builder and loud on each leak", () => {
  const view = buildEventView("v", [
    txn("a", T - 60_000),
    txn("b", T),
    txn("c", T + 30 * 60_000),
    txn("d", T + 5 * DAY_MS),
  ]);
  assert.equal(leaksFuture(view, "e1", T, "NONE"), false);
  assert.equal(leaksFuture(view, "e1", T, "INCLUSIVE"), true);
  assert.equal(leaksFuture(view, "e1", T, "FUTURE_WINDOW"), true);
  assert.equal(leaksFuture(view, "e1", T, "FULL_HISTORY"), true);
});

test("the oracle does not depend on the aggregate being right", () => {
  // A builder with no future events to read cannot leak, whatever its
  // arithmetic says. The oracle answers one question and not the other, and
  // this is the test that says so.
  const view = buildEventView("v", [txn("a", T - 60_000), txn("b", T - 30_000)]);
  for (const leak of ["NONE", "INCLUSIVE", "FUTURE_WINDOW", "FULL_HISTORY"] as const) {
    assert.equal(leaksFuture(view, "e1", T, leak), false, leak);
  }
});

test("a window that reaches past the instant picks up events the instant cannot see", () => {
  const view = buildEventView("v", [txn("a", T + 10 * 60_000)]);
  assert.equal(featuresAsOf(view, "e1", T).values.txnCount1h, 0);
  assert.equal(featuresAsOf(view, "e1", T, "FUTURE_WINDOW").values.txnCount1h, 1);
});

test("the transaction index resolves every event exactly once", () => {
  const view = buildEventView("v", [txn("a", T), txn("b", T + 1), txn("c", T + 2)]);
  assert.equal(view.byTxn.size, 3);
  assert.equal(view.byTxn.get("b")?.eventTimeMs, T + 1);
});
