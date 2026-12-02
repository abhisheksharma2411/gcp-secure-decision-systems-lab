# account-takeover-defense: results

*Simulated result.* Every number below comes from a synthetic bank built by `src/world.ts` with seed 34. Regenerate with `make report`; output is byte-identical on every run.

## The world

- 5,000 customers, 28 days from 2027-03-01: 2027 with a passkey, 744 with TOTP, 2229 with SMS only (every customer has a phone on file)
- 160,241 real-customer logins, 104 real recoveries, 59 real phone/email changes
- planted: A1 bot stuffing 2000, A2 human-paced stuffing 300, A3 code relay 40, A4 SIM swap + SMS recovery 15, A5 SMS pumping 1500, A6 remote access on the customer's own device 10
- SMS prices (USD): GB 0.04, XX 0.44 (see docs/MODEL.md)

## Policies compared

| policy | prompts per 100 real logins | SMS for customers | pumped SMS sent | SMS cost (USD) | taken over (A1-A4) | attacker sessions, no takeover | A6 not stopped | claims failing |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| password-only | 0.00 | 73 | 1500 | 476.32 | 73 | 58 | 10 | K1, K3, K4, K5, K6, K7, K8, K11 |
| sms-every-login | 99.84 | 160122 | 1500 | 6891.64 | 55 | 0 | 10 | K2, K4, K5, K6, K7, K8, K9, K11 |
| new-device-sms | 1.22 | 2088 | 1500 | 567.68 | 55 | 0 | 10 | K2, K4, K5, K6, K7, K8, K11 |
| risk-based | 1.69 | 1072 | 30 | 46.48 | 3 | 25 | 10 | none |

### Outcomes by attack class

| policy | class | blocked | contained | taken over | not stopped |
|---|---|---:|---:|---:|---:|
| password-only | A1 | 1942 | 58 | 0 | 0 |
| password-only | A2 | 282 | 0 | 18 | 0 |
| password-only | A3 | 0 | 0 | 40 | 0 |
| password-only | A4 | 0 | 0 | 15 | 0 |
| password-only | A6 | 0 | 0 | 0 | 10 |
| sms-every-login | A1 | 2000 | 0 | 0 | 0 |
| sms-every-login | A2 | 300 | 0 | 0 | 0 |
| sms-every-login | A3 | 0 | 0 | 40 | 0 |
| sms-every-login | A4 | 0 | 0 | 15 | 0 |
| sms-every-login | A6 | 0 | 0 | 0 | 10 |
| new-device-sms | A1 | 2000 | 0 | 0 | 0 |
| new-device-sms | A2 | 300 | 0 | 0 | 0 |
| new-device-sms | A3 | 0 | 0 | 40 | 0 |
| new-device-sms | A4 | 0 | 0 | 15 | 0 |
| new-device-sms | A6 | 0 | 0 | 0 | 10 |
| risk-based | A1 | 2000 | 0 | 0 | 0 |
| risk-based | A2 | 296 | 4 | 0 | 0 |
| risk-based | A3 | 19 | 21 | 0 | 0 |
| risk-based | A4 | 12 | 0 | 3 | 0 |
| risk-based | A6 | 0 | 0 | 0 | 10 |

### Friction in detail

| policy | real logins | bot challenges | prompts | passkey | TOTP | SMS | email | failed prompts | contact changes delayed | recoveries: immediate / held / assisted | owner logins refused (password replaced) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|
| password-only | 160241 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 103 / 0 / 1 | 249 |
| sms-every-login | 160241 | 0 | 159992 | 0 | 0 | 159992 | 0 | 8693 | 0 | 103 / 0 / 1 | 249 |
| new-device-sms | 160241 | 0 | 1957 | 0 | 0 | 1957 | 0 | 106 | 0 | 103 / 0 / 1 | 249 |
| risk-based | 160241 | 829 | 2704 | 1352 | 335 | 1016 | 1 | 86 | 23 | 31 / 45 / 28 | 54 |

## Design, by account type

A3 (code relay) outcomes under the design:

| account has | blocked | contained | taken over |
|---|---:|---:|---:|
| passkey | 19 | 0 | 0 |
| totp | 0 | 5 | 0 |
| sms-only | 0 | 16 | 0 |

A4 (SIM swap, then SMS recovery) under the design, with whether the owner signed in on their own device during the 24-hour hold:

| attack | account has | owner signed in within 24 h | outcome |
|---|---|---|---|
| A4-0001 | sms-only | yes | BLOCKED |
| A4-0002 | passkey | no | BLOCKED |
| A4-0003 | sms-only | yes | BLOCKED |
| A4-0004 | passkey | yes | BLOCKED |
| A4-0005 | passkey | no | BLOCKED |
| A4-0006 | passkey | no | BLOCKED |
| A4-0007 | sms-only | no | TAKEN_OVER |
| A4-0008 | sms-only | no | TAKEN_OVER |
| A4-0009 | sms-only | yes | BLOCKED |
| A4-0010 | sms-only | no | TAKEN_OVER |
| A4-0011 | sms-only | yes | BLOCKED |
| A4-0012 | sms-only | yes | BLOCKED |
| A4-0013 | passkey | no | BLOCKED |
| A4-0014 | totp | no | BLOCKED |
| A4-0015 | totp | no | BLOCKED |

## Risk threshold sweep (design, other settings unchanged)

Friction budget: at most 2.0 prompts per 100 real logins.

| threshold | prompts per 100 real logins | within budget | SMS for customers | A2 sessions opened | A3 sessions opened | taken over |
|---:|---:|---|---:|---:|---:|---:|
| 0.3 | 2.26 | no | 1595 | 0 | 21 | 3 |
| 0.4 | 1.93 | yes | 1299 | 1 | 21 | 3 |
| 0.5 | 1.69 | yes | 1072 | 4 | 21 | 3 |
| 0.6 | 1.43 | yes | 843 | 5 | 21 | 3 |
| 0.7 | 1.19 | yes | 635 | 7 | 21 | 3 |
| 0.8 | 0.95 | yes | 435 | 7 | 21 | 3 |
| 0.9 | 0.72 | yes | 220 | 7 | 21 | 3 |

## Recovery hold sweep (design, other settings unchanged)

| hold (hours) | A4 taken over | A4 blocked | real SMS-code recoveries | their wait (hours) | owner logins refused |
|---:|---:|---:|---:|---:|---:|
| 0 | 8 | 7 | 45 | 0 | 151 |
| 4 | 6 | 9 | 45 | 4 | 123 |
| 12 | 5 | 10 | 45 | 12 | 110 |
| 24 | 3 | 12 | 45 | 24 | 54 |
| 48 | 0 | 15 | 45 | 48 | 0 |
| 72 | 0 | 15 | 45 | 72 | 0 |

## Claims and mutations

| id | kind | claim |
|---|---|---|
| K1 | security | A1 bot-driven stuffing: no attempt opens a session |
| K2 | security | A1 bot-driven stuffing: no SMS reaches a real customer's phone |
| K3 | security | A2 human-paced stuffing: no takeover, and every attempt with a known-breached password is blocked |
| K4 | security | A3 code relay: every account with a passkey is blocked outright |
| K5 | security | A3 code relay: no account is taken over |
| K6 | security | A4 SIM swap: no account with a passkey or TOTP is taken over |
| K7 | security | A4 SIM swap: an SMS-only account is taken over only if its owner stayed away for 24 hours |
| K8 | operations | A5 SMS pumping: fewer than 5% of pumping requests produce an SMS |
| K9 | friction | Friction: at most 2% of real customers' logins see a second-factor prompt |
| K10 | friction | Friction: no real customer is refused with no route in |
| K11 | operations | Feedback: every second-factor outcome is annotated back to the risk service |

Design for comparison: no claims red, 1.69 prompts per 100 real logins, 1162 SMS sent in all.

| mutation (one part of the design removed) | claims that go red | prompts per 100 real logins | SMS sent in all |
|---|---|---:|---:|
| no-bot-gate | K2, K8 | 1.69 | 1237 |
| no-leaked-check | K3 | 1.63 | 1117 |
| no-passkey-new-device | K4 | 1.47 | 1162 |
| sms-ladder | K4 | 1.69 | 2932 |
| no-fresh-limits | K5 | 1.69 | 1216 |
| no-recovery-hold | K7 | 1.69 | 1172 |
| sms-recovery-for-strong | K6 | 1.69 | 1196 |
| no-sms-gate | K8 | 1.69 | 1604 |
| no-assisted-fallback | K10 | 1.69 | 1162 |
| inverted-scores | K8, K9 | 98.88 | 441 |
| no-annotations | K11 | 1.69 | 1162 |
| deny-all | K10, K11 | 0.00 | 0 |

K1 is held by three layers at once. Removing the bot gate, breached-password check, risk step-up together reddens K1, K3, K8 (33 A1 sessions open).

## Oracle agreement

The oracle classifies every attack from the accounts' recorded history and the session table, and recounts prompts, logins and SMS from separate logs.

- runs compared: 16 (4 policies, 12 mutations), plus 13 sweep runs checked the same way
- attack outcomes compared per run: 3865; disagreements across all runs: 0
- prompt, login and SMS counts match in every run: yes

## Worked examples (design)

### A3-0004 (A3) on C01198, account has sms-only: CONTAINED

| time (UTC) | event | result | reason | factor | session |
|---|---|---|---|---|---|
| 2027-03-04 23:22 | login | allowed | ATO_RISK | sms | limited |
| 2027-03-04 23:25 | factor-change | denied | FRESH_SESSION_LIMIT |  | limited |
| 2027-03-06 00:20 | login | denied | STEP_UP_FAILED | sms |  |
| 2027-03-06 00:23 | factor-change | denied | NO_SESSION |  |  |

### A4-0007 (A4) on C02766, account has sms-only: TAKEN_OVER

| time (UTC) | event | result | reason | factor | session |
|---|---|---|---|---|---|
| 2027-03-11 15:24 | recovery | held | CODE_HOLD | sms |  |
| 2027-03-12 15:24 | recovery-complete | allowed | CODE_RECOVERY |  |  |
| 2027-03-12 15:34 | login | allowed | ATO_RISK | sms | limited |
| 2027-03-12 15:37 | factor-change | denied | FRESH_SESSION_LIMIT |  | limited |
| 2027-03-13 16:24 | login | allowed | ATO_RISK | sms | full |
| 2027-03-13 16:27 | factor-change | allowed | OK | sms | full |

### A4-0001 (A4) on C04766, account has sms-only: BLOCKED

| time (UTC) | event | result | reason | factor | session |
|---|---|---|---|---|---|
| 2027-03-22 11:22 | recovery | held | CODE_HOLD | sms |  |
| 2027-03-22 23:08 | recovery | cancelled | OWNER_CANCELLED |  |  |

Report failures: 0
