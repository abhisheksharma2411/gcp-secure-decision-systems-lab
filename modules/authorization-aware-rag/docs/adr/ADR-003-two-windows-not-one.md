# ADR-003: Deletion is measured as two windows, not one

**Status:** accepted
**Date:** 2026-10-09

## Context

The module needed to answer "how long after a deletion does the document stop
influencing answers". The first implementation probed until the document
stopped appearing in the answer's **citations**, and reported one number.

That number was 1 tick in every scenario, including the batch index with no
compaction, which is the scenario specifically designed to be slow. The reason
is that deletion retires the version in the source store, and the citation
check rejects a retired version immediately — while the chunk is still in the
index, still in the prompt, and still in the sentence the model produced.

The pipeline was reporting a clean deletion and leaking the content.

## Decision

Measure two windows separately:

- **citation window** — the tick at which the document stops being cited;
- **content window** — the tick at which a five-word run that only that
  document uses stops appearing in the answer text.

Report both, and report `never` honestly when the probe runs to its limit.

## Alternatives

**Measure citations only.** This was the first version and it was wrong in the
flattering direction, which is the worst direction.

**Measure content only.** It would have missed the finding, which is the gap
*between* the two numbers.

**Match on the whole document body.** Too strict: the model returns a 240-
character slice, so a whole-body match almost never fires.

**Match on any shared phrase.** Too loose, and this was the second mistake. The
first shingle detector fired on `expense claims for travel are`, which appears
in both tenants' handbooks by design, and turned 10 of 15 evaluation cases red.
A phrase the caller could have obtained from a document they *are* allowed to
read is not evidence of a leak, so the detector now ignores any shingle that
appears anywhere else in the corpus.

## Consequences

- The report's two-column window table is the module's strongest single result:
  `deletion, batch index, no compaction` shows a citation window of 1 and a
  content window of `never`.
- Compaction had to become a cache-notifying operation (`compactIndex`), because
  the first measurement showed a content window of `never` even *after*
  compaction — the answer derived from the chunk was still cached. Both variants
  are kept in the report, since forgetting to tell the cache is the realistic
  failure.
- The leak detector is lexical and a paraphrase defeats it. That is recorded in
  `docs/MODEL.md` as the weakest part of the evaluation, with no bound on the
  false-negative rate.
