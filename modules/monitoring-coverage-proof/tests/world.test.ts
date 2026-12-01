import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DAY_COUNT, GAP_START_DAY, addDays, generateLedger, monthDays } from "../src/world.ts";

const digest = (x: unknown): string => createHash("sha256").update(JSON.stringify(x)).digest("hex");

test("world: the same seed produces a byte-identical ledger", () => {
  assert.equal(digest(generateLedger()), digest(generateLedger()));
});

test("world: a different seed produces a different ledger (the seed is really used)", () => {
  assert.notEqual(digest(generateLedger({ seed: 1 })), digest(generateLedger({ seed: 2 })));
});

test("world: transaction ids are unique", () => {
  const l = generateLedger();
  assert.equal(new Set(l.map((t) => t.id)).size, l.length);
});

test("world: the month has 28 business days starting 2027-03-01", () => {
  const d = monthDays();
  assert.equal(d.length, DAY_COUNT);
  assert.equal(d[0], "2027-03-01");
  assert.equal(d[27], "2027-03-28");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
});

test("world: P2P_EXT does not exist in the baseline world", () => {
  assert.equal(generateLedger().filter((t) => t.code === "P2P_EXT").length, 0);
});

test("world: a new code books only from its start day", () => {
  const l = generateLedger({ newCodes: [{ code: "P2P_EXT", fromDay: GAP_START_DAY, dailyVolume: 70 }] });
  const ext = l.filter((t) => t.code === "P2P_EXT");
  assert.ok(ext.length > 0);
  assert.ok(ext.every((t) => t.day >= GAP_START_DAY));
});

test("world: adding a code leaves every baseline transaction unchanged", () => {
  const base = generateLedger();
  const withExt = generateLedger({ newCodes: [{ code: "P2P_EXT", fromDay: GAP_START_DAY, dailyVolume: 70 }] });
  assert.equal(digest(withExt.filter((t) => t.code !== "P2P_EXT")), digest(base));
});
