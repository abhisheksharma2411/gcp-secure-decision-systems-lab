// Deadline arithmetic. Pure functions, no clock, no I/O.
//
// This file is the argument of the article in about eighty lines. A deadline
// is not a thing you measure after the fact; it is a quantity that each stage
// spends, and the last thing it has to pay for is the fallback.

import type { Stage } from "./types.ts";

/**
 * How one decision is allowed to spend its deadline.
 *
 * `fallbackReserveMs` is the part of the budget that is never offered to a
 * dependency. It exists so that the decision to give up can itself be taken
 * and emitted before the deadline, rather than discovered after it.
 */
export interface Budget {
  /** Absolute wall-clock deadline in milliseconds. */
  readonly deadlineMs: number;
  /** Time held back so the fallback path can run and emit. */
  readonly fallbackReserveMs: number;
  /** Nominal allowance per stage, before propagation clips it. */
  readonly stageBudgetMs: Readonly<Record<Stage, number>>;
}

/** What `planStage` decided to do with a stage. */
export type StartMode =
  /** Full nominal allowance available. */
  | "START"
  /** Less than nominal remains; the call gets a shortened timeout. */
  | "START_CLIPPED"
  /** Only the reserve is left. Do not start; fall back now. */
  | "SKIP_NO_BUDGET";

export interface StagePlan {
  readonly mode: StartMode;
  /** The timeout to hand the dependency. Zero when skipping. */
  readonly allowanceMs: number;
  /** Budget left at the moment of the decision, for the trace. */
  readonly remainingMs: number;
}

/** Time left before the deadline. Negative once it has passed. */
export function remainingMs(budget: Budget, nowMs: number): number {
  return budget.deadlineMs - nowMs;
}

/**
 * Decide whether to start a stage, and with what timeout.
 *
 * Three rules, in order, and the order is the contract:
 *
 *  1. If what remains covers the nominal allowance *and* the reserve, run the
 *     stage normally.
 *  2. If what remains is more than the reserve but less than that, run the
 *     stage with a shortened timeout equal to the surplus over the reserve.
 *     This is deadline propagation: the timeout handed to a dependency is
 *     derived from the time this decision actually has left, never from a
 *     constant in a config file.
 *  3. Otherwise do not start. Starting would consume the reserve, and the
 *     reserve is what pays for the answer we are still obliged to give.
 *
 * Rule 3 is the one that is usually missing. A system without it does not
 * fail to fall back; it falls back late, which for a deadline is the same as
 * not at all.
 */
export function planStage(budget: Budget, stage: Stage, nowMs: number): StagePlan {
  const rem = remainingMs(budget, nowMs);
  const nominal = budget.stageBudgetMs[stage];
  if (rem >= nominal + budget.fallbackReserveMs) {
    return { mode: "START", allowanceMs: nominal, remainingMs: rem };
  }
  const surplus = rem - budget.fallbackReserveMs;
  if (surplus > 0) {
    return { mode: "START_CLIPPED", allowanceMs: surplus, remainingMs: rem };
  }
  return { mode: "SKIP_NO_BUDGET", allowanceMs: 0, remainingMs: rem };
}

/**
 * Is this budget self-consistent?
 *
 * A budget whose stages plus reserve exceed the deadline is not a budget, it
 * is a wish. The check is cheap and belongs at configuration load, not at
 * request time, which is why it is exported separately.
 */
export function budgetSlackMs(budget: Budget, startedAtMs: number): number {
  const total = (Object.values(budget.stageBudgetMs) as number[])
    .reduce((a, b) => a + b, 0);
  return budget.deadlineMs - startedAtMs - total - budget.fallbackReserveMs;
}

export function isFeasible(budget: Budget, startedAtMs: number): boolean {
  return budgetSlackMs(budget, startedAtMs) >= 0;
}

/** Build an absolute budget from a relative one. */
export function budgetFrom(
  startedAtMs: number,
  totalMs: number,
  fallbackReserveMs: number,
  stageBudgetMs: Readonly<Record<Stage, number>>,
): Budget {
  return {
    deadlineMs: startedAtMs + totalMs,
    fallbackReserveMs,
    stageBudgetMs,
  };
}
