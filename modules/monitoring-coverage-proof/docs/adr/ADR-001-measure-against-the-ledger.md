# ADR-001: Measure coverage against the core ledger, not against the feeds

## Status

Accepted.

## Context

Coverage needs a denominator: *every transaction that should have been
monitored*. Two candidates exist. The feeds that deliver to monitoring know what
they sent. The core ledger knows what was booked.

## Decision

The denominator is the ledger, grouped by (business day, source, ledger
transaction code). Feeds are never asked how much they sent.

## Alternative considered

**Reconcile each feed's "sent" count against monitoring's "received" count.**
Cheaper to build, because each feed already emits a counter, and it catches a
transport failure between the two.

## Why not

A feed can only report on what it knows about. It cannot report a transaction
code it was never built to carry (scenario G1), and a feed that stops entirely
stops reporting its own count too (G2). Both reconcile perfectly: zero sent,
zero received. The sent/received check measures the pipe; the question is about
the book.

## What it costs

- A daily ledger export into BigQuery, with its own completeness check against
  the ledger's control totals. That export is now on the critical path for
  coverage evidence.
- The ledger's code list becomes an input to monitoring governance: a new code
  in the ledger raises `UNMAPPED_CODE` until someone writes an inventory entry.
  That is the intended friction, and it will annoy the team launching the product.
- Coverage is known only after the business day closes plus a grace period, not
  in real time. ADR-003 records that trade.
