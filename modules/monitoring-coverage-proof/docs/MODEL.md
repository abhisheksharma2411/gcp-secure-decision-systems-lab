# What this model is, and every way it departs from Google Cloud

The module is a local, deterministic model of one question: *did every booked
transaction reach transaction monitoring, and did the rule that claims it
actually evaluate it?* It creates no cloud resource and calls no API. Where the
article maps a piece of it onto a Google Cloud product, the mapping is a design
proposal, not something this code exercises.

## Departures, roughly in order of how much they matter

1. **There is no BigQuery, no Dataflow, no Pub/Sub and no Cloud Monitoring here.**
   The coverage check is a `Map` keyed on (day, source, code). In the proposed
   design it is a scheduled BigQuery query over a ledger export and the
   monitoring store. Nothing here tells you what that query costs, how long it
   takes, or how it behaves on billions of rows.

2. **Nothing here is AML AI, and nothing imitates it.** `src/amlinput.ts` models
   only the *input* side: a Transaction-table-shaped export and a completeness
   check against the ledger. It does not score parties, does not train, and does
   not reproduce any AML AI behaviour. The column names are illustrative and
   are not the AML AI schema.

3. **The "monitoring rules" are toys.** Six amount and velocity rules with
   hand-picked thresholds, plus one record-level check that raises no alert. They
   exist to produce a believable daily alert count and to be broken. They say
   nothing about how to detect money laundering, and the module makes no claim
   about detection quality.

4. **The world is constructed, not sampled.** Volumes, amounts and the share of
   alerts each rule produces were chosen so the experiment is legible: one large
   source (card) produces most alerts; several small sources produce few. Whether
   alert volume catches a gap depends entirely on that shape. In a world where
   the dropped feed were the loudest one, alert volume would catch it - scenario
   G5 shows exactly that.

5. **The alert-volume control is one simple detector.** Mean plus or minus three
   standard deviations over a fourteen-day baseline. A seasonal model, a
   per-rule band or a per-source band would catch more. The claim is narrower:
   alert volume measures what was found, not what was looked at.

6. **Metric absence is modelled at day granularity.** Cloud Monitoring's
   metric-absence condition has a configurable trigger absence time up to 23.5
   hours and needs at least one data point written after the policy is created
   or modified. The model fires when a per-code arrival series that has written
   data has a whole arrival-day with none. Shorter windows would fire sooner and
   more often on late feeds.

7. **"Screened" means a declared rule evaluated the row, according to the row.**
   The rules stage writes `evaluatedBy` and the check counts it. The check does
   not trust the stage's *counters*, but it does trust its per-row record. A rules
   engine that recorded evaluations it never performed would fool the check. The
   independent test for that - re-running a sample of rows through the rule
   definitions offline - is described in the article and not built here.

8. **The ledger is assumed to be right.** Coverage is measured against the core
   ledger as the system of record. If the ledger export itself drops a code, the
   check inherits the gap. The proposed design reconciles the export's row count
   against the ledger's own control totals; the model does not.

9. **Time is simplified.** Business days are UTC calendar days. Arrival times are
   hours after the day's midnight. No time zones, no cut-off times, no holidays,
   no back-dated corrections. Late data is handled by a single grace period
   (36 hours).

10. **One party, one account.** Real account-party links are many-to-many. The
    AML export check therefore cannot model a transaction on a joint account or
    an account added mid-month.

11. **No concurrency, no retries, no network.** Rows are delivered in one pass.
    Duplicates arise only where scenario G4 plants them.

12. **No security model.** There is no IAM, no encryption, no data residency. The
    article discusses these; the module does not exercise them.

## What the independence guarantee covers

The count-based check (`src/coverage.ts`) and the per-transaction oracle
(`src/oracle.ts`) share no helper: no key builder, no counter, no time
arithmetic. They share their *inputs* - the ledger rows, the store rows and the
inventory - so a defect in the synthetic world or in the pipeline model would
reach both. The oracle protects the counting, not the world.

`src/detectors.ts` contains a small `INT_TRANSFER` special case in the
per-source control so that the control is not unfairly penalised for the exempt
code. That knowledge is duplicated from the inventory rather than read from it;
it is a convenience for a negative control, not part of the mechanism.
