// Each query on a graph small enough to check by hand, with its legitimate
// look-alike beside it.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PARAMS as P, chainThrough, evaluate, fanOut, newSenders, passThrough, sharedDevice,
} from "../src/signals.ts";
import { HOUR } from "../src/types.ts";
import { Tiny } from "./fixtures.ts";

test("pass-through: £1,000 in, £950 out 30 minutes later, empty account -> share 0.95", () => {
  const g = new Tiny().acct("m").acct("v", "X").acct("n", "X").pay("v", "m", 1000, 0).pay("m", "n", 950, 30).graph();
  const r = passThrough(g, "m", 60, P);
  assert.equal(r.arrivedValue, 100000);
  assert.equal(r.fastValue, 95000);
});

test("pass-through: same flows, but the account already held £5,000 -> nothing counts as passed through", () => {
  const g = new Tiny().acct("a", "R", 500000).acct("v", "X").acct("n", "X").pay("v", "a", 1000, 0).pay("a", "n", 950, 30).graph();
  assert.equal(passThrough(g, "a", 60, P).fastValue, 0);
});

test("pass-through: money that leaves after the hop window is not fast", () => {
  const g = new Tiny().acct("m").acct("v", "X").acct("n", "X").pay("v", "m", 1000, 0).pay("m", "n", 950, 7 * HOUR).graph();
  assert.equal(passThrough(g, "m", 8 * HOUR, P).fastValue, 0);
});

test("fan-in: three payers never seen before -> three new senders", () => {
  const t = new Tiny().acct("m");
  for (const v of ["v1", "v2", "v3"]) t.acct(v, "X").pay(v, "m", 200, 10);
  assert.deepEqual(newSenders(t.graph(), "m", 60, P), ["v1", "v2", "v3"]);
});

test("fan-in: the same three payers, all known tenants -> none", () => {
  const t = new Tiny().acct("landlord");
  for (const v of ["v1", "v2", "v3"]) t.acct(v, "X").know(v, "landlord").pay(v, "landlord", 800, 10);
  assert.deepEqual(newSenders(t.graph(), "landlord", 60, P), []);
});

const chainTiny = (): Tiny =>
  new Tiny().acct("v", "X").acct("m1").acct("m2").acct("shop", "X")
    .pay("v", "m1", 2000, 0).pay("m1", "m2", 1900, 60).pay("m2", "shop", 600, 120);

test("chain: victim -> m1 -> m2 -> shop, each hop later and smaller -> chain through m1 and m2", () => {
  const g = chainTiny().graph();
  assert.ok(chainThrough(g, "m1", 180, P));
  assert.ok(chainThrough(g, "m2", 180, P));
});

test("chain: the same three payments with the middle hop BEFORE the first -> not a chain", () => {
  const g = new Tiny().acct("v", "X").acct("m1").acct("m2").acct("shop", "X")
    .pay("m1", "m2", 1900, 0).pay("v", "m1", 2000, 60).pay("m2", "shop", 600, 120).graph();
  assert.equal(chainThrough(g, "m1", 180, P), null);
});

test("chain: a hop larger than the money that arrived -> not a chain (a sweep is not a hop)", () => {
  const g = new Tiny().acct("c", "X").acct("shop").acct("own", "X").acct("next", "X")
    .pay("c", "shop", 40, 0).pay("shop", "own", 3000, 60).pay("own", "next", 2900, 120).graph();
  assert.equal(chainThrough(g, "shop", 180, P), null);
});

test("chain: a hop under the retention share -> not a chain", () => {
  const g = new Tiny().acct("v", "X").acct("m1").acct("m2").acct("shop", "X")
    .pay("v", "m1", 2000, 0).pay("m1", "m2", 150, 60).pay("m2", "shop", 100, 120).graph();
  assert.equal(chainThrough(g, "m1", 180, P), null);
});

test("chain: in the firm view a hop between two other firms' accounts is invisible", () => {
  const t = new Tiny().acct("v", "X").acct("m1").acct("x2", "X").acct("shop", "X")
    .pay("v", "m1", 2000, 0).pay("m1", "x2", 1900, 60).pay("x2", "shop", 600, 120);
  assert.ok(chainThrough(t.graph("consortium"), "m1", 180, P));
  assert.equal(chainThrough(t.graph("firm"), "m1", 180, P), null);
});

test("fan-out: £5,000 in, split to four new payees within the hour -> fires", () => {
  const t = new Tiny().acct("hub").acct("v", "X").pay("v", "hub", 5000, 0);
  for (const s of ["s1", "s2", "s3", "s4"]) t.acct(s, "X").pay("hub", s, 1000, 30);
  assert.equal(fanOut(t.graph(), "hub", 60, P), true);
});

test("fan-out: payroll to four known staff -> does not fire", () => {
  const t = new Tiny().acct("boss").acct("client", "X").pay("client", "boss", 5000, 0);
  for (const s of ["s1", "s2", "s3", "s4"]) t.acct(s, "X").know("boss", s).pay("boss", s, 1000, 30);
  assert.equal(fanOut(t.graph(), "boss", 60, P), false);
});

test("shared device: three accounts on one device, two of them opened this quarter -> fires", () => {
  const t = new Tiny().acct("a", "R", 0, -30).acct("b", "R", 0, -40).acct("c", "R", 0, -2000);
  for (const x of ["a", "b", "c"]) t.device(x, "d1");
  assert.equal(sharedDevice(t.graph(), "a", 0, P), "d1");
});

test("shared device: a family tablet with one young account -> does not fire", () => {
  const t = new Tiny().acct("a", "R", 0, -3000).acct("b", "R", 0, -2500).acct("c", "R", 0, -40);
  for (const x of ["a", "b", "c"]) t.device(x, "d1");
  assert.equal(sharedDevice(t.graph(), "a", 0, P), null);
});

test("score: pass-through alone (2) stays under the threshold (3); with a chain it is flagged", () => {
  const solo = new Tiny().acct("s", "R", 5000).acct("emp", "X").acct("own", "X")
    .know("emp", "s").know("s", "own").pay("emp", "s", 2000, 0).pay("s", "own", 1800, 20).graph();
  const e = evaluate(solo, "s", 60);
  assert.deepEqual(e.signals, ["pass-through"]);
  assert.equal(e.flagged, false);
  const c = evaluate(chainTiny().graph(), "m1", 180);
  assert.deepEqual(c.signals, ["pass-through", "chain"]);
  assert.equal(c.flagged, true);
});
