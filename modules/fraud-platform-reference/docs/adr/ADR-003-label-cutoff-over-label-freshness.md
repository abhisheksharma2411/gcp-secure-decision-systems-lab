# ADR-003: Cut the training window where the labels have matured

## Context

Labels arrive late. An investigator's disposition takes hours, a cardholder's
dispute takes weeks, and a transaction nobody disputed is called genuine only
when a timer expires — in this module, 45 days after the event.

That leaves a choice about where to end the training window relative to the
day the model is built.

## Options considered

**A. Train on the most recent data available**, taking whatever labels exist.

**B. Train on a window old enough that its labels have matured**, accepting
that the model is weeks behind the traffic it will score.

**C. Weight or impute the unlabelled rows** and train on everything.

## Decision

**B.** `DEFAULT_PIPELINE` trains on days 0 to 21 with a label cutoff on day 73,
so every row's label has had the full 45 days to arrive. The model then scores
transactions on days 70 to 77 — between 49 and 77 days after the data it was
fitted to.

## Why

A is wrong in a way that is easy to miss, because the symptom is not missing
data. It is a changed class balance. The sweep in `results/report.md` holds the
cutoff fixed and moves only the end of the training window:

| window ends | rows | positives | positive share | online precision |
|---:|---:|---:|---:|---:|
| day 21 | 39,586 | 157 | 0.40% | 0.2028 |
| day 49 | 53,101 | 463 | 0.87% | 0.1384 |
| day 70 | 53,280 | 519 | 0.97% | 0.1229 |

The later windows look bigger and richer in fraud. They are neither. The
negative label is the one made by a timer, so a fresher cut withholds negatives
and keeps positives, and the apparent fraud rate more than doubles for reasons
that have nothing to do with fraud. Online precision falls by 40% across that
range.

C was rejected because every imputation available here encodes the answer. The
rows missing a label are disproportionately recent and disproportionately
genuine-by-eventual-timeout; filling them with the majority class reproduces
the timer, and modelling them as uncertain requires a model of the label
process, which is the thing being assumed.

## Cost

The shipped model is at least seven weeks behind the traffic it scores, which
is a real and unattractive property. Against an adversary that changes weekly
it would be badly stale. The mitigations are not in this module: investigator
feedback as a fast, biased supplement (the `investigator-labels-only` control
shows what happens when it is used *alone* — 126 training rows, recall 0.155),
rules as the instrument that can be changed in an afternoon, and shadow
evaluation of a challenger fitted to whatever newer labels exist.

## Conditions that would change this

If the label mix changed — a channel where most outcomes are confirmed within
days, say — the cutoff should move with it, and the quantity to watch is the
share of each window's rows whose labels have arrived, not the calendar. The
training manifest records the cutoff for exactly this reason.
