# ADR-002: Key the fallback on exposure alone

## Context

When the full path does not complete, the system must still decide. Something
has to determine what the fallback decides.

## Options considered

**A. One global default.** Approve everything, or decline everything.

**B. Key on the amount.** Three exposure tiers; approve the smallest, review
the middle, decline the largest.

**C. Key on whatever is available.** Use the feature row if it arrived, the
score if it exists, the entity's recent history if it is cached, and fall back
to the amount only when nothing else is present.

## Decision

Option B. `riskTier` is a function of `txn.amountMinor` and the policy's two
band boundaries, and of nothing else.

## Why

Option A is a standing bet that one kind of error is always cheaper than the
other. The `global-fail-open` control measures that bet: approving everything
moved 209 of 2,000 decisions, every one of them toward approval, and all 209
were transactions the tiered policy declined or sent to review. Fail-closed is
the mirror image, and it refuses good customers during exactly the incidents
when the business can least afford it.

Option C is the attractive one and it is wrong for a reason worth stating
plainly: **every input it would consult is an input that may be unavailable,
and the fallback runs precisely when inputs are unavailable.** A fallback
policy that reads the feature store fails when the feature store is the
problem. The amount arrived inside the authorization message. It is the only
input that is present on every path by construction.

The three tiers also give the middle band somewhere to go. `REVIEW` is not a
decision deferred, it is a decision to spend money on friction instead of on
either error, and it is available only because the tier is known.

## Cost

Exposure is a crude proxy for risk. A small-value card-testing probe is
exactly the attack this fallback approves, and the module cannot detect it
because detecting it requires the velocity features that were unavailable. The
honest statement is that fail-open on low exposure converts a correctness
problem into a bounded-loss problem, and bounds the loss per transaction
rather than per campaign.

The band boundaries are policy, not engineering. They belong to whoever owns
the fraud loss, and they are a configuration value with a version in the
envelope so that a change to them is visible in the record of any decision
taken afterwards.

## Conditions that would change this

If a second always-present signal existed — one carried in the authorization
message itself rather than fetched — it would belong in the tier function.
Card-present versus card-not-present is the obvious candidate.
