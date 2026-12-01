# What this model is, and every way it departs from Google Cloud and from real fraud

The module is a local, deterministic model of one question: *can a receiving
firm find the mule accounts it holds by asking small graph questions around each
account, and what is the answer worth if it arrives an hour or a day later?* It
creates no cloud resource and calls no API. Where the article maps a piece of it
onto a Google Cloud product, the mapping is a design proposal, not something this
code exercises.

## Departures, roughly in order of how much they matter

1. **The prevalence is absurd, so the precision is optimistic.** 43 of the
   firm's 2,458 accounts (1.7%) are mules, because a lab needs enough positives
   to count. At any realistic prevalence, the same false-positive *count* would
   sit beside far fewer true positives and precision would be much lower. Read
   the precision figures as "how the queries rank this world", never as a rate
   anyone should expect.

2. **The thresholds were chosen while looking at the same world they are scored
   on.** The chain query's value bound (ADR-002) was added after seeing 29
   merchants flagged on seed 27. Seeds 28-30 are reported as held-out draws, but
   they come from the same generator, so they test over-fitting to one random
   draw, not to the design of the world.

3. **The world is constructed, not sampled.** Ring shapes follow the FCA's
   published description (cash-out usually between the second and fifth mule
   account, most often the second; splitting into smaller payments; repeat use).
   That description is an *input*. The lab cannot confirm it, and nothing here
   says how common any pattern is.

4. **There is no Spanner, BigQuery, Dataflow or Cloud Run here.** The graph is
   two `Map`s of time-sorted arrays. Nothing measures query latency, cost,
   hotspots or contention, and every detection mode is given zero query latency.
   The freshness experiment varies only *how old the data is* when a query runs.

5. **The GQL and DDL in `queries/` have never been executed or parsed.** They are
   written against Google's documentation and marked NOT EXECUTED on their first
   line; `make verify` fails if a marker is missing. The tests run the TypeScript
   equivalents in `src/signals.ts`.

6. **Two firms only.** "R" is the receiving firm; "X" is everyone else. The
   consortium view sees every payment instantly and completely. Real
   information sharing is partial, delayed and governed; the consortium figures
   are an upper bound on what sharing could add in this world.

7. **Balances and attribution.** Opening balances are known exactly, and
   pass-through uses first-in, first-out attribution with the opening balance as
   the oldest money. That is a modelling choice; a bank might attribute
   differently and get different pass-through values.

8. **"New payer" is static.** Known pairs are the twelve months before the
   window and are never updated during it. In the proposed design they arrive by
   reverse ETL from BigQuery, so a pair first seen today stays "new" until the
   next batch.

9. **Devices are simple.** One device per account, sometimes two, plus planted
   sharing. No device churn, emulators, IP addresses or device reputation.

10. **"Actionable" assumes the firm can freeze money the moment an account is
    flagged.** A flag is a suspicion, not a finding; in practice there is
    review, a legal basis to hold funds, and customer contact. The money figures
    say how much was still *there*, not how much would be recovered.
    Money still held is the accounts' balance, so it includes the mules' own
    opening balances (in `ring-chain-1`, £29.76 of £5,252.97); the total is
    capped at the victim money paid into the ring's accounts at the firm.

11. **Cash-out is modelled as payments to merchants.** Cash withdrawals, card
    spending and crypto purchases are all payments to a small set of merchant
    accounts that ordinary customers also use.

12. **Adversaries do not adapt** beyond one planted evasion: the slow rings hold
    money for 26-40 hours per hop and are missed by design. A mule who pools
    several receipts into one larger payment breaks the chain query's value bound
    (ADR-002); the fan-in query is what catches pooling in this world.

13. **Victims are all at other firms.** On-us scams (victim and mule at the same
    firm) are not modelled; the PSR's dashboard also excludes them.

14. **Review cases are connected components over flagged accounts only.** Spanner
    Graph's algorithms (Preview) run over a graph; whether one can be restricted
    to flagged accounts directly was not checked.

## What is real

- The arithmetic of each query is checked against an independent oracle that
  shares no helper with it (`src/oracle.ts`, `tests/oracle.test.ts`).
- Each constraint is load-bearing: removing it reddens named checks
  (`tests/mutation.test.ts`), and the oracle disagrees when given a different
  hop window, so it is not a rubber stamp.
- The detectors never read labels, and renaming every account and reversing every
  list changes nothing that is flagged (`tests/harness.test.ts`).
