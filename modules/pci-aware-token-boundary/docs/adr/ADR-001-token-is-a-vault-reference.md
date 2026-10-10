# ADR-001 — The default token is a vault reference, not ciphertext

**Status:** accepted
**Date:** 2026-10-09

## Context

Google Cloud's own tokenization tutorial deploys a `detokenize` function in
"KMS mode", where the token is the encrypted card data and reversing it is a
call to `decrypt` on a Cloud KMS key. The same page states that you "still need
to ensure that your tokens don't contain any user-specific information and that
they aren't directly decryptable." Both statements are on the page and they
point in different directions, which is a reasonable thing for a tutorial to do
and a bad thing to copy without choosing.

The module has to pick a default. The three candidates are implemented in
`src/tokenizer.ts` so the choice can be argued rather than assumed.

## Decision

The default is `VaultTokenizer`: an opaque surrogate, with the mapping held in
a vault that is a separate authorization decision from the key.

`safeOutsideBoundary` encodes the reason. A ciphertext token is unsafe outside
the boundary exactly when its holder can call decrypt on the wrapping key —
which is a property of an IAM policy somewhere else, possibly granted by
somebody else, possibly eighteen months ago for a migration that finished.

## What the alternative was, and what it would have cost

**Ciphertext as the token** is genuinely attractive and the costs of rejecting
it are real:

- There is no vault to run, so no availability dependency on the hot path, no
  storage to size, no mapping to back up and no mapping to restore.
- Reversal is stateless, so a disaster-recovery copy of the key is sufficient
  to recover every payment instrument.
- It scales without a write.

What it costs is that **the reversal boundary becomes the key's IAM policy, and
nothing else.** A token that travels to an analytics warehouse travels with its
own reversal procedure attached; whether that matters depends on a grant in a
different project. The `ciphertext-token-outside` negative control exists to
make that concrete: switching the default to ciphertext turns check K6 red,
with no other change anywhere.

**An irreversible hash** was rejected as a default rather than as an option.
It is the right choice for joining records across systems and cannot settle a
dispute, issue a refund or send a charge to an acquirer.

## Consequences

- The module carries a vault, and the vault is a new availability dependency
  on the payment path. This is a real cost and the article says so.
- `HashTokenizer` remains available for the analytics case, and
  `CiphertextTokenizer` remains available for estates where nobody outside the
  boundary holds decrypt on the key — a condition that has to be checked rather
  than assumed.
