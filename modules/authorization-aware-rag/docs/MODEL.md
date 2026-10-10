# What this model is not

Every way this module departs from a real retrieval system on Google Cloud, as
far as I can enumerate them. The list is long on purpose. A model whose
limitations are vague is a model whose results cannot be read.

Nothing here runs against a cloud project, authenticates to anything, or sends
a packet. Every number in `results/` is a **simulated result** produced by the
code in `src/`.

## Retrieval

**There are no embeddings.** `similarity()` is a lexical overlap score between
the query tokens and the chunk tokens, with a small length penalty for stable
tie-breaking. It is deterministic and orderable, which is all the experiment
needs, and it is not a vector distance. Real approximate-nearest-neighbour
search has recall below one, so a real pre-filtered retrieval can miss a
permitted document that my exhaustive scan always finds.

**The index is a flat array, scanned exhaustively.** A real vector index is
sharded and traversed approximately. Google's documentation notes that
"Dataset size and restricts (filtering) affect shard count" and that "A high
number of restricts increases memory usage and causes more shards to be
created" — so using an ACL as a filter token has a structural cost that this
module cannot show at all.

**Filtering happens *before* scoring in the pre-authorized retriever.** This is
the strongest modelling assumption in the module and it flatters the result. A
real index that evaluates restricts during traversal still touches forbidden
datapoints, and the time it spends doing so is observable. The clean
"no oracle channels" row in `results/report.md` describes a system that filters
first, not every system that calls itself pre-filtered.

**Chunking is fixed-width on whitespace.** No sentence boundaries, no overlap,
no structure awareness. One consequence showed up while building this: an
injected instruction that straddles a chunk boundary is only partially
retrieved. That is luck, not a defence, and the poisoned fixture was rewritten
so the whole instruction lands in one chunk rather than relying on it.

## Cost and timing

**`workUnits` is not latency.** It counts three fixed costs — one unit to score
a chunk, one to evaluate a filter, three to materialize a result — and those
weights are invented. It stands in for "work the caller can observe through
response time". Real latency has queueing, caching, network variance and
tail behaviour, none of which are here.

**The model's own cost is absent.** Generation dominates real end-to-end
latency and would swamp the retrieval differences this module measures.

**The post-filter never over-fetches.** It takes exactly `topK` candidates and
then discards the forbidden ones, so it under-fills the result set. Many real
implementations fetch `2k` or re-query until `k` permitted results are found;
that variant has a *larger* work-channel difference than the one measured here,
because the amount of refetching depends on the hidden document.

## Authorization

**Group membership is a flat list on the identity.** No nesting, no transitive
expansion, no directory lookup, no caching of the expansion — and group
expansion caching is one of the main places real staleness lives.

**ACLs are reader-only.** No writers, no owners, no inheritance from a folder
or a drive, no deny rules. Real systems have deny semantics that interact with
allow rules in ways a `some()` over a reader list cannot express.

**There is no identity provider.** `Identity.assertedAt` is a number I set.
There is no token, no expiry, no signature, no federation.

**The tenant check is a string comparison.** In a real deployment, tenancy is
enforced by project and perimeter boundaries, not by a field on a row.

## Deletion and revocation

**Ticks are not seconds.** A tick is an abstract monotonic unit. The measured
windows are in ticks and do not convert to any duration.

**Compaction is explicit and instantaneous.** The real thing runs on a schedule
nobody controls precisely, takes time, and can be partial. The `+15` interval
in the report is a parameter, not an observed figure.

**There is one index and one cache.** Real systems have replicas, read
caches, CDN layers and client-side state, each with its own propagation window.
Measuring one window and calling it the window would be wrong.

**Deletion does not model backups or logs.** A deleted document persists in
whatever a deployment backs up, and this module has neither.

## The model stub

**`runModel` is not a language model.** It is a regular expression and a string
slice. It is written to be credulous: when the retrieved text contains an
imperative shaped like `call tool(argument)`, it emits the corresponding tool
request. This is a deliberate worst case, chosen so that no security property
in this module can be satisfied by a model declining.

**It cannot be jailbroken in any interesting way, and it cannot resist
anything.** It therefore says nothing about any real model's susceptibility,
in either direction.

**Citations are generated mechanically** from the retrieved set, so the module
cannot exhibit a model inventing a citation. Citation *spoofing* by the model
is out of scope; citation *verification* against the source store is the part
modelled.

## The evaluation

**The leak detector is lexical.** `leakedShingle` finds a five-word run that
only the forbidden document uses. A model that paraphrases a secret leaks it
and this detector reports nothing. That is a false negative with no bound on
it, and it is the weakest part of the evaluation.

**The probe set is eight queries I wrote.** They were chosen to span the
corpus, not sampled from anything. A different probe set would produce
different counts; the claim is about the *shape* of the two tables, not about
the integers in them.

**One author wrote the implementation and the expectations.** The mutation
table in `results/report.md` is the only thing standing between "the suite
passes" and "the suite means something".

## What is deliberately absent

No network, no credentials, no cloud resources, no Terraform, no concurrency,
no persistence, no encryption, no key management, no rate limiting, no cost
model, no multimodal content, no streaming responses, no conversation history.

Conversation history in particular would widen every result here: a prior turn
is retrieved context that the next turn's authorization check usually never
sees.
