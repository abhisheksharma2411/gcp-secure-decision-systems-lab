# ADR-002 — Scope is derived from the graph, never declared

**Status:** accepted
**Date:** 2026-10-09

## Context

The obvious model gives each component a boolean: `inScope: true`. It makes the
fixtures short, it makes every test pass, and it is the exact failure the model
exists to find.

Google Cloud's scoping guidance makes the point in the other direction: a
system is in scope if it stores, processes or transmits cardholder data, *or*
is connected to the environment that does, *or* could if compromised give an
attacker access to it. Two of those three are properties of the graph, not of
the component.

## Decision

`classifyComponent` reads nothing a component declares about its own scope. It
reads what the component holds, which connections it can open, which
connections open into it and what it can change. The classification is derived
on every call.

## What the alternative was, and what it would have cost

A declared flag would have saved roughly forty lines of classification code and
made `src/fixtures.ts` about a third shorter.

It would also have meant that the most common real failure — a component that
is in scope and nobody has noticed — is unrepresentable. The
`scope-declared-not-derived` negative control models the failure directly: it
declares the audit sink and the build pipeline out of scope, which is exactly
what a team declares when it is asked which of its services are "payment"
services, and check K4 turns red.

## Consequences

- The fixture has to list every connection, and a connection nobody wrote down
  is a component the model will classify as out of scope. This is the model's
  largest weakness and it is the same weakness the real exercise has.
- Adding one edge changes the answer, which is what makes test B7 — "one added
  connection pulls an out-of-scope component back in" — worth having.
- The `because` field on every classification names the specific fact that put
  the component in scope, so a result can be argued with rather than accepted.
