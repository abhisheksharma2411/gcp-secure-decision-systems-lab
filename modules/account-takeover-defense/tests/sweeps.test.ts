// The two dials the article discusses move the way the article says they do.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FRICTION_BUDGET } from "../src/claims.ts";
import { design } from "../src/policy.ts";
import { runOf } from "./fixtures.ts";

const T = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const H = [0, 4, 12, 24, 48, 72];

test("threshold: raising it never raises friction, and never lowers attacker sessions", () => {
  const xs = T.map((t) => runOf(design({ riskThreshold: t })).s);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i].friction.stepUpRatePct <= xs[i - 1].friction.stepUpRatePct);
    assert.ok((xs[i].outcomes.A2?.CONTAINED ?? 0) >= (xs[i - 1].outcomes.A2?.CONTAINED ?? 0));
  }
});

test("threshold: the design's 0.5 is inside the budget and 0.3 is not", () => {
  assert.ok(runOf(design({ riskThreshold: 0.5 })).s.friction.stepUpRatePct <= FRICTION_BUDGET.maxStepUpRatePct);
  assert.ok(runOf(design({ riskThreshold: 0.3 })).s.friction.stepUpRatePct > FRICTION_BUDGET.maxStepUpRatePct);
});

test("threshold: no setting produces an A2 or A3 takeover, because sessions on new devices stay limited", () => {
  for (const t of T) {
    const s = runOf(design({ riskThreshold: t })).s;
    assert.equal((s.outcomes.A2?.TAKEN_OVER ?? 0) + (s.outcomes.A3?.TAKEN_OVER ?? 0), 0, String(t));
  }
});

test("hold: a longer hold never produces more A4 takeovers", () => {
  const xs = H.map((h) => runOf(design({ recoveryHoldHours: h })).s.outcomes.A4?.TAKEN_OVER ?? 0);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] <= xs[i - 1], xs.join(","));
  assert.ok(xs[0] > xs[3]);
});
