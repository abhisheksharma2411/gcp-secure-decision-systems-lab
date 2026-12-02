# ADR-003: Recovery is a login without the factor, so it waits

## Status

Accepted for the module and the article.

## Context

A SIM swap (A4) gives the attacker the customer's SMS. If the bank resets a
password on an SMS code, the attacker gets the account, and every login control
that comes after it is talking to the attacker.

## Options considered

1. **Immediate SMS recovery** for everyone (the controls, and `no-recovery-hold`).
2. **A hold on SMS-code recovery**, with the owner told and able to cancel; and
   **no SMS recovery at all for an account that has a passkey or TOTP**: rebind
   with the strong factor, or go through an assisted, identity-checked path.
3. A long hold (48 or 72 hours) for everyone.

## Decision

Option 2, with a 24-hour hold and a 72-hour assisted path.

## Why

- Immediate recovery: 15 of 15 A4 accounts taken over in every control.
- With option 2: no passkey or TOTP account taken over (K6); 3 of 8 SMS-only
  accounts taken over, and each of those 3 belongs to an owner who did not sign in
  on their own device during the 24 hours (K7).
- `sms-recovery-for-strong` (SMS recovery allowed for strong accounts) reddens K6.

## What option 3 would cost

In this model a 48-hour hold takes A4 to zero. It also makes 45 real SMS-only
customers who lost a password wait 48 hours instead of 24. That trade belongs to
the bank, and the model's answer depends on how often my synthetic customers open
the app, which is an assumption (`docs/MODEL.md`), not a measurement.

## What it costs anyway

28 real customers with a passkey or TOTP but without the device at hand go
through the 72-hour assisted path. 45 SMS-only customers wait 24 hours. Recovery
is where this design is least kind to real customers, on purpose.

## Conditions that would change the decision

A reliable signal that a number was recently ported (NIST SP 800-63B-4 suggests
considering SIM change and number porting before using the phone network). With
it, the hold could apply only when the signal fires.
