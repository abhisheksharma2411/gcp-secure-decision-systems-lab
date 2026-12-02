// Negative controls: three common policies run on the same world. If these passed
// the claims, the claims would be measuring nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { failing } from "../src/claims.ts";
import { baseline } from "../src/policy.ts";
import { runOf, world } from "./fixtures.ts";

const fails = (name: Parameters<typeof baseline>[0]): string[] => {
  const { r, s } = runOf(baseline(name));
  return failing(world, r, s);
};

test("control password-only: fails every security claim it has no part for", () => {
  assert.deepEqual(fails("password-only"), ["K1", "K3", "K4", "K5", "K6", "K7", "K8", "K11"]);
});

test("control sms-every-login: stops stuffing, but fails relay, SIM swap, pumping and friction", () => {
  assert.deepEqual(fails("sms-every-login"), ["K2", "K4", "K5", "K6", "K7", "K8", "K9", "K11"]);
});

test("control new-device-sms: inside the friction budget, and still fails relay, SIM swap and pumping", () => {
  assert.deepEqual(fails("new-device-sms"), ["K2", "K4", "K5", "K6", "K7", "K8", "K11"]);
});

test("control sms-every-login: prompts on almost every real login and still loses every A3 account", () => {
  const { s } = runOf(baseline("sms-every-login"));
  assert.ok(s.friction.stepUpRatePct > 99);
  assert.equal(s.outcomes.A3?.TAKEN_OVER, 40);
  assert.equal(s.outcomes.A4?.TAKEN_OVER, 15);
});

test("control new-device-sms: a code relay passes an SMS step-up on every A3 account", () => {
  const { s } = runOf(baseline("new-device-sms"));
  assert.equal(s.outcomes.A3?.TAKEN_OVER, 40);
});
