// Guards on the harness itself. If an attack silently did nothing, every "the
// design stopped it" result would be a design stopping nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { baseline, design } from "../src/policy.ts";
import { runOf, world } from "./fixtures.ts";

test("harness: with no second factor, A2, A3 and A4 really take accounts over", () => {
  const { s } = runOf(baseline("password-only"));
  assert.ok((s.outcomes.A2?.TAKEN_OVER ?? 0) > 0);
  assert.equal(s.outcomes.A3?.TAKEN_OVER, 40);
  assert.equal(s.outcomes.A4?.TAKEN_OVER, 15);
});

test("harness: the relay window is real - an SMS prompt inside it is passed by the attacker", () => {
  const { r } = runOf(baseline("sms-every-login"));
  const first = new Map<string, (typeof r.decisions)[number]>();
  for (const d of r.decisions) if (d.cls === "A3" && d.kind === "login" && d.attackId !== null && !first.has(d.attackId)) first.set(d.attackId, d);
  assert.equal(first.size, 40);
  for (const d of first.values()) assert.deepEqual([d.stepUp, d.stepUpPassed], ["sms", true]);
});

test("harness: the SIM swap is real - the recovery code reaches the attacker", () => {
  const { r } = runOf(baseline("password-only"));
  const done = r.decisions.filter((d) => d.cls === "A4" && d.kind === "recovery-complete" && d.result === "allowed");
  assert.equal(done.length, 15);
});

test("harness: SMS pumping really sends when nothing gates it", () => {
  const { s } = runOf(baseline("password-only"));
  assert.equal(s.sms.pumpedSent, 1500);
});

test("harness: real customers see the same world under every policy", () => {
  const a = runOf(baseline("password-only")).s.friction.realLogins;
  const b = runOf(design()).s.friction.realLogins;
  assert.equal(a, b);
  assert.equal(a, world.events.filter((e) => e.kind === "login" && e.actor.kind === "customer").length);
});

test("harness: the policy is never handed the actor - its inputs have no actor field", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/policy.ts", import.meta.url), "utf8");
  assert.ok(!/\bactor\b|attackId|AttackClass/.test(src));
});
