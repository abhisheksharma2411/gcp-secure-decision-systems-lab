# ADR-002: Align training rows to the event, and measure what that costs

## Context

A training row's features describe some past instant. There are two defensible
choices of which one, and they are not equivalent.

- **Event time.** The instant the transaction arrived. This is what every
  textbook description of a point-in-time join means.
- **Served instant.** The instant the online store's row actually described
  when the decision was taken, which is earlier by the publication lag.

Both are point-in-time correct: neither reads the future. They differ in
whether the training set matches *the event* or *the serving path*.

## Options considered

**A. Event time.** Build each row at the transaction's own timestamp.

**B. Served instant.** Replay the online store's as-of selection for the same
key and timestamp, and build the row at the instant it returns.

**C. Train on the logged values themselves.** Keep what was served, and use it
directly, with no offline computation at all.

## Decision

**A is the shipped default; B is implemented, measured, and reported beside
it.** `PipelineConfig.alignment` selects between them and
`src/parity.ts` measures the gap.

## Why

A is the property that is defensible on its own terms. A row built at the
event's own instant is a statement about the world as it stood when the
decision was needed, and it stays true if the serving topology changes, if the
refresh interval changes, or if the online store is replaced. B's rows are only
meaningful relative to one deployment's publication lag, and they inherit every
one of its quirks: change the refresh interval and the training set changes
with it, for reasons that have nothing to do with fraud.

What A costs is parity, and the cost is measured rather than argued. Over
13,868 decisions, replaying the offline builder at event time disagrees with
the value that was served on **2.75%** of rows, and the disagreement has a
direction: `amountSum1hMinor` is on average 20 minor units lower offline than
online, because the two windows cover different hours rather than one
containing the other. B's mismatch rate is **0** by construction.

Both models were trained and both sets of decisions were measured. On this
population the choice barely moves the outcome — recall 0.741 under A against
0.724 under B — which is itself the finding worth reporting: the alignment
question matters because of what it does to the *evidence*, not because of what
it does to this model's score.

C was rejected for the platform, though it is what the parity measurement
itself does. Training only on logged served values means the training set can
never be rebuilt for a period before logging was turned on, can never include a
feature that was not served, and silently inherits every serving bug as
ground truth. It is a measurement technique, not a training strategy.

## Cost

Shipping A means the module must keep a parity report and look at it, because
the skew it accepts is real and is not visible in any aggregate statistic. The
report shows a per-row mismatch of 2.75% registering as a distribution distance
of 0.0188, which is below any threshold anyone would alert on.

## Conditions that would change this

If the publication lag were large relative to the feature windows — minutes
against a one-minute window rather than minutes against an hour — A's rows
would describe a materially different world from the one serving sees, and B
would become the better default. The deciding quantity is the ratio of lag to
window, and it belongs in the model card.
