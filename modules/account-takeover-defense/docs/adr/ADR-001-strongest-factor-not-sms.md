# ADR-001: Step up with the strongest factor the account has, not with SMS

## Status

Accepted for the module and the article.

## Context

Most of the step-ups in the design happen on a device the account does not yet
trust. The factor that step-up asks for decides whether a phishing page that
relays codes in real time (A3) gets a session at all.

## Options considered

1. **SMS for everyone** (the `sms-ladder` mutation and the `sms-every-login` and
   `new-device-sms` controls). One flow, every customer has a phone.
2. **The strongest factor the account has** (passkey, then TOTP, then SMS), and on
   an untrusted device ask for the passkey whatever the risk score says.

## Decision

Option 2.

## Why

- With SMS for everyone, every A3 account in the controls is taken over
  (`results/report.md`, 40 of 40). A relayed SMS code is a valid second factor.
- With the strongest factor, all 19 A3 attacks on passkey accounts are blocked
  outright, and claim K4 holds. Remove the passkey-on-new-device rule and K4 goes
  red; switch to the SMS ladder and K4 goes red.
- Asking for a passkey on a new device costs passkey holders a prompt they barely
  notice: it raises the step-up rate from 1.47 to 1.69 prompts per 100 real
  logins, still inside the 2.0 budget.

## What it would have cost to choose otherwise

Option 1 is cheaper to build and gives every customer the same screens. It also
sends about 2.5 times as many SMS in this model (2,932 in all with the SMS ladder
against 1,162 for the design; `results/report.md`, mutation table) and makes TOTP and passkey enrolment
pointless at the moment they matter.

## Conditions that would change the decision

A population with almost no passkeys or TOTP. Then the ladder collapses to SMS
and ADR-002's limits carry the whole load.
