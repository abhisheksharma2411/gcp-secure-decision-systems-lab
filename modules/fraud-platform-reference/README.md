# fraud-platform-reference

A fraud detection platform end to end, small enough to read: ingestion, a
point-in-time feature builder, an online store that is always slightly behind,
a delayed-label model, rules, policy, investigation, drift and freshness
reporting, and a decision envelope that replays.

Companion module for Article 15, *How to Build a Real-Time Fraud Detection
Platform on Google Cloud*.

**No cloud project, no credentials, no network.** Everything runs locally and
deterministically. Every number in `results/` is reproducible with one command,
and `docs/MODEL.md` lists every way the simulation departs from the real
services whose names appear in the article.

## Run it

```bash
make verify     # typecheck, 62 tests, experiments, determinism gate, secret scan
make report     # regenerate results/platform.json and results/report.md
make replay     # print one decision envelope and replay it
```

Node 22.18 or later. The module runs TypeScript directly through Node's type
stripping and has **zero runtime dependencies**; `typescript` and
`@types/node` are development dependencies used only by `make typecheck`.

## The invariant

> Every decision is reproducible from a versioned event view, feature set,
> model, rule policy and decision policy. Delayed labels change future
> behaviour without rewriting the historical decision.

## What is in here

| file | what it owns |
|---|---|
| `src/generate.ts` | the synthetic world, and the three ways a label arrives |
| `src/features.ts` | the point-in-time boundary, two independent builders, and the leakage oracle |
| `src/onlinestore.ts` | a materialised row that describes an earlier instant than the one it is published at |
| `src/training.ts` | the training set, the label cutoff, and the alignment choice |
| `src/model.ts` | a six-feature logistic regression trained by gradient descent |
| `src/rules.ts` | versioned rules that may only make a decision stricter |
| `src/policy.ts` | score bands, the staleness limit, and the fallback |
| `src/decide.ts` | one decision and its evidence envelope |
| `src/evaluate.ts` | measurement that refuses to use a label it did not have |
| `src/parity.ts` | row-level online/offline comparison, and the distribution statistic beside it |
| `src/cases.ts` | investigation: minimised case records and finite capacity |
| `src/registry.ts` | version resolution, and a refusal to redefine a version |
| `src/replay.ts` | reproducing a past decision, and asking what a newer policy would do |
| `src/scenarios.ts` | the sixteen-case property matrix |
| `src/pipeline.ts` | the whole path, plus the six named mutations |

## The three checks worth knowing about

**The leakage oracle does not recompute the answer.** `leaksFuture` deletes
every event at or after the instant a value claims to describe and rebuilds. A
value that moves was reading the future. A builder with broken arithmetic still
passes; a builder with correct arithmetic that reads the future still fails.
See `docs/adr/ADR-001`.

**The aggregate has a second implementation.** `featuresAsOf` uses sorted
per-entity arrays, binary search and prefix sums. `featuresAsOfReference` makes
one linear pass over the unsorted log with explicit comparisons. They share no
arithmetic, and case P02 compares them.

**The confusion matrix is checked against a table written out by hand.**
`tests/evaluation.test.ts` asserts six labelled decisions against counts
computed on paper, so a change to the counting code cannot quietly redefine
what precision means.

## Negative controls

`make verify` removes each mechanism in turn and requires a named set of cases
to go red:

| mechanism removed | cases that must fail |
|---|---|
| `leak-future-window` | P01, P04, P12 |
| `ignore-label-delay` | P03 |
| `investigator-labels-only` | P12, P13 |
| `count-declined-as-genuine` | P12 |
| `rules-may-weaken` | P10 |
| `envelope-omits-feature-asof` | P05, P08, P09 |

A seventh test asserts that no control reddens the whole matrix, an eighth that
none touches the independent-oracle case, and a ninth deliberately breaks a
case to prove the harness can report a failure at all.

## Results

`make report` writes `results/report.md` and `results/platform.json`, which are
byte-identical across runs. The determinism gate in `make verify` enforces that
by running the report twice and comparing.

**Simulated result** labels every figure. They are reproducible, not true. Read
`docs/MODEL.md` before quoting any of them.

## Safety

Synthetic data only. No real card data, no personal data, no employer material,
no secrets, no cloud resources, and nothing to clean up. `make secret-scan`
runs a credential scan over every file in the module. The maximum cloud test
budget is zero, because there is no cloud deployment path in this module at
all.

## Limitations

`docs/MODEL.md` is the full list and it is long. The four that matter most:

1. The attacker does not react to being declined.
2. A declined transaction's real outcome is unobservable, and the generator
   pretends otherwise.
3. There is no concurrency, so the latency figures are stage costs rather than
   measurements.
4. Failures are independent here and correlated in reality.
