# ADR-004 — The synthetic gate refuses by issuer prefix, not by checksum

**Status:** accepted
**Date:** 2026-10-09

## Context

This module is published. It must never receive a real card number, and the
most likely way it would is somebody pasting one into a fixture while debugging.

The obvious guard is a mod-10 check: refuse anything that passes it. The
repository's own secret scanner already does this, and Sensitive Data
Protection's credit card detector treats a passing checksum as one of the
signals that raise a finding's likelihood.

## Decision

The gate refuses on leading digits first, before any checksum is consulted, and
then refuses anything outside a documented test prefix. A mod-10 check is used
only to *generate* synthetic values, never to decide whether a value is real.

## What the alternative was, and what it would have cost

A checksum-only guard is shorter, has no issuer table to maintain, and does not
go stale when a network adds a range.

It also fails on the case that matters most. A real card number with one digit
mistyped fails a mod-10 check and is still real cardholder data. So is the
first eight digits of a real card pasted into a bug report. A guard that passes
both is not protecting the repository from the mistake people actually make.

The `luhn-only-guard` negative control is that argument as a test: it accepts a
live-issuer number with a broken check digit, and check K5 turns red.

## Consequences

- The issuer table has to be maintained, and a range it does not list produces
  a refusal with a misleading reason. `docs/MODEL.md` records this.
- The allow-list is the rule that actually holds. The issuer table exists to
  make the refusal say something useful, and to refuse short fragments that the
  length check would otherwise reach first.
- No account number literal may appear in the repository, so every synthetic
  value is assembled at run time. Test S11 enforces that, and it is stricter
  than the secret scanner: it fails on any 12-to-19 digit run, checksum or not.
