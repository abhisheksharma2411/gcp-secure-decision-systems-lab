// Rules, which exist because a model cannot be changed in an afternoon.
//
// A rule is not a worse model. It is a different instrument: it encodes a
// decision somebody is accountable for, it can be read by a person who does
// not know what a logit is, and it can be turned on at 02:00 during an attack
// the training data has never seen. The cost is that rules accumulate, and a
// rule nobody remembers adding is indistinguishable from a bug.
//
// Every rule therefore belongs to a versioned policy, and the version appears
// in the evidence envelope of every decision it touched.

import type { FeatureName, Rule, RuleId, RulePolicy } from "./types.ts";

export interface RuleInput {
  readonly values: Readonly<Record<FeatureName, number>>;
  readonly amountMinor: number;
}

const PREDICATES: Record<RuleId, (i: RuleInput) => boolean> = {
  R1_DEVICE_SPREAD: (i) => i.values.distinctDevices24h >= 3,
  R2_AMOUNT_SPIKE: (i) => i.values.amountRatio7d >= 3 && i.values.txnCount1h >= 3,
  R3_MERCHANT_SPRAY: (i) => i.values.distinctMerchants24h >= 5 && i.values.txnCount24h >= 6,
};

export const RULES_2026_10_1: RulePolicy = {
  version: "rules-2026.10.1",
  rules: [
    {
      id: "R1_DEVICE_SPREAD",
      effect: "DECLINE",
      description: "three or more distinct devices on one entity within a day",
    },
    {
      id: "R2_AMOUNT_SPIKE",
      effect: "REVIEW",
      description: "hourly mean at least three times the weekly mean, over at least three transactions",
    },
  ],
};

/** The same policy with one rule added. Used to show a rule change in evidence. */
export const RULES_2026_10_2: RulePolicy = {
  version: "rules-2026.10.2",
  rules: [
    ...RULES_2026_10_1.rules,
    {
      id: "R3_MERCHANT_SPRAY",
      effect: "DECLINE",
      description: "five or more distinct merchants and six or more transactions within a day",
    },
  ],
};

export interface RuleOutcome {
  readonly fired: readonly RuleId[];
  readonly strongest: "DECLINE" | "REVIEW" | null;
}

export function evaluateRules(policy: RulePolicy, input: RuleInput): RuleOutcome {
  const fired: RuleId[] = [];
  let decline = false;
  let review = false;
  for (const r of policy.rules) {
    if (!PREDICATES[r.id](input)) continue;
    fired.push(r.id);
    if (r.effect === "DECLINE") decline = true;
    else review = true;
  }
  return { fired, strongest: decline ? "DECLINE" : review ? "REVIEW" : null };
}

export function ruleById(policy: RulePolicy, id: RuleId): Rule | undefined {
  return policy.rules.find((r) => r.id === id);
}
