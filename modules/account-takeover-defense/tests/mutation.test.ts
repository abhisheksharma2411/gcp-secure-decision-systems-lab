// Mutation tests. Each removes one part of the design; SPECIFIC named claims must
// go red. A part whose removal reddens nothing is a part no claim depends on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAIMS, failing, type ClaimId } from "../src/claims.ts";
import { MUTATIONS, design, mutate, type Mutation } from "../src/policy.ts";
import { runOf, world } from "./fixtures.ts";

function reddened(m: Mutation): ClaimId[] {
  const { r, s } = runOf(mutate(design(), m));
  return failing(world, r, s);
}

const EXPECTED: Record<Exclude<Mutation, "deny-all">, ClaimId[]> = {
  "no-bot-gate": ["K2", "K8"],
  "no-leaked-check": ["K3"],
  "no-passkey-new-device": ["K4"],
  "sms-ladder": ["K4"],
  "no-fresh-limits": ["K5"],
  "no-recovery-hold": ["K7"],
  "sms-recovery-for-strong": ["K6"],
  "no-sms-gate": ["K8"],
  "no-assisted-fallback": ["K10"],
  "inverted-scores": ["K8", "K9"],
  "no-annotations": ["K11"],
};

for (const [m, ids] of Object.entries(EXPECTED) as [Exclude<Mutation, "deny-all">, ClaimId[]][]) {
  test(`mutation ${m}: reddens exactly ${ids.join(", ")}`, () => {
    assert.deepEqual(reddened(m), ids);
  });
}

test("mutation guard: the list of mutations under test is the full list", () => {
  assert.deepEqual(Object.keys(EXPECTED).sort(), [...MUTATIONS].sort());
});

test("mutation guard: every mutation is targeted - it reddens something, and fewer than half the claims", () => {
  for (const m of MUTATIONS) {
    const n = reddened(m).length;
    assert.ok(n > 0 && n < CLAIMS.length / 2, `${m} reddened ${n}`);
  }
});

test("mutation guard: every claim except K1 is reddened by some single mutation", () => {
  const covered = new Set(MUTATIONS.flatMap((m) => reddened(m)));
  for (const c of CLAIMS) if (c.id !== "K1") assert.ok(covered.has(c.id), c.id);
  assert.ok(!covered.has("K1"));
});

test("mutation guard: K1 is defended in depth - removing the bot gate, breached-password check and risk step-up together reddens it", () => {
  const { r, s } = runOf(design({ botGate: false, leakedCheck: false, riskThreshold: 1.01 }));
  assert.ok(failing(world, r, s).includes("K1"));
});

test("mutation guard: refusing everyone passes every security claim, and the friction claims catch it", () => {
  const red = reddened("deny-all");
  for (const c of CLAIMS.filter((x) => x.kind === "security")) assert.ok(!red.includes(c.id), c.id);
  assert.ok(red.includes("K10"));
});
