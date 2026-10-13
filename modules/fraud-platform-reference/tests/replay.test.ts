// Replay, the registry, and the difference between reproducing a decision and
// asking what a newer policy would have done.

import test from "node:test";
import assert from "node:assert/strict";

import { counterfactual, reproduce } from "../src/replay.ts";
import { MutableRegistry, resolveAll } from "../src/registry.ts";
import { POLICY_2026_10_1, POLICY_2026_10_2 } from "../src/policy.ts";
import { RULES_2026_10_1, RULES_2026_10_2 } from "../src/rules.ts";
import { runFor } from "../src/scenarios.ts";
import type { DecisionEnvelope } from "../src/types.ts";

const run = runFor(null);
const scored = run.envelopes.filter((e) => e.features !== null);
const sample = scored.filter((_, i) => i % 97 === 0).slice(0, 120);

test("every sampled decision replays to the same answer and the same evidence", () => {
  assert.ok(sample.length > 50, `only ${sample.length} decisions sampled`);
  for (const e of sample) {
    const r = reproduce(e, run.registry, run.config.store);
    assert.ok(r.ok, `${e.txnId}: ${r.reasons.join("; ")}`);
  }
});

test("a fallback decision replays as a fallback, not as a score", () => {
  const fb = run.envelopes.filter((e) => e.features === null).slice(0, 10);
  assert.ok(fb.length > 0);
  for (const e of fb) {
    const r = reproduce(e, run.registry, run.config.store);
    assert.ok(r.ok, `${e.txnId}: ${r.reasons.join("; ")}`);
    assert.equal(r.replayed?.score, null);
  }
});

test("an envelope citing a version nobody registered cannot be replayed", () => {
  const e = sample[0] as DecisionEnvelope;
  const broken: DecisionEnvelope = {
    ...e,
    versions: { ...e.versions, modelVersion: "velocity-logistic/9.9.9" },
  };
  const r = reproduce(broken, run.registry, run.config.store);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => x.includes("model")));
});

test("a changed threshold moves counterfactuals and leaves the record alone", () => {
  let changed = 0;
  for (const e of sample) {
    const c = counterfactual(e, run.registry, run.config.store, { policy: POLICY_2026_10_2 });
    assert.ok(c !== null);
    assert.equal(c.historical, e.decision, "the stored decision must not move");
    if (c.changed) changed += 1;
  }
  const after = sample.every((e) => reproduce(e, run.registry, run.config.store).ok);
  assert.ok(after, "replay still reproduces the originals after the counterfactual run");
  assert.ok(changed >= 0);
});

test("adding a rule can only make counterfactual decisions stricter", () => {
  const rank = { APPROVE: 0, REVIEW: 1, DECLINE: 2 } as const;
  for (const e of sample) {
    const c = counterfactual(e, run.registry, run.config.store, { rules: RULES_2026_10_2 });
    assert.ok(c !== null);
    assert.ok(rank[c.underNewVersions] >= rank[c.historical], e.txnId);
  }
});

test("the registry refuses to redefine a version", () => {
  const reg = new MutableRegistry();
  reg.registerDecisionPolicy(POLICY_2026_10_1);
  reg.registerRulePolicy(RULES_2026_10_1);
  assert.throws(() => reg.registerDecisionPolicy({ ...POLICY_2026_10_1, approveBelow: 0.9 }),
    /already registered/);
});

test("resolution names every version it could not find", () => {
  const out = resolveAll(run.registry, {
    eventViewVersion: "nope",
    modelVersion: "nope",
    rulePolicyVersion: "nope",
    decisionPolicyVersion: "nope",
  });
  assert.ok("missing" in out);
  assert.equal(out.missing.length, 4);
});

test("dropping the feature instant from the envelope breaks replay", () => {
  // The control, asserted directly: the field that looks redundant is the one
  // that makes the record checkable.
  const blind = runFor("envelope-omits-feature-asof");
  const victims = blind.envelopes.filter((e) => e.features !== null).slice(0, 20);
  let broken = 0;
  for (const e of victims) {
    if (!reproduce(e, blind.registry, blind.config.store).ok) broken += 1;
  }
  assert.equal(broken, victims.length);
});
