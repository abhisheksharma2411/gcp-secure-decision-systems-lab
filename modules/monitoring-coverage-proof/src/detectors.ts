// The detectors people already have, used here as negative controls. Each is a
// reasonable thing to run. None of them measures coverage, and the experiment
// shows which planted gaps each one misses.
//
//   alert-volume       daily alert count outside a mean +/- 3 sd band
//   total-row-floor    monitored rows per day below 85% of the baseline mean
//                      (the shape of a "volume" data-quality rule)
//   metric-absence     a per-code ingest series that wrote data, then went silent
//                      for a whole day (Cloud Monitoring's absence condition needs
//                      at least one data point before it can fire)
//   per-source-rows    raw monitored rows per (day, source) differ from ledger rows

import type { Alert, LedgerTx, MonitoredRow } from "./types.ts";

export type DetectorId = "alert-volume" | "total-row-floor" | "metric-absence" | "per-source-rows";

export interface DetectorResult {
  id: DetectorId;
  /** Days, at or after `fromDay`, on which the detector would have fired. */
  firedDays: string[];
}

function mean(xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}
function sd(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export interface AlertSeries {
  days: string[];
  counts: number[];
  baselineMean: number;
  low: number;
  high: number;
}

export function alertSeries(alerts: Alert[], days: string[], fromDay: string): AlertSeries {
  const counts = days.map((d) => alerts.filter((a) => a.day === d).length);
  const base = counts.filter((_, i) => days[i] < fromDay);
  const m = mean(base);
  const s = sd(base);
  return { days, counts, baselineMean: m, low: m - 3 * s, high: m + 3 * s };
}

export function alertVolume(alerts: Alert[], days: string[], fromDay: string): DetectorResult {
  const s = alertSeries(alerts, days, fromDay);
  const fired = days.filter((d, i) => d >= fromDay && (s.counts[i] < s.low || s.counts[i] > s.high));
  return { id: "alert-volume", firedDays: fired };
}

export function totalRowFloor(store: MonitoredRow[], days: string[], fromDay: string): DetectorResult {
  const counts = days.map((d) => store.filter((r) => r.day === d).length);
  const base = counts.filter((_, i) => days[i] < fromDay);
  const floor = 0.85 * mean(base);
  return { id: "total-row-floor", firedDays: days.filter((d, i) => d >= fromDay && counts[i] < floor) };
}

/**
 * Absence is judged on ARRIVAL time, the way a metric is written: a late feed
 * looks exactly like a dead one until it arrives. A series that never wrote a
 * point cannot fire, which is why a brand-new code is invisible to it.
 */
export function metricAbsence(store: MonitoredRow[], days: string[], fromDay: string): DetectorResult {
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const seen = new Map<string, Set<number>>(); // code -> arrival-day indexes with data
  for (const r of store) {
    const i = dayIndex.get(r.day);
    if (i === undefined) continue;
    const arrivalDay = i + Math.floor(r.arrivedAtHour / 24);
    const set = seen.get(r.code) ?? new Set<number>();
    set.add(arrivalDay);
    seen.set(r.code, set);
  }
  const fired = new Set<string>();
  for (const set of seen.values()) {
    const first = Math.min(...set);
    days.forEach((d, i) => {
      if (i > first && d >= fromDay && !set.has(i)) fired.add(d);
    });
  }
  return { id: "metric-absence", firedDays: [...fired].sort() };
}

export function perSourceRows(ledger: LedgerTx[], store: MonitoredRow[], days: string[], fromDay: string): DetectorResult {
  const key = (day: string, source: string): string => `${day}/${source}`;
  const l = new Map<string, number>();
  const s = new Map<string, number>();
  // Codes the inventory exempts never enter monitoring, so a fair per-source
  // check leaves them out of the ledger side too.
  for (const t of ledger) if (t.code !== "INT_TRANSFER") l.set(key(t.day, t.source), (l.get(key(t.day, t.source)) ?? 0) + 1);
  for (const r of store) s.set(key(r.day, r.source), (s.get(key(r.day, r.source)) ?? 0) + 1);
  const fired = new Set<string>();
  for (const [k, n] of l) {
    const day = k.split("/")[0];
    if (day >= fromDay && (s.get(k) ?? 0) !== n) fired.add(day);
  }
  return { id: "per-source-rows", firedDays: [...fired].sort() };
}
