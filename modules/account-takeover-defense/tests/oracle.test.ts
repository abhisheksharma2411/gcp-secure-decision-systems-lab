// The oracle must agree with metrics.ts on every run, and must disagree when the
// bookkeeping metrics.ts relies on is corrupted.

import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../src/metrics.ts";
import { oracle } from "../src/oracle.ts";
import { MUTATIONS, baseline, design, mutate } from "../src/policy.ts";
import { run } from "../src/simulate.ts";
import { runOf, world } from "./fixtures.ts";

const CONFIGS = [baseline("password-only"), baseline("sms-every-login"), baseline("new-device-sms"), design(), ...MUTATIONS.map((m) => mutate(design(), m))];

test("oracle: agrees on every attack outcome, prompt, login and SMS for every policy and mutation", () => {
  for (const cfg of CONFIGS) {
    const { r, s } = runOf(cfg);
    const o = oracle(world, r);
    for (const id of Object.keys(s.perAttack)) assert.equal(o.perAttack[id], s.perAttack[id], `${cfg.name} ${id}`);
    assert.equal(o.loginPrompts, s.friction.stepUps, cfg.name);
    assert.equal(o.realLogins, s.friction.realLogins, cfg.name);
    assert.equal(o.carrierSms, s.sms.totalSent, cfg.name);
    assert.equal(o.carrierCostCents, Math.round(s.sms.totalCostUsd * 100), cfg.name);
  }
});

test("oracle: catches a corrupted attack ledger (a takeover the ledger forgot)", () => {
  const r = run(world, baseline("password-only"));
  const victim = world.attacks.find((a) => a.cls === "A3");
  if (victim === undefined) throw new Error("no A3");
  const l = r.ledger.get(victim.attackId);
  if (l === undefined) throw new Error("no ledger");
  l.contactChanged = false;
  l.credentialReplaced = false;
  const s = summarize(r);
  assert.equal(s.perAttack[victim.attackId], "CONTAINED");
  assert.equal(oracle(world, r).perAttack[victim.attackId], "TAKEN_OVER");
});

test("oracle: catches a dropped decision record (a prompt shown but not logged)", () => {
  const r = run(world, design());
  const i = r.decisions.findIndex((d) => d.actor === "customer" && d.kind === "login" && d.stepUp !== null);
  r.decisions.splice(i, 1);
  assert.notEqual(oracle(world, r).loginPrompts, summarize(r).friction.stepUps);
});

test("oracle: reads history, so a takeover the customer later reversed still counts", () => {
  const { r, s } = runOf(mutate(design(), "sms-recovery-for-strong"));
  const reversed = r.finals.filter((f) => f.customerKnowsPw && f.pwSetBy.some((h) => h !== "customer"));
  assert.ok(reversed.length > 0, "the scenario this test exists for has disappeared");
  for (const f of reversed) {
    const atk = world.attacks.find((a) => a.account === f.id && f.pwSetBy.includes(a.attackId));
    if (atk === undefined) throw new Error("no attack");
    assert.equal(s.perAttack[atk.attackId], "TAKEN_OVER");
    assert.equal(oracle(world, r).perAttack[atk.attackId], "TAKEN_OVER");
  }
});
