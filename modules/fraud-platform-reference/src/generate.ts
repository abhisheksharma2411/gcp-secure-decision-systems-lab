// A deterministic synthetic world: transactions, ground truth, and — the part
// that matters — the instant at which each label first becomes usable.
//
// The label model is the reason this file exists. Three sources, three very
// different delays, and one of them manufactures a label by timeout rather
// than by observation. A platform that ignores the difference will measure
// itself against labels it invented.
//
// Nothing here is a measurement. Rates, amounts and delays are assumptions,
// listed in docs/MODEL.md.

import { intBetween, longTail, makeRng } from "./rng.ts";
import type { GroundTruth, Ms, Txn } from "./types.ts";

/** 2026-01-01T00:00:00Z, written as a literal so no clock is ever read. */
export const T0: Ms = 1_767_225_600_000;

export const DAY = 86_400_000;
export const HOUR = 3_600_000;

export interface WorldConfig {
  readonly seed: number;
  readonly entities: number;
  readonly days: number;
  /** Share of entities that are compromised at some point in the period. */
  readonly compromiseRate: number;
  /** Share of frauds the cardholder eventually disputes. */
  readonly disputeRate: number;
  /** Median delay from a fraudulent transaction to the cardholder's dispute. */
  readonly disputeMedianMs: number;
  /**
   * How long an undisputed transaction waits before the platform calls it
   * genuine. This is a policy constant, not an observation.
   */
  readonly assumeGenuineAfterMs: number;
  /** Turnaround on a case an investigator actually works. */
  readonly investigationMs: number;
  /** Minimum amount that makes a transaction eligible for investigation. */
  readonly investigateAboveMinor: number;
  /** Share of eligible transactions an investigator gets to. */
  readonly investigateShare: number;
  /** Share of entities whose first transaction falls late in the period. */
  readonly newEntityShare: number;
  /** Earliest day a late-arriving entity can appear. */
  readonly newEntityFromDay: number;
}

export const DEFAULT_WORLD: WorldConfig = {
  seed: 20_261_015,
  entities: 1_200,
  days: 84,
  compromiseRate: 0.10,
  disputeRate: 0.75,
  disputeMedianMs: 14 * DAY,
  assumeGenuineAfterMs: 45 * DAY,
  investigationMs: 4 * HOUR,
  investigateAboveMinor: 60_000,
  investigateShare: 0.35,
  newEntityShare: 0.06,
  newEntityFromDay: 58,
};

export type AttackShape = "CARD_TESTING" | "ACCOUNT_TAKEOVER";

export interface World {
  readonly config: WorldConfig;
  readonly txns: readonly Txn[];
  readonly truth: ReadonlyMap<string, GroundTruth>;
  readonly compromised: readonly { entityId: string; atMs: Ms; shape: AttackShape }[];
}

/**
 * Build the world.
 *
 * Each entity draws from its own generator stream, so adding an entity does
 * not move the transactions of the entities before it. That property is what
 * makes the sweeps in `scripts/report.ts` comparable to one another.
 */
export function generateWorld(config: WorldConfig = DEFAULT_WORLD): World {
  const txns: Txn[] = [];
  const truth = new Map<string, GroundTruth>();
  const compromised: { entityId: string; atMs: Ms; shape: AttackShape }[] = [];
  const endMs = T0 + config.days * DAY;

  for (let e = 0; e < config.entities; e += 1) {
    const entityId = `ent-${String(e).padStart(5, "0")}`;
    const rng = makeRng(config.seed + e * 7919);
    const ratePerDay = 0.3 + rng() * 2.7;
    const meanAmount = 1_200 + Math.round(rng() ** 2 * 24_000);
    const homeDevice = `dev-${String(e).padStart(5, "0")}-a`;
    const merchantPool = 3 + Math.floor(rng() * 6);

    // Genuine traffic: exponential inter-arrival at the entity's own rate.
    // A few entities appear only late in the period. An entity with no history
    // is not a quiet entity, and the serving path has to say which it has.
    const late = rng() < config.newEntityShare;
    let t = late
      ? T0 + Math.floor((config.newEntityFromDay + rng() * (config.days - config.newEntityFromDay - 2)) * DAY)
      : T0 + Math.floor(rng() * DAY);
    let n = 0;
    while (t < endMs) {
      const amount = Math.max(
        100,
        Math.round(meanAmount * (0.35 + rng() * 1.4) * (rng() < 0.04 ? 4 : 1)),
      );
      const txnId = `txn-${entityId}-g${String(n).padStart(4, "0")}`;
      txns.push({
        txnId,
        entityId,
        deviceId: rng() < 0.08 ? `${homeDevice}-alt${intBetween(rng, 1, 2)}` : homeDevice,
        merchantId: `mch-${intBetween(rng, 0, merchantPool - 1)}-${e % 37}`,
        amountMinor: amount,
        eventTimeMs: t,
      });
      truth.set(txnId, labelFor(txnId, false, amount, t, config, rng));
      n += 1;
      t += Math.max(60_000, Math.round(-Math.log(Math.max(rng(), 1e-9)) * (DAY / ratePerDay)));
    }

    if (rng() >= config.compromiseRate) continue;

    // Compromise: a burst from a device the entity has never used.
    const shape: AttackShape = rng() < 0.55 ? "CARD_TESTING" : "ACCOUNT_TAKEOVER";
    const atMs = T0 + Math.floor((8 + rng() * (config.days - 16)) * DAY);
    compromised.push({ entityId, atMs, shape });
    const badDevice = `dev-${String(e).padStart(5, "0")}-x${intBetween(rng, 10, 99)}`;
    const count = shape === "CARD_TESTING" ? intBetween(rng, 6, 24) : intBetween(rng, 2, 6);
    const spanMs = shape === "CARD_TESTING" ? intBetween(rng, HOUR, 6 * HOUR)
      : intBetween(rng, 2 * HOUR, 30 * HOUR);
    for (let k = 0; k < count; k += 1) {
      const at = atMs + Math.round((k / Math.max(count - 1, 1)) * spanMs);
      if (at >= endMs) break;
      const amount = shape === "CARD_TESTING"
        ? intBetween(rng, 100, 1_400)
        : Math.round(meanAmount * (2.5 + rng() * 6));
      const txnId = `txn-${entityId}-f${String(k).padStart(4, "0")}`;
      txns.push({
        txnId,
        entityId,
        deviceId: badDevice,
        merchantId: `mch-${intBetween(rng, 100, 100 + (shape === "CARD_TESTING" ? 40 : 4))}-x`,
        amountMinor: amount,
        eventTimeMs: at,
      });
      truth.set(txnId, labelFor(txnId, true, amount, at, config, rng));
    }
  }

  txns.sort((a, b) => a.eventTimeMs - b.eventTimeMs || (a.txnId < b.txnId ? -1 : 1));
  return { config, txns, truth, compromised };
}

/**
 * When the platform can first know what this transaction was.
 *
 * Three paths, and only the first two are observations:
 *
 *   INVESTIGATOR     a person worked the case. Hours. Rare, and only for
 *                    transactions large enough to be worth the time, which is
 *                    the selection bias.
 *   DISPUTE          the cardholder complained. Weeks, long-tailed, and it can
 *                    only ever produce a fraud label.
 *   ASSUMED_GENUINE  nobody complained before a timer expired. This is not an
 *                    observation. Every fraud nobody disputed arrives in the
 *                    training set carrying this label, and it is wrong.
 */
function labelFor(
  txnId: string,
  fraud: boolean,
  amountMinor: number,
  eventTimeMs: Ms,
  config: WorldConfig,
  rng: () => number,
): GroundTruth {
  const investigated =
    amountMinor >= config.investigateAboveMinor && rng() < config.investigateShare;
  if (investigated) {
    return {
      txnId,
      actualFraud: fraud,
      labelFraud: fraud,
      labelSource: "INVESTIGATOR",
      knownAtMs: eventTimeMs + config.investigationMs,
    };
  }
  if (fraud && rng() < config.disputeRate) {
    return {
      txnId,
      actualFraud: true,
      labelFraud: true,
      labelSource: "DISPUTE",
      knownAtMs: eventTimeMs + longTail(rng, config.disputeMedianMs, 1.6),
    };
  }
  return {
    txnId,
    actualFraud: fraud,
    // The label the platform will read. For an undisputed fraud it is wrong.
    labelFraud: false,
    labelSource: "ASSUMED_GENUINE",
    knownAtMs: eventTimeMs + config.assumeGenuineAfterMs,
  };
}
