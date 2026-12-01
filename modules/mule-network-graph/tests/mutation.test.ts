// Mutation tests. One author wrote both the queries and the expectations, so
// passing tests prove little on their own. Each constraint is removed in turn
// and SPECIFIC named checks must go red - its own unit check, and at least one
// check on the whole world. A constraint whose removal reddens nothing is one no
// result depends on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MUTATIONS, type Mutation } from "../src/signals.ts";
import { CHECK_IDS, reddened, type CheckId } from "./checks.ts";

const EXPECTED: Record<Exclude<Mutation, "none">, CheckId[]> = {
  "no-hop-window": [
    "unit: money leaving after the hop window is not passed through",
    "world: no letting agent is flagged",
    "world: both slow rings are missed",
  ],
  "no-new-counterparty": [
    "unit: known tenants are not new senders",
    "world: no letting agent is flagged",
    "world: at most one payroll employer is flagged",
  ],
  "no-time-order": [
    "unit: a hop before the payment it would forward is not a chain",
    "world: no letting agent is flagged",
    "world: both slow rings are missed",
  ],
  "no-amount-retention": [
    "unit: a sweep larger than the payment in is not a hop",
    "world: no merchant is flagged",
    "world: no letting agent is flagged",
    "world: at most one payroll employer is flagged",
  ],
  "no-device": [
    "unit: a device shared by three new accounts fires",
    "world: two of three shared-device rings are found",
  ],
};

test("mutation guard: with no mutation every check is green", () => {
  assert.deepEqual(reddened("none"), []);
});

for (const m of MUTATIONS) {
  test(`mutation ${m}: reddens exactly ${EXPECTED[m].length} named checks`, () => {
    assert.deepEqual(reddened(m), EXPECTED[m]);
  });
}

test("mutation guard: every mutation reddens one unit check and at least one world check, and not everything", () => {
  for (const m of MUTATIONS) {
    const r = reddened(m);
    assert.equal(r.filter((x) => x.startsWith("unit:")).length, 1, m);
    assert.ok(r.some((x) => x.startsWith("world:")), m);
    assert.ok(r.length < CHECK_IDS.length, m);
  }
});

test("mutation guard: every check is reddened by some mutation", () => {
  const hit = new Set(Object.values(EXPECTED).flat());
  for (const id of CHECK_IDS) assert.ok(hit.has(id), id);
});
