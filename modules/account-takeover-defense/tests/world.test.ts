// The synthetic world: deterministic, planted as described, and free of clocks.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CUSTOMER_COUNT, PLANTED, buildWorld } from "../src/world.ts";
import { world } from "./fixtures.ts";

const digest = (x: unknown): string => createHash("sha256").update(JSON.stringify(x)).digest("hex");

test("world: the same seed builds the same world, byte for byte", () => {
  assert.equal(digest(buildWorld()), digest(world));
});

test("world: every planted class has the stated number of attacks", () => {
  for (const [cls, n] of Object.entries(PLANTED)) assert.equal(world.attacks.filter((a) => a.cls === cls).length, n, cls);
});

test("world: victims of A2, A3, A4 and A6 are distinct accounts", () => {
  const ids = world.attacks.filter((a) => a.cls !== "A1" && a.cls !== "A5").map((a) => a.account);
  assert.equal(new Set(ids).size, ids.length);
});

test("world: stuffing never targets a victim of A3, A4 or A6", () => {
  const victims = new Set(world.attacks.filter((a) => a.cls === "A3" || a.cls === "A4" || a.cls === "A6").map((a) => a.account));
  assert.ok(world.attacks.filter((a) => a.cls === "A1" || a.cls === "A2").every((a) => !victims.has(a.account)));
});

test("world: customers, factor mix and phone numbers are synthetic and complete", () => {
  assert.equal(world.customers.length, CUSTOMER_COUNT);
  assert.ok(world.customers.every((c) => c.phone.number.startsWith("SYN-")));
  const sms = world.customers.filter((c) => c.strong === null).length;
  assert.ok(sms > 1500 && sms < 3000, `${sms} SMS-only`);
});

test("world: events are in time order", () => {
  for (let i = 1; i < world.events.length; i++) assert.ok(world.events[i - 1].t <= world.events[i].t);
});

test("world: scores sit in [0, 1] and point the documented way for each class", () => {
  for (const e of world.events) {
    if (e.kind !== "login") continue;
    assert.ok(e.signals.botScore >= 0 && e.signals.botScore <= 1);
    assert.ok(e.signals.atoRisk >= 0 && e.signals.atoRisk <= 1);
    if (e.actor.kind === "attacker" && e.actor.cls === "A1") assert.ok(e.signals.botScore <= 0.3 && e.signals.atoRisk >= 0.7);
  }
});

test("src/ never reads a clock or an unseeded random source", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), "utf8");
    assert.ok(!/Date\.now\(|Math\.random\(|new Date\(\)/.test(text), f);
  }
});
