# ADR-002: Limit what a new-device session can do, rather than lowering the threshold

## Status

Accepted for the module and the article.

## Context

A code relay (A3) passes any typed second factor while the phishing page is
open. Human-paced stuffing with a password nobody knows is breached (A2) can
arrive with an ordinary-looking risk score. A lower risk threshold catches more
of A2, but it does nothing for A3 on SMS or TOTP accounts: the attacker passes
the step-up anyway.

## Options considered

1. **Lower the account-takeover risk threshold** until the attacks are caught.
2. **Keep the threshold inside the friction budget, and limit sessions** on a
   device the account does not yet trust (verified by anything but a passkey): no
   change of phone, email, factors or payees for 24 hours.

## Decision

Option 2, with the threshold at 0.5.

## Why

- The threshold sweep in `results/report.md` shows A3 sessions at 21 for every
  threshold from 0.3 to 0.9. The threshold cannot touch a relay.
- At 0.3 the step-up rate is 2.26 per 100 real logins, over the 2.0 budget. At 0.5
  it is 1.69, with headroom for a bad week. 0.4 is inside the budget too (1.93),
  but with 0.07 to spare.
- With the limits, no threshold produces an A2 or A3 takeover
  (`tests/sweeps.test.ts`). Without them (`no-fresh-limits`), K5 goes red.

## What it costs

23 of 59 real phone or email changes are delayed by 24 hours, because the
customer made them from a phone they had just signed in on. That is the price,
and it is paid by people changing their phone number, who are exactly the people
an attacker pretends to be.

Four A2 attackers and 21 A3 attackers still get a limited session. They can read
the account. **Contained is not harmless.**

## Conditions that would change the decision

A product where reading the account is itself the harm (for example, statements
used for identity fraud). Then a session on a new device should need a stronger
proof, and the friction budget has to grow.
