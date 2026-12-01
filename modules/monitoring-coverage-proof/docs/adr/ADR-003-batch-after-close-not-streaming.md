# ADR-003: Prove coverage in batch after the day closes; watch it in streaming

## Status

Accepted.

## Context

The monitoring pipeline is streaming. It is tempting to compute coverage in the
same stream: count per (source, code) per window and compare.

Dataflow's own documentation rules that out as *proof*. Exactly-once processing
makes each record count once, but "In a streaming pipeline, however,
exactly-once processing cannot guarantee that results are complete, because
records might arrive late." A windowed count can be accurate and incomplete at
the same time.

## Decision

Two layers with different jobs.

1. **Watch (streaming, minutes).** Per-code arrival metrics and metric-absence
   alerts tell an operator that a feed has gone quiet. They are allowed to be
   wrong - a late feed looks exactly like a dead one (scenario L1).
2. **Prove (batch, daily).** After each business day closes plus a grace period,
   a scheduled BigQuery query compares ledger, ingested and screened counts per
   (source, code). Only this produces coverage evidence. A day inside its grace
   period reads `PENDING`, never `GAP`.

## Alternative considered

**Streaming-only, with allowed lateness set high.** One system, one code path.

## Why not

Any finite allowed lateness is a guess, and the guess is wrong exactly when a
feed is badly delayed - which is when coverage evidence matters. The batch
check has a hard definition of "complete": the ledger has closed the day.

## What it costs

- Coverage evidence is at least a day old. A feed that stops at 09:00 is
  *proven* missing the next day, though the streaming layer should have paged
  somebody within the absence window.
- Two mechanisms to maintain, with different definitions of a problem.
- The grace period is a judgement. 36 hours in the model; the mutation
  `no-grace` shows what setting it to zero does to a merely-late feed.
