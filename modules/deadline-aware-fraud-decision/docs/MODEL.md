# What this model is not

This module is a local simulator. It makes no network calls, creates no cloud
resources, and has never been run against Pub/Sub, Dataflow, Bigtable, or a
managed model endpoint. Everything below is a way in which it departs from the
real services whose names appear in the article. The list is deliberately
unflattering; a reader who takes a number from `results/` without reading this
file will take away something false.

## The numbers

**Every latency figure in `results/` is produced by a seeded pseudo-random
generator from profiles written by hand in `src/workload.ts`.** They are not
measurements of Google Cloud. They were chosen to put the deadline machinery
under enough pressure to exercise every branch, and nothing more. The specific
assumptions:

| dependency | base | jitter | tail probability | tail |
|---|---:|---:|---:|---:|
| online feature read | 4 ms | 0–4 ms | 2% | 30–55 ms |
| model inference | 14 ms | 0–10 ms | 3% | 45–85 ms |
| policy evaluation | 1 ms | 0–2 ms | 0.5% | 6–10 ms |
| event transport lag | 6 ms | 0–8 ms | 3% | 45–85 ms |

A real system's distributions are not two uniform regimes, are not independent
across requests, and are not stationary.

**The 100 ms budget is a design target in this module, not a measured result.**
The module demonstrates that *a decision is always emitted inside a budget it
is given*. It does not demonstrate that a Google Cloud deployment of this shape
would meet a 100 ms budget, and nothing here should be read as evidence that it
would.

## Concurrency

**There is none.** Transactions are decided one after another in a loop. The
consequences:

- Queueing delay inside a dependency is modelled only as the tail of its
  profile. In a real endpoint the tail *grows with its own queue*, so a slow
  period is self-reinforcing in a way this cannot reproduce.
- There is no connection pool, no head-of-line blocking, no thread starvation,
  and no backpressure.
- The "hot node" determination counts reads over the whole run rather than over
  a sliding window, so it is a model of sustained skew, not of a burst.
- Nothing retries. A real client would retry a failed feature read, and the
  retry would compete for the same budget.

## Bigtable

The store model keeps three behaviours and discards the rest.

- **Kept:** that the serving node is a function of the row key's leading
  segment, so a time-prefixed key concentrates a window's reads; that a node
  serving more than its share is slower; that a read after idleness is slower.
- **Discarded:** tablet splitting and rebalancing, which would eventually
  relieve a hotspot in a real cluster and does not here; replication; app
  profiles; garbage collection; cell versioning; filters; the difference
  between a point read and a scan; the 4 KB row-key limit; storage utilisation
  effects; and every actual latency figure.
- The hot-node penalty is a flat multiplier of 4 applied above a threshold of
  1.5× the even share. Both numbers are invented.

## Pub/Sub and Dataflow

**Neither is modelled at all.** Their effect on this module is compressed into
one number per transaction: `receivedAtMs - eventTimeMs`, drawn from the lag
profile, and one number per feature row: `asOfMs`. Specifically absent:

- at-least-once delivery, redelivery, and acknowledgement deadlines;
- message ordering and ordering keys;
- watermarks, windowing, triggers, and late data — a real streaming job decides
  when a window's aggregate is complete, and that decision is the origin of the
  freshness this module simply asserts;
- publish-side duplicates;
- the pipeline's own backlog, which is the usual real cause of a lag spike.

A stale feature row here is stale because the fixture says so. In a real
system it is stale because something upstream is behind, and the same upstream
problem would make many rows stale at once — a correlation this module does not
reproduce.

## The model endpoint

- The scorer is a three-term logistic with hand-written weights. **It is not
  trained, it has no accuracy, and no precision, recall, or calibration claim
  is made for it anywhere.** It exists to turn features into a reproducible
  number.
- Inference is synchronous and single-request. No batching, no autoscaling, no
  traffic split between model versions, no shadow deployment.
- "Cold start" is a fixed number of milliseconds added to the first call. A
  real cold start depends on container image size, model load time, and
  accelerator attachment, and it affects a *fraction of requests during a
  scaling event* rather than exactly one.
- Model version change is modelled as a different weight vector. Real version
  changes also change the feature contract, and this module does not model a
  version mismatch between the feature set and the model that expects it.

## The deadline

- Time is an integer parameter threaded through every function. There is no
  clock skew, no monotonic-versus-wall-clock distinction, and no network time
  between the decision service and its dependencies beyond what the profiles
  include.
- A timed-out stage is charged exactly its allowance. In reality a cancelled
  RPC releases at an unpredictable moment, and the server may continue working
  after the client has given up — as gRPC's own guidance points out.
- `fallbackCostMs` is a constant 4 ms. A real fallback path writes a decision
  somewhere, and that write can itself be slow.

## Policy and fallback

- The fallback table is three rows keyed on amount. A real policy would
  consider merchant category, geography, issuer, card presence, prior
  disposition, and regulatory constraints, and some of those are available in
  the authorization message.
- Thresholds are fixed constants. There is no shadow mode, no
  champion/challenger, and no threshold-change history. Those belong to the
  fraud-platform article, not this one.
- There is no feedback loop: no chargebacks, no labels, no investigator
  disposition, and therefore no way for the module to know whether any of its
  decisions were correct. **It measures whether a decision was reached in
  time and with what evidence. It cannot measure whether the decision was
  right, and it never claims to.**

## Privacy

The synthetic entities are opaque identifiers (`e-0`, `e-1`, …) with integer
counts. No cardholder data, no personal data, and no real identifiers exist
anywhere in the module. The secret scan in `scripts/secret-scan.py` refuses to
ship a Luhn-valid card-length digit string, and it passes. This also means the
module demonstrates nothing about de-identification, tokenization, or access
control, because it never holds anything that would need them.
