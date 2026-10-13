# What this model is not

This module is a local simulator. It makes no network calls, creates no cloud
resources, and has never been run against Pub/Sub, Dataflow, Bigtable,
BigQuery, or a managed training or serving service. Everything below is a way
in which it departs from the real systems whose names appear in the article.
The list is deliberately unflattering. A reader who takes a number out of
`results/` without reading this file will take away something false.

## The world is invented, and the fraud in it is invented too

`src/generate.ts` produces 1,200 entities over 84 days from a seeded
generator. Every constant in it is a choice:

| assumption | value | why it is not a measurement |
|---|---|---|
| transactions per entity per day | 0.3 to 3.0, uniform | real spending is bursty, weekly, seasonal and correlated across entities |
| share of entities ever compromised | 10% | far above any real portfolio; chosen so that the training window contains enough positives to fit six weights |
| fraud share of all transactions | about 0.9% | Dal Pozzolo and colleagues report about 0.2% on a real stream. This module is four times more fraudulent than that, for sample size |
| attack shapes | two: a card-testing burst and an account takeover | real attacks are many, adaptive, and change in response to the defence |
| share of frauds disputed by the cardholder | 75% | invented |
| dispute delay | long-tailed, median 14 days | the shape is a convenience, not a fitted distribution |
| genuine-by-default timeout | 45 days | a policy constant chosen to be shorter than a real one so the simulation fits in 84 days |
| investigation turnaround | 4 hours, flat | real turnaround varies with queue depth, staffing and case difficulty |
| investigator eligibility | amount at or above 60,000 minor units, 35% of those | a crude stand-in for a triage policy |
| late-arriving entities | 6%, first seen after day 58 | invented |

**The attacker does not react.** Compromise instants, burst sizes and device
identifiers are drawn before any decision is made. A real adversary observes
which transactions are declined and changes behaviour, which is the single
largest reason a fraud model's measured performance decays. Nothing here can
reproduce that.

## The labels

The label model is the part of this module with the strongest claim to being
useful, and it is still a model.

- **Three sources, one timer.** Investigator dispositions, cardholder disputes
  and a timeout. The timeout is not an observation, and when it fires on a
  fraud nobody reported, the label is wrong. The module counts those.
- **There is no censoring.** The generator assigns a label to every
  transaction, including the ones the platform declined. In reality a declined
  transaction never completes, so no cardholder ever disputes it and its
  outcome is **unobservable**. This module therefore overstates how much of its
  own performance could be measured at all. The `count-declined-as-genuine`
  control shows the direction of the error that results from resolving that
  absence the easy way; it does not fix the underlying optimism.
- **Dispute timing does not depend on anything.** Real dispute delay depends on
  statement cycles, the cardholder's habits, the amount, and the channel.

## The feature store

`src/onlinestore.ts` keeps three behaviours and discards the rest.

- **Kept:** that a materialised row describes an instant earlier than the one
  it is published at; that the gap grows with the key's event volume; that a
  pipeline can stop advancing and keep serving.
- **Discarded:** replication, regional placement, tablet splitting, cache
  behaviour, the cost of a read, backfill, schema evolution, and every actual
  latency figure. There is no Bigtable here, and the row-key question Article 8
  measures is not modelled at all.
- **The lag model is linear in the trailing day's event count.** Real refresh
  cost is not linear, and a real pipeline's lag is shared across keys in a
  shard rather than attributed to one. The number that controls it,
  `lagMsPerEvent`, is 45,000 because that produced a freshness distribution
  wide enough to exercise the staleness branch. The sweep in `results/` varies
  it precisely so the reader can see how much of the result is that constant.

## The model

A six-feature logistic regression trained by full-batch gradient descent with a
fixed learning rate, a fixed iteration count, L2 regularisation and a positive
class weight of 24.

- **It is not tuned.** No cross-validation, no hyperparameter search, no
  calibration, no threshold optimisation. The bands in `src/policy.ts` were
  chosen by hand.
- **Precision and recall in `results/` are a property of this synthetic
  population.** They say nothing about what any model would achieve on real
  transactions, and they must not be quoted as though they did.
- **Six features is not a fraud model.** A real one has hundreds, including
  graph, device, geography and merchant signals this module does not have.
- **There is no fairness evaluation.** The model has no demographic input and
  no proxy introduced deliberately. That is a statement about the input list
  and nothing more; it is not a fairness claim, and this module provides no
  method for making one.

## Scale, concurrency and latency

- **There is no concurrency.** Transactions are decided in a loop. No queueing,
  no connection pool, no backpressure, no retries.
- **The latency figures are stage costs drawn from constants in
  `src/latency.ts`.** They exist for one purpose: to keep complete decision
  latency and model inference latency visibly separate in the report. They are
  not measurements, and the deadline argument they gesture at belongs to
  Article 8's module, which models it properly.
- **The event view is held in memory and rebuilt whole.** The truncation oracle
  rebuilds it per call, which is why it runs on samples rather than on every
  row. At real volumes neither is possible as written.

## Failures are independent

Staleness, missing rows and late entities are drawn independently. Real
degradation is correlated: a pipeline falls behind all at once, so staleness
arrives in batches, the fallback rate spikes, and the review queue saturates in
the same minutes. The `frozenAfterMs` run is the only correlated failure here,
and it is a step function rather than a recovery curve.

## What the numbers are for

Every table in `results/` is reproducible with `make report` and is
byte-identical across runs. That makes them checkable, not true. They support
statements of the form *this mechanism changes this quantity in this
direction*. They do not support statements of the form *a fraud platform on
Google Cloud achieves this*.
