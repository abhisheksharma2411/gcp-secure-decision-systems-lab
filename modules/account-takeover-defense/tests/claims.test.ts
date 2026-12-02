// The design satisfies every claim the article makes, one test per claim.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAIMS, FRICTION_BUDGET } from "../src/claims.ts";
import { baseline, design } from "../src/policy.ts";
import { runOf, world } from "./fixtures.ts";

const { r, s } = runOf(design());

for (const c of CLAIMS) {
  test(`design: ${c.id} ${c.text}`, () => {
    assert.ok(c.holds(world, r, s));
  });
}

test("design: the step-up rate leaves headroom under the budget", () => {
  assert.ok(s.friction.stepUpRatePct < FRICTION_BUDGET.maxStepUpRatePct - 0.2, String(s.friction.stepUpRatePct));
});

test("design: honest residue is reported, not hidden (A2 and A3 sessions, A4 takeovers)", () => {
  assert.ok((s.outcomes.A2?.CONTAINED ?? 0) > 0);
  assert.ok((s.outcomes.A3?.CONTAINED ?? 0) > 0);
  assert.ok((s.outcomes.A4?.TAKEN_OVER ?? 0) > 0);
});

test("design: A6 (remote access on the customer's own device) is reported as not stopped", () => {
  assert.equal(s.outcomes.A6?.NOT_STOPPED, 10);
});

test("design: SMS sent for real customers is under 1% of what SMS-on-every-login sends", () => {
  const every = runOf(baseline("sms-every-login"));
  assert.ok(every.s.sms.sentForCustomers > 100 * s.sms.sentForCustomers);
});
