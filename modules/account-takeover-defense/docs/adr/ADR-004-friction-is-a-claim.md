# ADR-004: Friction is a claim with the same standing as security

## Status

Accepted for the module.

## Context

The first version of the claim list had only security claims. A policy that
refuses every login passes all of them.

## Decision

The friction budget (at most 2.0 prompts per 100 real logins; no real customer
refused with no route in) is written as claims K9 and K10, checked in the same
test run, with the same mutation discipline. `tests/mutation.test.ts` has a guard:
the `deny-all` mutation must pass every security claim and fail K10.

## Why

Without it, the harness could not tell a good policy from a useless one. That is
the whole argument of the article in one test.

## Cost

The budget numbers are a design target I chose, not a measured tolerance of any
real customer population.
