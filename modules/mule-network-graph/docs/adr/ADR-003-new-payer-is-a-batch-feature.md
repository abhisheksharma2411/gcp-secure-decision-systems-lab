# ADR-003: "Has this payer paid this payee before?" is a batch feature, read online

## Status

Accepted.

## Context

Fan-in and fan-out only mean something if the counterparties are new. A
landlord paid by eight tenants, a letting agent paid by thirty, and payroll paid
out to twelve staff all have high fan-in or fan-out with payers or payees they
have dealt with for months. The mutation `no-new-counterparty` counts every
counterparty and flags 9 letting agents and 5 payroll employers (false positives
5 -> 18; precision 0.865 -> 0.640).

## Decision

A `KnownPair` table of payer/payee pairs seen in the last twelve months is
computed in BigQuery from payment history and written to Spanner with `EXPORT
DATA` (reverse ETL). The payment service sets `first_time_pair` on each new
transfer by a point read of that table, so the online queries filter on an edge
property and never scan history.

## Alternative considered

Keep twelve months of transfers in Spanner and answer "seen before?" with a
graph query at payment time.

## Why not

It makes every payment pay for a history lookup, and it keeps a year of edges in
the operational database to serve one boolean. BigQuery already holds the
history for reporting and model work.

## Cost

- **Staleness.** A pair first seen today is "new" until the next batch runs. A
  second payment from the same new payer inside the day still counts as new.
  The model does not update known pairs during its window at all (MODEL.md
  item 8).
- Google's documentation says reverse ETL to Spanner needs a BigQuery Enterprise
  or Enterprise Plus reservation. That is a real line item for one boolean, and
  the reason to compute other batch features (account age bands, historical
  degree) in the same job.
