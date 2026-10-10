# ADR-001: Hold back a fallback reserve rather than falling back on expiry

## Context

Every stage of the decision can overrun. The system is still obliged to emit a
decision before the authorization deadline. The question is when the system
decides to stop trying.

## Options considered

**A. Fall back when the deadline expires.** Run the full path with timeouts
derived from the remaining time. If the deadline passes, emit the fallback.

**B. Hold back a reserve.** Never offer a dependency the last `R` milliseconds
of the budget. When only the reserve remains, stop starting stages and spend
the reserve on taking and emitting the fallback.

## Decision

Option B. `planStage` refuses to start a stage unless what remains exceeds the
reserve, and clips a stage's timeout to the surplus over the reserve when the
nominal allowance will not fit.

## Why

Option A cannot work, and the reason is arithmetic rather than engineering.
Taking the fallback is itself work: a tier lookup, a decision record, a
response. If the system begins that work at the deadline, it finishes after
it. Option A does not produce late fallbacks occasionally; it produces late
fallbacks *every time it is used*, which is precisely the set of requests the
fallback exists for.

The sweep in `results/report.md` measures the gap. With the reserve at zero,
25 of 2,000 decisions miss the deadline. With the reserve at 4 ms — the cost
of the fallback in this model — none do, and the price is 4 additional
degraded decisions out of 2,000.

## Cost

The reserve is taken from the stages, so a system with a reserve runs the full
path slightly less often. The sweep quantifies this and the curve is flat:
between a 4 ms reserve and a 30 ms reserve, deadline misses stay at zero while
degraded decisions rise from 281 to 313. **The reserve should be set to the
measured cost of the fallback path and not padded**, because padding buys
nothing and is paid for in decision quality.

A second cost is less obvious. A reserve that is larger than the fallback cost
but smaller than a stage's nominal allowance causes clipping, and a clipped
call can time out where an unclipped one would have returned. The sweep is
not monotonic at the bottom for this reason: a 2 ms reserve produces *more*
misses than a 0 ms reserve, because it changes which calls get clipped without
being large enough to pay for the fallback. A reserve below the fallback cost
is not a conservative setting; it is the worst setting available.

## Conditions that would change this

If the fallback path became expensive — a write to a durable store, a call to a
rules service — the reserve would have to grow with it, and the stage budgets
would have to shrink. At some point the honest conclusion is that the deadline
is too short for the design rather than that the reserve is too small.
