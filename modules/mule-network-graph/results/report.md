# Mule network graph - results

**Simulated result.** Synthetic data only. Regenerate with `make report`; the output is byte-identical on re-run.

## World

- 5221 accounts, 2458 at the receiving firm R; 37411 payments, 36348 visible to R
- 16 planted rings (collector 5, chain 4, shared-device 3, distributor 2, slow 2); 66 mule accounts, 43 at R
- 82 victim payments worth £232561.11
- Legitimate roles at R: ordinary 2000, family 120, landlord 40, letting-agent 20, merchant 60, shuffler 120, organiser 30, payroll 25

## Detection at the end of the window (online mode)

| view | flagged | true pos | false pos | missed | precision | recall | rings found (of 16) |
|---|---:|---:|---:|---:|---:|---:|---:|
| firm | 37 | 32 | 5 | 11 | 0.865 | 0.744 | 12 |
| consortium | 42 | 37 | 5 | 6 | 0.881 | 0.861 | 14 |

Rings found / mule accounts flagged, by pattern:

| pattern | rings | firm view: found | firm view: accounts flagged | consortium: found | consortium: accounts flagged |
|---|---:|---:|---:|---:|---:|
| collector | 5 | 5 | 9 of 9 | 5 | 9 of 9 |
| chain | 4 | 3 | 7 of 8 | 4 | 8 of 8 |
| shared-device | 3 | 2 | 10 of 14 | 3 | 14 of 14 |
| distributor | 2 | 2 | 6 of 7 | 2 | 6 of 7 |
| slow | 2 | 0 | 0 of 5 | 0 | 0 of 5 |

False positives by legitimate role (firm view): organiser 4, payroll 1. Fast organisers flagged: 4 of 15.

Signals at the moment of flagging (firm view):

- legitimate: pass-through + chain: 1
- legitimate: pass-through + fan-in: 4
- mule: pass-through + chain + fan-out: 1
- mule: pass-through + chain: 18
- mule: pass-through + fan-in: 2
- mule: pass-through + fan-out: 1
- mule: pass-through + shared-device: 10

Held-out seeds (thresholds were chosen while looking at seed 27; firm view, online):

| seed | true pos | false pos | missed | precision | recall | rings found | false positives by role |
|---:|---:|---:|---:|---:|---:|---:|---|
| 28 | 35 | 3 | 8 | 0.921 | 0.814 | 13 | organiser 3 |
| 29 | 34 | 2 | 9 | 0.944 | 0.791 | 12 | organiser 2 |
| 30 | 32 | 1 | 9 | 0.970 | 0.780 | 13 | organiser 1 |

## Freshness: victim money the firm can still act on at the first flag

| view | mode | rings flagged | median hours to first flag | actionable | of victim money into R mules |
|---|---|---:|---:|---:|---:|
| firm | online | 12 | 2.4 | 67.45% (£156870.44) | £232561.11 |
| firm | hourly | 12 | 2.8 | 67.27% (£156441.83) | £232561.11 |
| firm | nightly | 12 | 18.1 | 45.58% (£105997.80) | £232561.11 |
| consortium | online | 14 | 3.1 | 75.10% (£174662.57) | £232561.11 |
| consortium | hourly | 14 | 3.5 | 74.92% (£174233.96) | £232561.11 |
| consortium | nightly | 14 | 18.1 | 50.90% (£118371.94) | £232561.11 |

Sensitivity: the same world with fast mules holding money 1-15 minutes per hop instead of 10-180 (firm view):

| mode | rings flagged | precision | recall | median hours to first flag | actionable |
|---|---:|---:|---:|---:|---:|
| online | 12 | 0.865 | 0.744 | 0.3 | 67.38% (£156706.17 of £232561.11) |
| hourly | 12 | 0.865 | 0.744 | 0.8 | 61.89% (£143940.27 of £232561.11) |
| nightly | 12 | 0.865 | 0.744 | 18.1 | 44.60% (£103732.58 of £232561.11) |

## Negative controls: simpler detectors (firm view)

| detector | flagged | true pos | false pos | precision | recall | rings found |
|---|---:|---:|---:|---:|---:|---:|
| graph queries (this module) | 37 | 32 | 5 | 0.865 | 0.744 | 12 |
| many-senders | 151 | 6 | 145 | 0.040 | 0.140 | 6 |
| high-outflow | 138 | 25 | 113 | 0.181 | 0.581 | 13 |
| pass-through-only | 171 | 37 | 134 | 0.216 | 0.861 | 14 |

## Mutations: remove one constraint, measure the damage (firm view, online)

| mutation | true pos | false pos | precision | recall | rings found | false positives by role |
|---|---:|---:|---:|---:|---:|---|
| none | 32 | 5 | 0.865 | 0.744 | 12 | organiser 4, payroll 1 |
| no-hop-window | 35 | 7 | 0.833 | 0.814 | 14 | letting-agent 1, organiser 5, payroll 1 |
| no-new-counterparty | 32 | 18 | 0.640 | 0.744 | 12 | letting-agent 9, organiser 4, payroll 5 |
| no-time-order | 33 | 6 | 0.846 | 0.767 | 13 | letting-agent 1, organiser 4, payroll 1 |
| no-amount-retention | 32 | 47 | 0.405 | 0.744 | 12 | family 2, letting-agent 4, merchant 33, organiser 6, payroll 2 |
| no-device | 22 | 5 | 0.815 | 0.512 | 10 | organiser 4, payroll 1 |

## Review cases (firm view, online)

- 37 flagged accounts group into 18 cases (connected components over payments and shared devices between flagged accounts)
- 13 cases contain only mule accounts, 5 only legitimate accounts, 0 both
- case sizes: 5, 5, 4, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1

## Independent oracle

- firm: 564 evaluations over 141 accounts; pass-through agrees 564/564; chain agrees 564/564 (15 positive)
- consortium: 564 evaluations over 141 accounts; pass-through agrees 564/564; chain agrees 564/564 (23 positive)

## Worked example: ring-chain-1

Members: R-mule-1, R-mule-2, X-mule-3, X-mule-4. First mule's signals at its flag (online): pass-through + chain.

| minute | from | to | £ | kind |
|---:|---|---|---:|---|
| 0 | victim-1 | R-mule-1 | 9967.06 | victim |
| 145 | R-mule-1 | R-mule-2 | 9744.56 | mule-to-mule |
| 198 | R-mule-2 | X-mule-3 | 4743.85 | mule-to-mule |
| 214 | X-mule-3 | X-mule-4 | 1455.23 | mule-to-mule |
| 237 | X-mule-3 | X-mule-4 | 1455.23 | mule-to-mule |
| 250 | R-mule-2 | X-mule-3 | 4743.85 | mule-to-mule |
| 258 | X-mule-4 | merchant-1 | 475.38 | cash-out |
| 296 | X-mule-4 | merchant-2 | 178.27 | cash-out |
| 329 | X-mule-4 | merchant-3 | 178.27 | cash-out |
| 344 | X-mule-3 | X-mule-4 | 2202.68 | mule-to-mule |
| 352 | X-mule-3 | X-mule-4 | 1455.23 | mule-to-mule |
| 368 | X-mule-4 | merchant-4 | 178.27 | cash-out |
| 374 | X-mule-4 | merchant-5 | 475.38 | cash-out |
| 398 | X-mule-4 | merchant-6 | 178.27 | cash-out |
| 429 | X-mule-3 | X-mule-4 | 2202.68 | mule-to-mule |
| 454 | X-mule-4 | merchant-7 | 539.66 | cash-out |
| 473 | X-mule-4 | merchant-5 | 539.66 | cash-out |
| 475 | X-mule-4 | merchant-8 | 178.27 | cash-out |
| 475 | X-mule-4 | merchant-9 | 178.27 | cash-out |
| 483 | X-mule-4 | merchant-10 | 719.54 | cash-out |
| 489 | X-mule-4 | merchant-3 | 475.38 | cash-out |
| 522 | X-mule-4 | merchant-9 | 178.27 | cash-out |
| 557 | X-mule-4 | merchant-11 | 178.27 | cash-out |
| 563 | X-mule-4 | merchant-9 | 719.54 | cash-out |
| 564 | X-mule-4 | merchant-12 | 539.66 | cash-out |
| 592 | X-mule-4 | merchant-10 | 539.66 | cash-out |
| 592 | X-mule-4 | merchant-13 | 178.27 | cash-out |
| 618 | X-mule-4 | merchant-14 | 178.27 | cash-out |
| 638 | X-mule-4 | merchant-15 | 178.27 | cash-out |
| 659 | X-mule-4 | merchant-16 | 178.27 | cash-out |
| 661 | X-mule-4 | merchant-17 | 719.54 | cash-out |
| 672 | X-mule-4 | merchant-3 | 178.27 | cash-out |
| 714 | X-mule-4 | merchant-7 | 178.27 | cash-out |
| 785 | X-mule-4 | merchant-6 | 178.27 | cash-out |
| 801 | X-mule-4 | merchant-15 | 178.27 | cash-out |


| mode | first flag (minute) | actionable £ | victim money into R mules £ |
|---|---:|---:|---:|
| online | 198 | 5252.97 | 9967.06 |
| hourly | 204 | 5252.97 | 9967.06 |
| nightly | 504 | 509.12 | 9967.06 |
