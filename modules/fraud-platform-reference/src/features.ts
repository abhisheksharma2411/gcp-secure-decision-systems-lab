// Feature computation, and the boundary that makes it point-in-time correct.
//
// Two implementations live here on purpose.
//
//   featuresAsOf          sorted per-entity arrays, binary search, prefix sums
//   featuresAsOfReference one linear pass over the unsorted global log
//
// They share no arithmetic. The first derives counts and sums from index
// differences into precomputed arrays; the second accumulates them in a loop
// with explicit comparisons. A defect in the index arithmetic cannot hide in
// the scan, which is the point: an oracle that calls the thing it is checking
// is not an oracle.

import { FEATURE_NAMES, type FeatureName, type FeatureVector, type Ms, type Txn } from "./types.ts";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

export const FEATURE_SET_VERSION = "fs-2026.10.1";

/**
 * How a feature builder treats the point-in-time boundary.
 *
 * `NONE` is the contract: strictly earlier than the instant being described.
 * The other two are the two leaks this module measures, and both are modelled
 * on mistakes that are easy to make rather than on mistakes nobody makes.
 */
export type Leak =
  /** Events strictly before `asOfMs`. The correct rule. */
  | "NONE"
  /** `<=` instead of `<`: the transaction being scored counts itself. */
  | "INCLUSIVE"
  /**
   * The window closes an hour after the instant it claims to describe.
   *
   * This is the join-on-the-partition leak: aggregates are materialised per
   * hour or per day and attached to every row in that bucket, so a row early
   * in the bucket silently carries everything that happened later in it.
   */
  | "FUTURE_WINDOW"
  /** No upper bound: the entity's whole history, including its future. */
  | "FULL_HISTORY";

/** How far past the instant a `FUTURE_WINDOW` leak reaches. */
export const LEAK_HORIZON_MS = HOUR_MS;

/** The immutable, versioned event view every other component reads. */
export interface EventView {
  readonly version: string;
  readonly events: readonly Txn[];
  /** Per entity, events sorted ascending by event time. */
  readonly byEntity: ReadonlyMap<string, EntityIndex>;
  /** By transaction id, so replay does not scan the log. */
  readonly byTxn: ReadonlyMap<string, Txn>;
}

export interface EntityIndex {
  readonly times: readonly number[];
  readonly amounts: readonly number[];
  readonly merchants: readonly string[];
  readonly devices: readonly string[];
  /** `amountPrefix[i]` is the sum of the first `i` amounts. */
  readonly amountPrefix: readonly number[];
}

export function buildEventView(version: string, events: readonly Txn[]): EventView {
  const grouped = new Map<string, Txn[]>();
  for (const e of events) {
    const list = grouped.get(e.entityId);
    if (list) list.push(e);
    else grouped.set(e.entityId, [e]);
  }
  const byEntity = new Map<string, EntityIndex>();
  for (const [entityId, list] of grouped) {
    const sorted = [...list].sort((a, b) =>
      a.eventTimeMs - b.eventTimeMs || (a.txnId < b.txnId ? -1 : 1));
    const times = sorted.map((e) => e.eventTimeMs);
    const amounts = sorted.map((e) => e.amountMinor);
    const prefix: number[] = [0];
    for (let i = 0; i < amounts.length; i += 1) {
      prefix.push((prefix[i] as number) + (amounts[i] as number));
    }
    byEntity.set(entityId, {
      times,
      amounts,
      merchants: sorted.map((e) => e.merchantId),
      devices: sorted.map((e) => e.deviceId),
      amountPrefix: prefix,
    });
  }
  const byTxn = new Map<string, Txn>();
  for (const e of events) byTxn.set(e.txnId, e);
  return { version, events, byEntity, byTxn };
}

/** Index of the first element >= `t`. */
function lowerBound(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index of the first element > `t`. */
function upperBound(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function emptyValues(): Record<FeatureName, number> {
  const v = {} as Record<FeatureName, number>;
  for (const n of FEATURE_NAMES) v[n] = 0;
  v.amountRatio7d = 1;
  return v;
}

/**
 * The serving and training path. Everything strictly before `asOfMs`.
 *
 * `leak` exists so that the leak can be measured rather than described. It is
 * `NONE` everywhere except in the negative controls and the experiments that
 * quantify what a leak buys an offline metric.
 */
export function featuresAsOf(
  view: EventView,
  entityId: string,
  asOfMs: Ms,
  leak: Leak = "NONE",
): FeatureVector {
  const idx = view.byEntity.get(entityId);
  const values = emptyValues();
  if (!idx || idx.times.length === 0) {
    return { entityId, asOfMs, featureSetVersion: FEATURE_SET_VERSION, values };
  }

  // The one line the whole article is about.
  const end =
    leak === "FULL_HISTORY" ? idx.times.length
    : leak === "INCLUSIVE" ? upperBound(idx.times, asOfMs)
    : leak === "FUTURE_WINDOW" ? lowerBound(idx.times, asOfMs + LEAK_HORIZON_MS)
    : lowerBound(idx.times, asOfMs);

  const start1h = lowerBound(idx.times, asOfMs - HOUR_MS);
  const start24h = lowerBound(idx.times, asOfMs - DAY_MS);
  const start7d = lowerBound(idx.times, asOfMs - WEEK_MS);

  const hi1h = Math.max(start1h, end);
  const hi24h = Math.max(start24h, end);
  const hi7d = Math.max(start7d, end);

  values.txnCount1h = hi1h - start1h;
  values.txnCount24h = hi24h - start24h;
  values.amountSum1hMinor =
    (idx.amountPrefix[hi1h] as number) - (idx.amountPrefix[start1h] as number);

  const merchants = new Set<string>();
  const devices = new Set<string>();
  for (let i = start24h; i < hi24h; i += 1) {
    merchants.add(idx.merchants[i] as string);
    devices.add(idx.devices[i] as string);
  }
  values.distinctMerchants24h = merchants.size;
  values.distinctDevices24h = devices.size;

  const sum7d = (idx.amountPrefix[hi7d] as number) - (idx.amountPrefix[start7d] as number);
  const n7d = hi7d - start7d;
  const mean7d = n7d > 0 ? sum7d / n7d : 0;
  const mean1h = values.txnCount1h > 0 ? values.amountSum1hMinor / values.txnCount1h : 0;
  values.amountRatio7d = mean7d > 0 && mean1h > 0 ? round6(mean1h / mean7d) : 1;

  return { entityId, asOfMs, featureSetVersion: FEATURE_SET_VERSION, values };
}

/**
 * The reference implementation. One pass over the whole log, no index, no
 * prefix sums, no binary search. Slower by a wide margin and deliberately so.
 */
export function featuresAsOfReference(
  view: EventView,
  entityId: string,
  asOfMs: Ms,
): FeatureVector {
  const values = emptyValues();
  const merchants = new Set<string>();
  const devices = new Set<string>();
  let sum7d = 0;
  let n7d = 0;
  for (const e of view.events) {
    if (e.entityId !== entityId) continue;
    if (!(e.eventTimeMs < asOfMs)) continue;
    const age = asOfMs - e.eventTimeMs;
    if (age <= HOUR_MS) {
      values.txnCount1h += 1;
      values.amountSum1hMinor += e.amountMinor;
    }
    if (age <= DAY_MS) {
      values.txnCount24h += 1;
      merchants.add(e.merchantId);
      devices.add(e.deviceId);
    }
    if (age <= WEEK_MS) {
      sum7d += e.amountMinor;
      n7d += 1;
    }
  }
  values.distinctMerchants24h = merchants.size;
  values.distinctDevices24h = devices.size;
  const mean7d = n7d > 0 ? sum7d / n7d : 0;
  const mean1h = values.txnCount1h > 0 ? values.amountSum1hMinor / values.txnCount1h : 0;
  values.amountRatio7d = mean7d > 0 && mean1h > 0 ? round6(mean1h / mean7d) : 1;
  return { entityId, asOfMs, featureSetVersion: FEATURE_SET_VERSION, values };
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

/**
 * The leakage oracle.
 *
 * It does not recompute anything a second way. It asserts a property: a value
 * that describes an instant must not change when everything at or after that
 * instant is deleted. A builder that reads the future fails this whatever its
 * arithmetic is, and a builder with a broken aggregate still passes it, which
 * is exactly the separation of concerns an oracle needs.
 */
export function leaksFuture(
  view: EventView,
  entityId: string,
  asOfMs: Ms,
  leak: Leak,
): boolean {
  const truncated = buildEventView(
    view.version,
    view.events.filter((e) => e.eventTimeMs < asOfMs),
  );
  const full = featuresAsOf(view, entityId, asOfMs, leak).values;
  const past = featuresAsOf(truncated, entityId, asOfMs, leak).values;
  return FEATURE_NAMES.some((n) => full[n] !== past[n]);
}

export function sameValues(
  a: Readonly<Record<FeatureName, number>>,
  b: Readonly<Record<FeatureName, number>>,
): boolean {
  return FEATURE_NAMES.every((n) => a[n] === b[n]);
}
