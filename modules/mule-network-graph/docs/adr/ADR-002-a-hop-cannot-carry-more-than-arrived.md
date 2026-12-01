# ADR-002: A chain hop must carry between 10% and 100% of the hop before it

## Status

Accepted, after the first version failed.

## Context

The first version of the chain query required each hop to leave within six
hours of the previous one and to carry **at least 30%** of it, with no upper
bound. On the default world (seed 27, firm view, online) it produced:

- precision 0.406, recall 0.651, 41 false positives;
- **29 of 60 merchants flagged**, every one of them by *fan-in + chain*.

The merchant "chains" were coincidences through a hub: an ordinary customer
pays a friend, the friend pays the merchant within six hours, and the merchant
sweeps its takings to its own account within six hours of that. A merchant
receives about 180 payments a month, so it has many chances to sit in the middle
of a time-ordered path. The sweep is thousands of pounds; the payment in front
of it was tens.

The same version also missed most distributor spokes: a hub that splits £10,000
into five parts sends each spoke 15-23%, under the 30% floor.

## Decision

Each hop must carry **no more than** the hop before it (money passed on cannot
exceed money received) and **at least 10%** of it (so a split still counts). With
both changes: precision 0.865, recall 0.744, 5 false positives, no merchant
flagged. The mutation `no-amount-retention` removes both bounds and must redden
*no merchant is flagged*.

## Alternative considered

Keep the 30% floor and exclude business accounts from the chain query.

## Why not

It fixes the example rather than the error. The error is treating a sweep of
pooled takings as the onward movement of one payment. Excluding businesses
would also exclude business-account mules, and the FCA's review reports
business-account closures for suspected muling.

## Cost, stated plainly

- A mule who **pools** several victim payments and forwards them as one larger
  payment breaks the upper bound. In this world the fan-in query catches pooling
  instead; in a world where pooled receipts come from known payers, nothing
  would.
- This change was made **after** seeing the test world's false positives. That is
  selection on the evaluation set, and it is why seeds 28-30 are reported as
  held-out draws.
