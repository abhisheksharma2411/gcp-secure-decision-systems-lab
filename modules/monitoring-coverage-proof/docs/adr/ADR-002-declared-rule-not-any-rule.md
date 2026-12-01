# ADR-002: A row counts as screened only if a rule the inventory names evaluated it

## Status

Accepted. The distinction was in the code from the start; for a while no test
depended on it.

## Context

The obvious definition of *screened* is "at least one rule evaluated this row".
`coverage.ts` used the narrower definition below from its first version, and
the mutation `any-rule-counts` was written to prove the difference mattered.
On its first run it reddened **no scenario**. In the original rule set every
rule that touched a row was also the rule the inventory named, so the two
definitions could not disagree, and the distinction was untested.

A record-level check was then added to the rule set - one that touches every
row and never alerts, the shape of a format or completeness check. Under the
obvious definition every row is now screened, always, and the coverage check
can no longer see a paused rule (G6), a raised filter floor (G3) or a rule
quietly rescoped to a narrower type (G7, added at the same time).

## Decision

The inventory names the rules that monitor each (source, code) pair. A row is
screened only if one of *those* rules evaluated it. The mutation
`any-rule-counts` restores the obvious definition and must redden G3, G6, G7
and GALL.

## Alternative considered

**Exclude non-alerting rules from the count.** Simpler, and it fixes the
record-check case.

## Why not

It fixes the example rather than the error. G7 is the case that matters: the
ACH velocity rule keeps its name and keeps evaluating international ACH, so it
is an alerting rule, and it is "covering ACH" in every report keyed on the
rule's name. Only a claim at the level of the ledger code - *this rule
monitors ACH_DOM_CR* - can be checked and found false.

## What it costs

The inventory has to be kept at ledger-code granularity, and every rule change
has to update it. A rule rename breaks coverage until the inventory follows.
That coupling is the point, and it is real maintenance work.
