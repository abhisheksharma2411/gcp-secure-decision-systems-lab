// The property matrix and the negative controls that give it meaning.
//
// A matrix written by the same hand as the implementation proves nothing until
// each case has been shown to go red when its mechanism is removed.

import test from "node:test";
import assert from "node:assert/strict";

import { MATRIX, runCase, runMatrix } from "../src/scenarios.ts";
import { MUTATIONS } from "../src/pipeline.ts";

test("every case passes on the shipped platform", () => {
  for (const r of runMatrix(null)) {
    assert.ok(r.passed, `${r.id} ${r.title}: ${r.failures.join("; ")}`);
  }
});

test("case ids are unique and every case says what it covers", () => {
  const ids = new Set(MATRIX.map((c) => c.id));
  assert.equal(ids.size, MATRIX.length);
  for (const c of MATRIX) assert.ok(c.covers.length > 10, c.id);
});

test("every case reports a note, whether it passed or not", () => {
  for (const r of runMatrix(null)) assert.ok(r.note.length > 0, r.id);
});

// --- negative controls ------------------------------------------------------

const RED: Record<string, string[]> = {
  "leak-future-window": ["P01", "P04", "P12"],
  "ignore-label-delay": ["P03"],
  "investigator-labels-only": ["P12", "P13"],
  "count-declined-as-genuine": ["P12"],
  "rules-may-weaken": ["P10"],
  "envelope-omits-feature-asof": ["P05", "P08", "P09"],
};

for (const m of MUTATIONS) {
  test(`removing ${m} turns exactly its named cases red`, () => {
    const red = runMatrix(m).filter((r) => !r.passed).map((r) => r.id);
    assert.deepEqual(red, RED[m], `${m} reddened [${red.join(", ")}]`);
  });
}

test("no control is blunt enough to redden the whole matrix", () => {
  for (const m of MUTATIONS) {
    const red = runMatrix(m).filter((r) => !r.passed);
    assert.ok(red.length > 0, `${m} reddened nothing`);
    assert.ok(red.length < MATRIX.length, `${m} reddened every case`);
  }
});

test("no control touches the independent-oracle case", () => {
  // P02 compares the indexed builder with the linear scan. A control that
  // broke it would be breaking the arithmetic rather than removing a
  // mechanism, and the comparison would stop meaning anything.
  for (const m of MUTATIONS) {
    assert.ok(runCase(MATRIX.find((c) => c.id === "P02") as (typeof MATRIX)[number], m).passed, m);
  }
});

test("every case is reddened by at least one control, or is justified here", () => {
  // Cases nothing can break are invariants of the harness rather than of the
  // platform. Keeping the list explicit stops it growing quietly.
  const reddened = new Set(Object.values(RED).flat());
  const unbroken = MATRIX.map((c) => c.id).filter((id) => !reddened.has(id));
  assert.deepEqual(
    unbroken,
    ["P02", "P06", "P07", "P11", "P14", "P15", "P16"],
    "a case changed its status; decide whether it needs a control",
  );
});

test("the harness can tell a passing case from a failing one", () => {
  // Guard on the guard. If a case could not fail, every assertion above would
  // be vacuous.
  const broken = {
    ...(MATRIX[0] as (typeof MATRIX)[number]),
    check: () => ({ failures: ["deliberate"], note: "deliberate" }),
  };
  const r = runCase(broken);
  assert.equal(r.passed, false);
  assert.deepEqual(r.failures, ["deliberate"]);
});
