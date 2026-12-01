# monitoring-coverage-proof

Companion lab for **Article 26 — Prove Every Transaction Was Monitored**
(*Real Fintech Problems on Google Cloud*).

A transaction-monitoring system can be accurate on what it sees and never see
most of the traffic. This module treats **coverage** as its own invariant,
separate from detection quality, and checks it the hard way: against the core
ledger, per business day, per source, per ledger transaction code.

```
make verify    # strict typecheck, 73 tests, report, determinism, secret scan
make report    # regenerate results/results.json and results/report.md
```

No cloud project, no credentials, no network. Synthetic data only.

## The invariant

For every closed business day and every (source, ledger code) the ledger booked:

- the code has an inventory entry, either **monitored by named rules** or
  **exempt** with a reason, an approver and an expiry date; and
- for monitored codes, **ledger = distinct ingested = screened by a named rule**.

Anything else is a finding: `UNMAPPED_CODE`, `INGEST_SHORTFALL`,
`DUPLICATE_INGEST`, `SCREEN_SHORTFALL`, `EXEMPTION_EXPIRED`. A day still inside
its grace period reads `PENDING`, never `GAP`.

## What the experiment shows

Eight planted gaps, each starting on 2027-03-15 in a synthetic month:

| id | gap |
|---|---|
| G1 | a new ledger code with no mapping into monitoring |
| G2 | the check-deposit feed stops |
| G3 | a rule's amount floor is raised, so its rows land but are not evaluated |
| G4 | one ACH code loses rows while another is replayed, so totals still agree |
| G5 | the card feed stops (the loud one) |
| G6 | the wire rule is paused |
| G7 | the ACH rule is rescoped to international only, keeping its name |
| E1 | an exemption expires and nobody renews or removes it |

Planted gaps caught, of eight (*Simulated result*, `results/report.md`):

| detector | caught |
|---|---:|
| alert volume (mean ± 3 sd) | 2 |
| total-row floor (85% of baseline) | 1 |
| metric absence (per code) | 2 |
| per-source row counts | 3 |
| **coverage check (this module)** | **8** |

Alert volume catches G5 and G7 because those two remove a large share of the
alerts. It misses the six that remove few.

## How the checks are checked

- **Harness guards** (`tests/harness.test.ts`) prove each fault really changes
  what reaches the monitoring store.
- **Negative controls** (`tests/controls.test.ts`) assert which gaps each
  ordinary detector misses, and which it catches.
- **Mutations** (`tests/mutation.test.ts`) remove one part of the check at a
  time and require specific named scenarios to go red. A guard rejects any
  mutation that reddens the clean month or every gap.
- **Independent oracle** (`src/oracle.ts`) walks every transaction by id and must
  flag the same (day, code) pairs as the count-based check. It shares no helper
  with it.

## Layout

```
src/world.ts        synthetic ledger (seeded, deterministic)
src/pipeline.ts     feeds, normaliser, rules - and the three places rows vanish
src/inventory.ts    the written claim: each (source, code) monitored or exempt
src/coverage.ts     the coverage check
src/detectors.ts    negative controls: alert volume, row floor, absence, per-source
src/oracle.ts       per-transaction oracle, independent of coverage.ts
src/amlinput.ts     completeness of an AML-AI-shaped Transaction export
src/scenarios.ts    the catalogue and its hand-written expectations
docs/MODEL.md       every departure from real Google Cloud behaviour
docs/adr/           three contested decisions
```

## What it does not do

It does not model AML AI, does not detect money laundering, and does not run
on Google Cloud. See `docs/MODEL.md`.
