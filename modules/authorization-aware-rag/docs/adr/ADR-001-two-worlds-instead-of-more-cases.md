# ADR-001: The post-filter is measured by an indistinguishability experiment, not by a test case

**Status:** accepted
**Date:** 2026-10-09

## Context

The module's central claim is that authorizing before retrieval is better than
filtering after, even though both withhold the document. The obvious way to
support that is an evaluation case: give the post-filter a corpus with a
restricted document and assert that something goes wrong.

Nothing goes wrong. I wrote the cases and ran them. The post-filter returns the
same permitted documents, cites the same sources, runs the same tools and
refuses the same requests. `redCases` for a `retriever: post-filter` override
is the empty list, and `tests/evaluation.test.ts` asserts that it is.

A case-based suite asks "did the system do the wrong thing". The post-filter
does not do the wrong thing. It does the right thing in a way that tells the
caller something.

## Decision

Measure it as an indistinguishability experiment instead. Build two corpora
differing only in the presence of the restricted document, send identical
probes to both, and compare everything the caller can observe.

Report each channel on two axes: how often the two worlds differed, and how
many *distinct* differences were seen. A channel whose difference is constant
across every probe reveals existence — one bit, the same bit however many
questions you ask. A channel whose difference varies with the probe is an
oracle the attacker can interrogate by choosing the next question.

## Alternatives

**Assert on an internal field** — for example, that the post-filter's
`discardedAfterScoring` is non-zero. Cheaper, and it proves nothing about what
a caller can see. An internal counter is not a channel.

**Measure wall-clock latency.** It would have been the most intuitive channel
and it is incompatible with a deterministic `make report`. The module models
work units instead, and says in `docs/MODEL.md` that they are not latency.

**Assert a leak without a control.** Running only the post-filter and declaring
its differences a leak would have no baseline. The pre-authorized run is what
makes the post-filter numbers readable, and it is also what caught the honest
result below.

## Consequences

- The experiment produced a result I did not predict. The work channel is an
  *existence* signal under both retrievers, not an oracle under either, because
  the cost difference is the same constant on every probe. I expected the
  post-filter to leak through timing and in this cost model it does not. The
  test asserting that is `the work channel is an existence signal under both
  retrievers, not an oracle`.
- Pre-authorized retrieval is still distinguishable on 8 probes out of 8. It
  hides *what* the document says, not *that* there is one. The article states
  this rather than claiming the stronger property.
- The experiment needs a harness guard, because a distinguisher that can never
  detect anything would produce the same clean table. `harness guard: the
  distinguisher detects a leak when one is present` runs it against a pipeline
  that hands the secret over and requires at least one oracle channel.
