# deadline-aware-fraud-decision

One online fraud decision, one deadline, and the arithmetic in between.

Companion lab for Article 8, *Fraud Decisions Under 100 ms*.

```bash
make verify
```

No cloud project, no credentials, no network, no runtime dependencies. Node 22+
runs the TypeScript directly.

## The invariant

> Every authorization receives a decision before its deadline, using an
> identified model and feature state or an explicit risk-based fallback.
> Silent timeout is not a decision policy.

Fifteen scenario cases assert it individually and a 2,000-transaction workload
asserts it in aggregate.

## What is here

| file | holds |
|---|---|
| `src/budget.ts` | deadline arithmetic: remaining time, clipping, the reserve |
| `src/featurestore.ts` | row-key design, node placement, hot reads, cold start |
| `src/model.ts` | a deterministic scorer with two versions |
| `src/policy.ts` | thresholds, exposure tiers, the fallback table, freshness |
| `src/decide.ts` | the orchestrator and the five deliberate defects |
| `src/scenarios.ts` | the scenario matrix, written as data |
| `src/workload.ts` | the synthetic population and its latency assumptions |

## The decision envelope

Every decision produces one, whether it took the full path or not:

```
$ node scripts/trace.ts --case C15

case C15: policy overruns after the score is already in hand
transaction C15-txn   tier HIGH_EXPOSURE

network event        +  0 ms
received             + 12 ms   (event lag 12 ms)
FEATURES             + 12 ms -> + 20 ms  spent 8 of 25 allowed   OK
INFERENCE            + 20 ms -> + 40 ms  spent 20 of 40 allowed   OK
POLICY               + 40 ms -> + 45 ms  spent 5 of 5 allowed   TIMEOUT
decision emitted     + 49 ms   deadline +100 ms

decision   DECLINE  (FALLBACK_POLICY_INCOMPLETE, FALLBACK path)
deadline   met with 51 ms remaining
score      0.2315
features   fs-2026.09  age 820 ms at use
model      velocity-logistic 1.3.0
policy     2026.10.1
degraded   POLICY_TIMED_OUT
```

That transaction scored 0.2315, which the full path would have approved. It was
declined, because the fallback for its exposure tier is to decline and policy
never ran. Both facts are in the envelope. An envelope that recorded only
`DECLINE` would be indistinguishable from a model that said so.

`node scripts/trace.ts --list` shows every case.

## Results

`make report` writes `results/report.md` and `results/decisions.json`. Both are
byte-identical on re-run, and `make determinism` fails the build if they are
not. Every number in them is a **simulated result** from the assumptions in
`src/workload.ts`.

Three of them are worth coming for:

- End-to-end p99 is 94 ms against an inference p99 of 24 ms — and the inference
  statistic is computed over 1,716 samples rather than 2,000, because a call
  that overran its allowance was cancelled and contributed no measurement.
- Changing the row key from `entity#window` to `window#entity` does not cause a
  single deadline miss. It raises decisions made without a model from 290 to
  732.
- A fallback reserve of 4 ms removes all 25 deadline misses. A reserve of 30 ms
  removes no more and costs 32 additional degraded decisions.

## Negative controls

Five mechanisms, each removed in turn, each required to turn specific named
cases red and no others:

| mechanism removed | cases that turn red |
|---|---|
| `no-fallback-reserve` | C09, C10 |
| `fixed-stage-timeouts` | C09, C10 |
| `no-staleness-check` | C06 |
| `global-fail-open` | C05, C06, C07, C08, C09, C11, C12, C15 |
| `impute-missing-features` | C04, C05 |

A control that reddens the whole matrix is rejected, a control that reddens
nothing fails, and a control that breaks the healthy path (C01) fails. One
further test deliberately corrupts a case's expectation and requires the
harness to notice, so that the assertions above cannot be vacuous.

## Honesty

`docs/MODEL.md` lists every way this departs from the real services. The short
version: there is no concurrency, Pub/Sub and Dataflow are compressed into a
single lag number, the scorer is untrained and has no accuracy, and **"under
100 ms" is a budget this module enforces, not a Google Cloud measurement**.

## Commands

```
make verify        everything below, in order
make test          58 tests
make typecheck     strict TypeScript (needs: npm install)
make report        every experiment -> results/
make determinism   re-run the report and require identical output
make trace         print one decision envelope
make secret-scan   credential and card-number scan
```
