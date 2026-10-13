// The online store: the half of the platform that answers in milliseconds and
// is therefore always describing the past.
//
// A feature view "stores and periodically refreshes" its data. Periodically is
// the operative word: between refreshes the row is a statement about an
// instant that has already gone by, and the serving path has to know how far
// gone by. Every row here carries `asOfMs` separately from `publishedAtMs`,
// because those two instants are not the same and the gap between them is the
// thing worth measuring.

import { buildEventView, featuresAsOf, type EventView, type Leak } from "./features.ts";
import { DAY, T0 } from "./generate.ts";
import type { Ms, OnlineRow } from "./types.ts";

export interface StoreConfig {
  /** How often the materialisation job publishes a new row. */
  readonly refreshMs: number;
  /** Floor on how far behind a published row is. */
  readonly baseLagMs: number;
  /**
   * Additional lag, in milliseconds, per event in the key's trailing day.
   *
   * This is the hot-key model: refresh work scales with the key's event
   * volume, so the busiest entity publishes the oldest row. The constant is an
   * assumption, not a measurement, and it is the one that decides how much of
   * the article's freshness result is mechanism and how much is arithmetic.
   */
  readonly lagMsPerEvent: number;
  readonly maxLagMs: number;
  /**
   * If set, the pipeline stops advancing at this instant: no row published
   * afterwards describes anything later than this. Dependency degradation.
   */
  readonly frozenAfterMs: Ms | null;
}

export const DEFAULT_STORE: StoreConfig = {
  refreshMs: 5 * 60_000,
  baseLagMs: 60_000,
  lagMsPerEvent: 45_000,
  maxLagMs: 45 * 60_000,
  frozenAfterMs: null,
};

export class OnlineFeatureStore {
  readonly config: StoreConfig;
  private readonly view: EventView;
  private readonly leak: Leak;
  reads = 0;
  misses = 0;

  constructor(view: EventView, config: StoreConfig = DEFAULT_STORE, leak: Leak = "NONE") {
    this.view = view;
    this.config = config;
    this.leak = leak;
  }

  /** The most recent publication instant at or before `atMs`. */
  publishInstant(atMs: Ms): Ms {
    return T0 + Math.floor((atMs - T0) / this.config.refreshMs) * this.config.refreshMs;
  }

  /** How far behind the entity's row is when it is published at `publishedAtMs`. */
  lagFor(entityId: string, publishedAtMs: Ms): number {
    const idx = this.view.byEntity.get(entityId);
    if (!idx) return this.config.baseLagMs;
    let n = 0;
    const from = publishedAtMs - DAY;
    for (const t of idx.times) {
      if (t >= from && t < publishedAtMs) n += 1;
      else if (t >= publishedAtMs) break;
    }
    const lag = this.config.baseLagMs + n * this.config.lagMsPerEvent;
    return Math.min(lag, this.config.maxLagMs);
  }

  /**
   * The instant the row served at `atMs` describes, or null if no row exists.
   *
   * Separated from `read` because the offline side needs exactly this and
   * nothing else: to reproduce what serving saw, a training job needs the
   * instant, not the values. Counters are not touched here, so an offline
   * replay does not pollute the online read statistics.
   */
  asOfAt(entityId: string, atMs: Ms): Ms | null {
    const published = this.publishInstant(atMs);
    if (published <= T0) return null;
    const lag = this.lagFor(entityId, published);
    let asOf = published - lag;
    if (this.config.frozenAfterMs !== null && asOf > this.config.frozenAfterMs) {
      asOf = this.config.frozenAfterMs;
    }
    if (asOf <= T0) return null;
    const idx = this.view.byEntity.get(entityId);
    if (!idx || idx.times.length === 0 || (idx.times[0] as number) >= asOf) return null;
    return asOf;
  }

  /**
   * Read the row the serving path would see at `atMs`.
   *
   * Returns null when no row has ever been published for this entity, which is
   * a different finding from a stale row and is reported as one.
   */
  read(entityId: string, atMs: Ms): OnlineRow | null {
    this.reads += 1;
    const asOf = this.asOfAt(entityId, atMs);
    if (asOf === null) { this.misses += 1; return null; }
    const fv = featuresAsOf(this.view, entityId, asOf, this.leak);
    return {
      entityId,
      publishedAtMs: this.publishInstant(atMs),
      asOfMs: asOf,
      featureSetVersion: fv.featureSetVersion,
      values: fv.values,
    };
  }
}

/**
 * Rebuild the store's view with everything at or after `instant` removed.
 *
 * Used by the replay path to prove that a historical decision can be
 * reproduced without the events that arrived after it was taken.
 */
export function viewAsOf(view: EventView, instant: Ms): EventView {
  return buildEventView(view.version, view.events.filter((e) => e.eventTimeMs < instant));
}
