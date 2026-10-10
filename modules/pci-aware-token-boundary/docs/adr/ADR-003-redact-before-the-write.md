# ADR-003 — Redaction happens before the write, and by shape as well as by name

**Status:** accepted
**Date:** 2026-10-09

## Context

There are two places to stop a sensitive value reaching a log: in the code that
builds the entry, or in the filter that routes it.

Cloud Logging's documentation settles the question for the second option:
"Exclusion filters are applied after log entries are received by the Logging
API." The entry was sent. For an audit log it was also routed to the
`_Required` sink, which "You can't modify or delete". A sink filter decides
what is retained and searchable. It does not decide what was transmitted.

The second question is how to recognise the value. A list of field names is the
cheap answer and it works until somebody adds `payment.instrument` as a trace
attribute.

## Decision

`SafeEmitter` redacts and then writes. The policy suppresses by field name and,
independently, replaces any account-number-shaped substring in any value.

`SinkFilteredEmitter` is kept in the module as a control rather than as an
option. It records what the API received, so a test can assert that the field
it dropped had already left the process.

## What the alternative was, and what it would have cost

**Sink-side filtering alone** costs nothing to implement, requires no change to
any application, and can be deployed across an estate in an afternoon. That is
precisely why it gets chosen. It would have cost the module its central claim.
Test X9 is the demonstration: the stored artifact is clean and the API received
the value.

**Field-name suppression alone** is cheaper than shape matching and does not
risk redacting something harmless that happens to look like an account number.
The `field-name-redaction-only` negative control shows what it costs: an
account number in a trace attribute nobody listed survives, and check K1 turns
red.

## Consequences

- Shape matching has false positives by construction. A 16-digit order
  reference is redacted. The module accepts that trade and the article says so.
- Shape matching cannot see through an encoding. A base64 payload passes the
  redactor untouched, which is why the escape scan exists and why test X12
  asserts both halves of that sentence.
