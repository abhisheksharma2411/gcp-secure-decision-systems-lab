# ADR-001: Detect leakage by deleting the future, not by recomputing the answer

## Context

The module claims that its training features are point-in-time correct. That
claim needs a check, and the obvious check is to compute the feature a second
way and compare.

The obvious check is also the one that has failed repeatedly elsewhere in this
programme: when the oracle and the thing it checks share arithmetic, a defect
in the shared part is invisible, because the error and the check agree.

## Options considered

**A. A second aggregate implementation.** Compute each feature twice, once
with the indexed path and once with a naive scan, and require equality.

**B. A recorded witness.** Have the feature builder emit the identifiers of
every event that contributed, and check separately that none of them has a
timestamp at or after the instant.

**C. A property under input truncation.** Build the features from the full
event log, then from the log with everything at or after the instant deleted,
and require the two to be identical.

## Decision

**C, as the leakage oracle, with A kept as a separate check on the aggregate.**
`leaksFuture` in `src/features.ts` is C. `featuresAsOfReference` is A, and case
P02 in the matrix compares them.

## Why

C does not recompute the value. It asserts a property that any correct
point-in-time builder has and no leaking builder can have: *the value must not
depend on data that did not exist yet*. A builder whose window arithmetic is
wrong still passes C, and a builder whose window arithmetic is right still
fails C if it reads the future. The two failures are separated, which is the
whole purpose.

It also does not care how the leak happens. The module models three — `<=`
instead of `<`, a window that closes an hour late, and an aggregate over the
entity's whole history — and the oracle catches all three without knowing what
any of them is. Case P01 runs it over a sample of training rows and goes red
under the `leak-future-window` control.

B was rejected because the witness is produced by the builder. A builder that
reads an event it should not would also fail to list it, if the listing is
derived from the same loop. Making the witness independent of the loop means
writing the loop twice, which is option A wearing a different hat.

## Cost

C is expensive: it rebuilds the event view with a filter on every call, which
is linear in the whole log. It is therefore run on samples — 60 rows in the
matrix case, 200 in the report — rather than on every training row. A real
implementation would hold the truncated view once per instant batch, or push
the check into the query that builds the set.

A is also expensive, and for the same reason it is valuable: the reference
scan is linear in the entire log per call, so it runs on 40 sampled rows. Two
sampled oracles are weaker than two exhaustive ones, and the module says so
rather than implying coverage it does not have.

## Conditions that would change this

If the feature set grew to include an aggregate that is genuinely a function of
the future — a label-derived feature, or a value corrected after the fact —
the truncation invariant would have to be scoped per feature rather than
applied to the whole vector. The right move then is to split the vector, not to
weaken the oracle.
