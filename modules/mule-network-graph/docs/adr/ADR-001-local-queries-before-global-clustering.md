# ADR-001: Ask small questions around one account; cluster only what was flagged

## Status

Accepted.

## Context

The obvious way to find a mule *network* is to treat it as a network problem:
run community detection or connected components over the whole payments graph,
then look for suspicious communities. Spanner Graph offers graph algorithms
(Preview) and BigQuery Graph is GA, so either could run that job.

## Decision

Detection is five account-local queries (pass-through, new-payer fan-in, a
time-ordered three-hop chain, fan-out to new payees, a shared device), each
reading at most two hops from one account. They run when a payment touches the
account or its next hop. Connected components are computed afterwards, over
**flagged accounts only**, to assemble review cases.

## Alternative considered

Whole-graph clustering first, run as a nightly batch.

## Why not

Two costs, both visible in this module.

- **Freshness.** In the default world, a nightly run leaves 45.58% of victim
  money still actionable at the first flag, against 67.45% for the per-payment
  queries and 67.27% for an hourly run (firm view). Clustering does not have to
  be nightly, but a whole-graph job is the kind of job that ends up nightly.
- **Hubs join everything.** Merchants, payroll employers and letting agents
  connect thousands of ordinary accounts. Components over *all* transfers
  collapse into a few giant groups; components over *flagged* accounts give 18
  cases for 37 flagged accounts, none mixing mules with legitimate accounts.

## Consequences

The local queries miss what no local view can see: a ring whose next hop is at
another firm (the consortium view finds 5 more mule accounts), and a ring that
moves slowly. Global algorithms remain useful for investigation after a flag,
which is how the article positions them.
