// The claims the article makes about the design, as named predicates over one run.
// Security claims and friction claims sit side by side on purpose: a policy that
// refuses everyone passes every security claim, and only the friction claims
// notice (see the deny-all guard in tests/mutation.test.ts).

import type { Summary } from "./metrics.ts";
import { design } from "./policy.ts";
import type { RunOutput } from "./simulate.ts";
import type { World } from "./types.ts";

/** The friction budget the design must stay inside. A design target, not a measurement. */
export const FRICTION_BUDGET = {
  /** Second-factor prompts on real customers' logins, as a share of their logins. */
  maxStepUpRatePct: 2.0,
  /** Real customers refused with no route in at all. */
  maxRefusedNoPath: 0,
} as const;

/** Pumping requests that may still produce an SMS, as a share of all pumping requests. */
export const MAX_PUMPED_SHARE = 0.05;

export type ClaimId = "K1" | "K2" | "K3" | "K4" | "K5" | "K6" | "K7" | "K8" | "K9" | "K10" | "K11";

export interface Claim {
  id: ClaimId;
  kind: "security" | "friction" | "operations";
  text: string;
  holds: (w: World, r: RunOutput, s: Summary) => boolean;
}

const strongOf = (w: World): Map<string, string | null> => new Map(w.customers.map((c) => [c.id, c.strong]));

/**
 * Did the owner sign in on their own long-standing device while the attacker's
 * recovery was on hold? Read from the world's events, not from the simulator.
 */
export function ownerSignedInDuringHold(w: World, account: string, from: number, holdMinutes: number): boolean {
  const home = w.customers.find((c) => c.id === account)?.homeDevice;
  return w.events.some((e) => e.kind === "login" && e.actor.kind === "customer" && e.account === account && e.device === home && e.t > from && e.t < from + holdMinutes);
}

export const CLAIMS: readonly Claim[] = [
  {
    id: "K1",
    kind: "security",
    text: "A1 bot-driven stuffing: no attempt opens a session",
    holds: (_w, _r, s) => s.outcomes.A1 !== null && s.outcomes.A1.CONTAINED + s.outcomes.A1.TAKEN_OVER === 0,
  },
  {
    id: "K2",
    kind: "security",
    text: "A1 bot-driven stuffing: no SMS reaches a real customer's phone",
    holds: (_w, r) => r.sms.filter((x) => x.attackCls === "A1").length === 0,
  },
  {
    id: "K3",
    kind: "security",
    text: "A2 human-paced stuffing: no takeover, and every attempt with a known-breached password is blocked",
    holds: (w, _r, s) => {
      if (s.outcomes.A2 === null || s.outcomes.A2.TAKEN_OVER > 0) return false;
      const breached = new Set(w.events.filter((e) => e.kind === "login" && e.actor.kind === "attacker" && e.actor.cls === "A2" && e.signals.leaked).map((e) => (e.actor as { attackId: string }).attackId));
      return [...breached].every((id) => s.perAttack[id] === "BLOCKED");
    },
  },
  {
    id: "K4",
    kind: "security",
    text: "A3 code relay: every account with a passkey is blocked outright",
    holds: (w, _r, s) => {
      const strong = strongOf(w);
      return w.attacks.filter((a) => a.cls === "A3" && strong.get(a.account as string) === "passkey").every((a) => s.perAttack[a.attackId] === "BLOCKED");
    },
  },
  {
    id: "K5",
    kind: "security",
    text: "A3 code relay: no account is taken over",
    holds: (_w, _r, s) => s.outcomes.A3 !== null && s.outcomes.A3.TAKEN_OVER === 0,
  },
  {
    id: "K6",
    kind: "security",
    text: "A4 SIM swap: no account with a passkey or TOTP is taken over",
    holds: (w, _r, s) => {
      const strong = strongOf(w);
      return w.attacks.filter((a) => a.cls === "A4" && strong.get(a.account as string) !== null).every((a) => s.perAttack[a.attackId] !== "TAKEN_OVER");
    },
  },
  {
    id: "K7",
    kind: "security",
    text: "A4 SIM swap: an SMS-only account is taken over only if its owner stayed away for 24 hours",
    holds: (w, _r, s) => {
      const strong = strongOf(w);
      // The window is the DESIGN's hold, fixed here. Reading it from the policy under
      // test made this claim vacuous when the hold was removed (see research notes).
      const hold = design().recoveryHoldHours * 60;
      for (const a of w.attacks.filter((x) => x.cls === "A4" && strong.get(x.account as string) === null)) {
        const req = w.events.find((e) => e.kind === "recovery" && e.actor.kind === "attacker" && e.actor.attackId === a.attackId);
        if (req === undefined) return false;
        const present = ownerSignedInDuringHold(w, a.account as string, req.t, hold);
        if (present && s.perAttack[a.attackId] === "TAKEN_OVER") return false;
      }
      return true;
    },
  },
  {
    id: "K8",
    kind: "operations",
    text: "A5 SMS pumping: fewer than 5% of pumping requests produce an SMS",
    holds: (w, _r, s) => s.sms.pumpedSent < MAX_PUMPED_SHARE * w.attacks.filter((a) => a.cls === "A5").length,
  },
  {
    id: "K9",
    kind: "friction",
    text: "Friction: at most 2% of real customers' logins see a second-factor prompt",
    holds: (_w, _r, s) => s.friction.stepUpRatePct <= FRICTION_BUDGET.maxStepUpRatePct,
  },
  {
    id: "K10",
    kind: "friction",
    text: "Friction: no real customer is refused with no route in",
    holds: (_w, _r, s) => s.friction.refusedNoPath <= FRICTION_BUDGET.maxRefusedNoPath,
  },
  {
    id: "K11",
    kind: "operations",
    text: "Feedback: every second-factor outcome is annotated back to the risk service",
    holds: (_w, _r, s) => s.stepUpsAll > 0 && s.annotations === s.stepUpsAll,
  },
];

export function failing(w: World, r: RunOutput, s: Summary): ClaimId[] {
  return CLAIMS.filter((c) => !c.holds(w, r, s)).map((c) => c.id);
}
