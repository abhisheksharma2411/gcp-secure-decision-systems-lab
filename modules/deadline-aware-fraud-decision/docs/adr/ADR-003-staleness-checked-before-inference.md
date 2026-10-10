# ADR-003: Check feature freshness before spending the inference budget

## Context

A feature row can arrive inside its allowance and still be too old to act on.
The freshness check could run at any point between the read and the decision.

## Options considered

**A. Check after inference**, alongside the other policy logic. Conceptually
tidy: all policy in one place.

**B. Check immediately after the read**, before the inference stage is planned.

**C. Do not check.** Score whatever arrives.

## Decision

Option B.

## Why

Option A spends the inference budget — the largest stage, 40 ms of a 100 ms
deadline — producing a score that policy is then not permitted to use. That
time comes out of the same budget the fallback needs. The decision is already
determined at the moment the read returns; deferring it buys nothing and costs
the most expensive stage in the budget.

Option C is the one that happens by accident, and it is modelled as the
`no-staleness-check` control. Removing the check moved 132 of 2,000 decisions,
77 of them toward approval against 55 toward decline. The asymmetry is not
noise and it is not a property of this particular workload. Velocity features
count events in a trailing window. A stale row has not yet counted the most
recent events, so **every stale velocity feature understates velocity, and
understated velocity always scores as safer than the truth.** A system that
uses stale features is not adding random error; it is adding error that points
one way, toward approving the entities that are currently most active.

## Cost

The check converts a usable-but-old score into a fallback, so it raises the
fallback rate: 203 fallbacks without the check, 290 with it. Those 87 extra
degraded decisions are the price of not acting on evidence that is biased in a
known direction.

The threshold itself is a guess. Five seconds is the value in
`DEFAULT_POLICY`, and nothing in this module justifies five rather than two or
fifteen. The right value depends on the window the streaming job aggregates
over and on how fast the attack being defended against moves, neither of which
the module measures.

## Conditions that would change this

If the feature set were split into fast-moving and slow-moving groups, a
single staleness threshold would be wrong: a daily aggregate that is nine
seconds old is fine, and a one-minute velocity counter that is nine seconds old
is not. Per-feature-group thresholds would be the next version of this, and the
`FeatureMonitor` resources in the current Feature Store support exactly that
split in the monitoring direction.
