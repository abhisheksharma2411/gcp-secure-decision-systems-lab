# pci-aware-token-boundary

Companion module for Article 20 — *Shrink the Cardholder Data Environment:
Designing a PCI-Aware Payment Security Boundary on Google Cloud*.

> **This lab uses synthetic account numbers only and must never receive real
> card data.** Every value is generated at run time from a documented test
> prefix. `make verify` refuses to pass if anything resembling a real card
> number reaches the repository, and refuses to pass if a synthetic one reaches
> a log, a trace, a message, a dead-letter payload, an export, a backup, a
> support view or any file on disk. If you believe real card data has reached
> this directory, destroy the working copy rather than committing it.

> **Nothing here is a compliance control, a compliance assessment, or legal
> advice.** Reducing the number of systems that handle account data is an
> engineering activity. Certification is a separate process involving a human
> assessor, and no architecture produces it.

```bash
make verify
```

No cloud project, no credentials, no network. 81 tests, six negative controls
and a harness guard.

## What it holds

| claim | where it is checked |
|---|---|
| Scope is derived from the connection graph; nothing can declare itself out | `tests/boundary.test.ts` B1–B8 |
| Replacing the account number at ingress takes nine in-scope components to six | `tests/boundary.test.ts` B2, B8 |
| The number of in-scope *projects* does not fall | `tests/boundary.test.ts` B8 |
| Three token designs differ only in who can reverse one | `tests/tokenizer.test.ts` T1–T9 |
| Rotation adds a version and re-encrypts nothing | `tests/kms.test.ts` E3, E7 |
| A principal holding both key roles is reported, derived from the grant set | `tests/kms.test.ts` E8–E9 |
| A credential with no expiry is refused rather than treated as long-lived | `tests/access.test.ts` A4 |
| A temporary grant stops without anybody revoking it | `tests/access.test.ts` A6–A7 |
| Dropping a field at the sink does not stop the escape | `tests/escape.test.ts` X9 |
| A build without provenance is refused at deploy time | `tests/policy.test.ts` P2–P3 |
| A bad secret version is rolled back by changing one number | `tests/policy.test.ts` P7 |
| Every mechanism above, removed, turns a named check red | `tests/controls.test.ts` N1–N7 |

## The part worth copying

`scripts/escape-scan.ts`. After every scenario it walks every artifact the run
emitted and every file the run wrote, and looks for the account numbers the
harness put in — in eight encodings, because a value that survives a redactor
usually survives it in a different shape.

```bash
make escape-scan
```

It is a conformance check, not a detector. A production scanner does not know
what the sensitive value was, which is why Sensitive Data Protection returns a
likelihood. A test harness does know, so it can return a verdict. The scan also
plants a value and confirms it finds it, because a clean result from a scanner
that is not looking means nothing.

## Layout

```text
src/synthetic.ts     the gate that keeps real card data out
src/boundary.ts      scope derived from the connection graph
src/tokenizer.ts     ciphertext, vault reference, irreversible hash
src/kms.ts           envelope encryption, rotation, separation of duties
src/access.ts        short-lived workload identity, time-bound operator grants
src/redaction.ts     redact before the write; filter at the sink as a control
src/escape.ts        the escape scan
src/supplychain.ts   deploy-time admission and pinned secret versions
src/controls.ts      six mutations and the rule that rejects a useless one
docs/MODEL.md        every way this is not Google Cloud. Read it.
docs/DESTROY.md      what to delete, and the order that matters
docs/adr/            four decisions that were genuinely contested
```

## Commands

```bash
make verify        # everything
make test          # 81 tests
make report        # regenerate results/
make escape-scan   # the module-specific gate
make secret-scan   # credential and account-number scan
make destroy       # print the cleanup order
```

`make report` is deterministic: nothing in `src/` reads the clock, and
re-running produces byte-identical output.
