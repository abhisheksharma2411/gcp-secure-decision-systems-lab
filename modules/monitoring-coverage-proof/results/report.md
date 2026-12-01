# Monitoring coverage proof - results

*Simulated result. Synthetic ledger, synthetic rules. Regenerate with `make report`.*

## Scenarios

| id | scenario | expected findings | found | pass | count coverage | value coverage |
|---|---|---|---|---|---:|---:|
| C0 | clean month | none | none | yes | 100% | 100% |
| G1 | new transaction code with no mapping | UNMAPPED_CODE:P2P_EXT | UNMAPPED_CODE:P2P_EXT | yes | 98.17% | 99.81% |
| G2 | check-deposit feed stops | INGEST_SHORTFALL:RDC_DEPOSIT | INGEST_SHORTFALL:RDC_DEPOSIT | yes | 98.42% | 96.69% |
| G3 | silent filter: P2P rule floor raised to 50,000.00 | SCREEN_SHORTFALL:P2P_NETWORK | SCREEN_SHORTFALL:P2P_NETWORK | yes | 95.26% | 99.65% |
| G4 | offsetting loss and replay inside the ACH feed | DUPLICATE_INGEST:ACH_DOM_DR<br>INGEST_SHORTFALL:ACH_DOM_CR | DUPLICATE_INGEST:ACH_DOM_DR<br>INGEST_SHORTFALL:ACH_DOM_CR | yes | 98% | 97.34% |
| G5 | card feed stops (the loud one) | INGEST_SHORTFALL:CARD_ATM<br>INGEST_SHORTFALL:CARD_POS | INGEST_SHORTFALL:CARD_ATM<br>INGEST_SHORTFALL:CARD_POS | yes | 73.27% | 98.25% |
| G6 | wire rule paused | SCREEN_SHORTFALL:WIRE_DOM<br>SCREEN_SHORTFALL:WIRE_INTL | SCREEN_SHORTFALL:WIRE_DOM<br>SCREEN_SHORTFALL:WIRE_INTL | yes | 98.59% | 71.15% |
| G7 | ACH rule rescoped to international only; its name is unchanged | SCREEN_SHORTFALL:ACH_DOM_CR<br>SCREEN_SHORTFALL:ACH_DOM_DR | SCREEN_SHORTFALL:ACH_DOM_CR<br>SCREEN_SHORTFALL:ACH_DOM_DR | yes | 85.14% | 84.19% |
| GALL | G1 + G2 + G3 at once | INGEST_SHORTFALL:RDC_DEPOSIT<br>SCREEN_SHORTFALL:P2P_NETWORK<br>UNMAPPED_CODE:P2P_EXT | INGEST_SHORTFALL:RDC_DEPOSIT<br>SCREEN_SHORTFALL:P2P_NETWORK<br>UNMAPPED_CODE:P2P_EXT | yes | 91.97% | 96.16% |
| L1 | wire feed 30 hours late on one day (not a gap) | none | none | yes | 100% | 100% |
| E1 | exemption expires mid-month | EXEMPTION_EXPIRED:INT_TRANSFER | EXEMPTION_EXPIRED:INT_TRANSFER | yes | 99.24% | 97.98% |

## Detection matrix (days fired, from the gap day on)

| id | alert-volume | total-row-floor | metric-absence | per-source-rows | coverage check |
|---|---:|---:|---:|---:|---:|
| C0 | 0 | 0 | 0 | 0 | 0 |
| G1 | 0 | 0 | 0 | 14 | 14 |
| G2 | 0 | 0 | 14 | 14 | 14 |
| G3 | 0 | 0 | 0 | 0 | 14 |
| G4 | 0 | 0 | 0 | 0 | 14 |
| G5 | 14 | 14 | 14 | 14 | 14 |
| G6 | 0 | 0 | 0 | 0 | 14 |
| G7 | 6 | 0 | 0 | 0 | 14 |
| GALL | 0 | 0 | 14 | 14 | 14 |
| L1 | 0 | 0 | 1 | 0 | 0 |
| E1 | 0 | 0 | 0 | 0 | 8 |

Planted gaps caught (of 8: G1, G2, G3, G4, G5, G6, G7, E1):

- alert-volume: 2
- total-row-floor: 1
- metric-absence: 2
- per-source-rows: 3
- coverage-check: 8

## Worked example: GALL on 2027-03-15

| source | code | ledger | ingested | screened | status | findings |
|---|---|---:|---:|---:|---|---|
| ach | ACH_DOM_CR | 317 | 317 | 317 | covered |  |
| ach | ACH_DOM_DR | 263 | 263 | 263 | covered |  |
| ach | ACH_INTL | 15 | 15 | 15 | covered |  |
| card | CARD_ATM | 121 | 121 | 121 | covered |  |
| card | CARD_POS | 830 | 830 | 830 | covered |  |
| core | INT_TRANSFER | 53 | 0 | 0 | exempt |  |
| p2p | P2P_EXT | 66 | 0 | 0 | gap | UNMAPPED_CODE |
| p2p | P2P_NETWORK | 186 | 186 | 0 | gap | SCREEN_SHORTFALL |
| rdc | RDC_DEPOSIT | 61 | 0 | 0 | gap | INGEST_SHORTFALL |
| wire | WIRE_DOM | 43 | 43 | 43 | covered |  |
| wire | WIRE_INTL | 12 | 12 | 12 | covered |  |

## Daily alerts (alert-volume control)

| day | C0 | GALL | G5 |
|---|---:|---:|---:|
| 2027-03-01 | 68 | 68 | 68 |
| 2027-03-02 | 83 | 83 | 83 |
| 2027-03-03 | 76 | 76 | 76 |
| 2027-03-04 | 82 | 82 | 82 |
| 2027-03-05 | 79 | 79 | 79 |
| 2027-03-06 | 92 | 92 | 92 |
| 2027-03-07 | 72 | 72 | 72 |
| 2027-03-08 | 88 | 88 | 88 |
| 2027-03-09 | 78 | 78 | 78 |
| 2027-03-10 | 72 | 72 | 72 |
| 2027-03-11 | 76 | 76 | 76 |
| 2027-03-12 | 68 | 68 | 68 |
| 2027-03-13 | 89 | 89 | 89 |
| 2027-03-14 | 84 | 84 | 84 |
| 2027-03-15 | 78 | 75 | 33 |
| 2027-03-16 | 89 | 88 | 31 |
| 2027-03-17 | 72 | 71 | 25 |
| 2027-03-18 | 87 | 85 | 34 |
| 2027-03-19 | 77 | 75 | 28 |
| 2027-03-20 | 82 | 78 | 34 |
| 2027-03-21 | 81 | 77 | 31 |
| 2027-03-22 | 69 | 65 | 30 |
| 2027-03-23 | 70 | 68 | 32 |
| 2027-03-24 | 71 | 67 | 37 |
| 2027-03-25 | 66 | 60 | 30 |
| 2027-03-26 | 92 | 87 | 32 |
| 2027-03-27 | 84 | 81 | 29 |
| 2027-03-28 | 88 | 86 | 29 |

- C0: baseline mean 79.1, band 56.1 to 102
- GALL: baseline mean 79.1, band 56.1 to 102
- G5: baseline mean 79.1, band 56.1 to 102

## Mutations

| mutation | scenarios reddened |
|---|---|
| no-unknown-code | G1, GALL |
| no-expiry | E1 |
| no-ingest-compare | G2, G4, G5, GALL |
| no-screen-compare | G3, G6, G7, GALL |
| no-distinct | G4 |
| no-grace | L1 |
| any-rule-counts | G3, G6, G7, GALL |

## Oracle agreement (month-end scenarios)

| id | agree | gap rows |
|---|---|---:|
| C0 | yes | 0 |
| G1 | yes | 14 |
| G2 | yes | 14 |
| G3 | yes | 14 |
| G4 | yes | 28 |
| G5 | yes | 28 |
| G6 | yes | 28 |
| G7 | yes | 28 |
| GALL | yes | 42 |
| E1 | yes | 8 |

## AML AI input export (Transaction table) completeness

| scenario | built from | ledger rows | export rows | missing | missing by code |
|---|---|---:|---:|---:|---|
| C0 | ledger | 54166 | 54166 | 0 | none |
| C0 | monitoring-store | 54166 | 52774 | 1392 | INT_TRANSFER: 1392 |
| GALL | ledger | 55148 | 55148 | 0 | none |
| GALL | monitoring-store | 55148 | 51939 | 3209 | INT_TRANSFER: 1392, RDC_DEPOSIT: 835, P2P_EXT: 982 |
