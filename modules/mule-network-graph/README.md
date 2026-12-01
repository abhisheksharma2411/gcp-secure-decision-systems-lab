# mule-network-graph

Companion lab for **Article 27 — Finding Money Mule Networks with Spanner Graph**
(*Real Fintech Problems on Google Cloud*).

A receiving firm holds some of the accounts that scam money passes through. This
module asks whether that firm can find them with five small graph questions
around each account, what it gets wrong, and how much victim money is still
there when the answer arrives online, hourly or nightly.

```bash
make verify     # typecheck, 52 tests, report, determinism, query-file markers, secret scan
```

No cloud project, no credentials, no network. Synthetic data only: no real
account, person, bank or payment appears anywhere. Every figure is a
**simulated result**, reproducible with `make report`.

## What is in it

| Path | What it does |
|---|---|
| `src/world.ts` | A seeded world: one receiving firm (R), everyone else (X), 2,000 ordinary customers, seven kinds of legitimate look-alike (landlords, letting agents, merchants, shufflers, organisers, payroll, families on a shared tablet) and sixteen planted mule rings of five shapes |
| `src/graph.ts` | The graph a firm can see: its own payments only (*firm* view) or everyone's (*consortium* view); edges kept with their source and their destination, as Spanner Graph's schema guidance recommends |
| `src/signals.ts` | Five account-local queries — pass-through, new-payer fan-in, time-ordered chain, fan-out to new payees, shared device — and the score that combines them |
| `src/detect.ts` | When the queries run: on each payment (*online*), each hour, or each midnight |
| `src/money.ts` | Victim money still in the ring's accounts at the firm, or still to arrive, when the ring is first flagged |
| `src/cluster.ts` | Review cases: connected components over flagged accounts |
| `src/baselines.ts` | Three simpler rules used as negative controls |
| `src/oracle.ts` | Independent re-implementations of pass-through and chain, sharing no helper |
| `queries/` | The DDL and GQL the design would use. **Never executed**; each file says so on its first line |
| `docs/MODEL.md` | Every way this departs from Google Cloud and from real fraud. Read it before quoting a number |
| `docs/adr/` | Three contested decisions, including the one that failed first |

## Headline results (seed 27, simulated)

- Firm view, online: 32 of 43 mule accounts flagged, 5 legitimate accounts
  flagged (precision 0.865, recall 0.744); 12 of 16 rings found.
- Both slow rings are missed by design; the consortium view finds 5 more mule
  accounts than the firm view.
- Victim money still actionable at the first flag: 67.45% online, 67.27% hourly,
  45.58% nightly. With mules that move money within 1-15 minutes, hourly falls to
  61.89% while online stays at 67.38%.
- Three single-account rules reach at most 0.216 precision on the same world.

The precision figures rest on a mule prevalence of 1.7%, which is far above any
real rate; see `docs/MODEL.md` item 1.
