# account-takeover-defense

Companion lab for **Article 34 — Stopping Account Takeover Without Locking Out
Real Customers** (*Real Fintech Problems on Google Cloud*).

A login policy can stop every takeover by refusing everyone. This module checks
a policy against **security claims and friction claims together**, on a
synthetic login stream with six planted attack classes, and shows which part of
the design each claim depends on.

```
make verify    # strict typecheck, 68 tests, report, determinism, secret scan
make report    # regenerate results/results.json and results/report.md
```

No cloud project, no credentials, no network. Synthetic data only.

## The world

5,000 synthetic customers for 28 days from 2027-03-01: 2,027 with a passkey,
744 with TOTP, 2,229 with SMS only. 160,241 real logins, 104 real recoveries,
59 real phone or email changes. Planted:

| id | attack |
|---|---|
| A1 | bot-driven credential stuffing (2,000 attempts, about 3% correct passwords) |
| A2 | human-paced stuffing (300 attempts, about 10% correct; half of those in a known breach) |
| A3 | a phishing page that relays any typed code for 30 minutes (40 accounts) |
| A4 | SIM swap, then SMS-based password recovery (15 accounts) |
| A5 | SMS pumping through a phone-verification endpoint (1,500 requests) |
| A6 | remote access on the customer's own device, approving a new payee (10 accounts) |

## The design

Risk-based step-up with Google Cloud Fraud Defense signals (bot score, Account
defense's account-takeover risk, Password defense), modelled as synthetic
scores:

1. Challenge when the bot score is below 0.5.
2. A breached password forces a step-up and a reset.
3. Step up when account-takeover risk ≥ 0.5, and on an untrusted device whenever
   the account has a passkey.
4. Use the strongest factor the account has: passkey, then TOTP, then SMS.
5. A session on an untrusted device, verified by anything but a passkey, cannot
   change phone, email, factors or payees for 24 hours.
6. SMS-code recovery takes effect after 24 hours, and the owner can cancel. An
   account with a passkey or TOTP is never recovered by SMS alone.
7. No SMS leaves without the region allowlist, SMS defense risk < 0.8, and a cap
   of three per number per day.
8. Every second-factor outcome is annotated back.

## What the experiment shows

*Simulated result* (`results/report.md`):

| policy | prompts per 100 real logins | SMS sent | taken over (A1–A4) | claims failing |
|---|---:|---:|---:|---|
| password only | 0.00 | 1,588 | 73 | 8 of 11 |
| SMS on every login | 99.84 | 161,971 | 55 | 8 of 11 |
| SMS on a new device | 1.22 | 3,872 | 55 | 7 of 11 |
| the design | 1.69 | 1,162 | 3 | none |

The 3 takeovers are SMS-only accounts whose owners did not open the app during
the 24-hour recovery hold. 25 attacker sessions (4 A2, 21 A3) were *contained*:
the attacker could read the account but change nothing. All 10 A6 attacks are
**not stopped**; a login policy cannot see them.

Each of the eleven mutations removes one part of the design and reddens a named
claim. A `deny-all` mutation passes every security claim and fails the friction
claim K10 (and K11, since nothing is annotated), which is why the friction
claims exist.

## Files

| path | what |
|---|---|
| `src/world.ts` | the seeded synthetic bank and the planted attacks |
| `src/policy.ts` | the decision policy, its three baselines and its mutations |
| `src/simulate.ts` | runs events through a policy; owns the ground truth the policy never sees |
| `src/metrics.ts` | outcomes and friction from the decision log |
| `src/oracle.ts` | an independent recount from account history, prompts and the carrier log |
| `src/claims.ts` | the eleven claims and the friction budget |
| `scripts/report.ts` | writes `results/` |
| `docs/MODEL.md` | every way the model departs from real Google Cloud behaviour |
| `docs/adr/` | four decisions, with what the alternative would have cost |

Node 22.18+ runs the TypeScript directly. `npm install` is needed only for the
strict typecheck (`typescript` and `@types/node`, dev only).
