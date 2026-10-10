// A local model of a wide-column online feature store.
//
// It models three things that matter to a deadline and nothing else:
// which node a row key lands on, how old the row is, and how long the read
// takes. See ../docs/MODEL.md for everything it leaves out.

import type { FeatureRow } from "./types.ts";
import type { LatencyProfile } from "./latency.ts";
import { draw, scaled } from "./latency.ts";

/**
 * How the row key is assembled.
 *
 * Bigtable's schema-design guidance names the second of these as a pattern to
 * avoid: row keys that start with a timestamp push sequential writes onto a
 * single node and create a hotspot. The two options are here so the cost can
 * be measured rather than asserted.
 */
export type RowKeyDesign =
  /** entity first, then the window: reads for one entity are contiguous. */
  | "ENTITY_FIRST"
  /** window first, then the entity: every current-window key shares a prefix. */
  | "TIME_FIRST";

export function buildRowKey(
  design: RowKeyDesign,
  entityId: string,
  windowStartMs: number,
): string {
  return design === "ENTITY_FIRST"
    ? `${entityId}#${windowStartMs}`
    : `${windowStartMs}#${entityId}`;
}

/** A stable, tiny string hash. Not cryptographic; it only has to be the same everywhere. */
export function hash32(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Which node serves a key.
 *
 * A real deployment splits a contiguous key space into tablets by range, so
 * the node is a function of the key's *prefix*, not of a hash of the whole
 * key. That is exactly why a time-first key concentrates: every key written in
 * the same window shares its leading segment and therefore its range.
 */
export function nodeFor(rowKey: string, nodes: number): number {
  const prefix = rowKey.split("#")[0] ?? rowKey;
  return hash32(prefix) % nodes;
}

export interface StoreConfig {
  readonly nodes: number;
  readonly design: RowKeyDesign;
  readonly profile: LatencyProfile;
  /**
   * Share of a run's reads above which a node is treated as hot.
   * A node serving more than its even share by this factor slows down.
   */
  readonly hotThresholdFactor: number;
  /** Latency multiplier applied to reads served by a hot node. */
  readonly hotPenalty: number;
  /**
   * Extra milliseconds on the first read after a period of inactivity.
   * Bigtable's performance guidance says cold starts and low QPS raise
   * latency while connections are re-established.
   */
  readonly coldStartMs: number;
}

export interface ReadResult {
  readonly rowKey: string;
  readonly node: number;
  readonly hot: boolean;
  readonly row: FeatureRow | null;
  /** What the read would take if allowed to finish. */
  readonly serviceTimeMs: number;
}

export class OnlineFeatureStore {
  readonly config: StoreConfig;
  private readonly rows = new Map<string, FeatureRow>();
  /** Reads served per node, for the hot-node determination. */
  readonly nodeReads: number[];
  private warm = false;
  /** Reads that landed on a node judged hot at the time of the read. */
  hotReads = 0;

  constructor(config: StoreConfig) {
    this.config = config;
    this.nodeReads = new Array(config.nodes).fill(0) as number[];
  }

  put(entityId: string, windowStartMs: number, row: Omit<FeatureRow, "rowKey">): void {
    const rowKey = buildRowKey(this.config.design, entityId, windowStartMs);
    this.rows.set(rowKey, { ...row, rowKey });
  }

  /** Mark the store as having been idle, so the next read pays the cold start. */
  goCold(): void {
    this.warm = false;
  }

  /**
   * A point read.
   *
   * The caller decides what to do about the time this takes; the store only
   * reports it. That split is deliberate — a store that enforced its own
   * timeout would hide the propagation this module exists to show.
   */
  read(
    entityId: string,
    windowStartMs: number,
    rng: () => number,
    totalExpectedReads: number,
  ): ReadResult {
    const rowKey = buildRowKey(this.config.design, entityId, windowStartMs);
    const node = nodeFor(rowKey, this.config.nodes);
    const evenShare = totalExpectedReads / this.config.nodes;
    const current = this.nodeReads[node] ?? 0;
    const hot = evenShare > 0
      && current >= evenShare * this.config.hotThresholdFactor;
    this.nodeReads[node] = current + 1;
    if (hot) this.hotReads += 1;

    const profile = hot
      ? scaled(this.config.profile, this.config.hotPenalty)
      : this.config.profile;
    let serviceTimeMs = draw(profile, rng);
    if (!this.warm) {
      serviceTimeMs += this.config.coldStartMs;
      this.warm = true;
    }

    return {
      rowKey,
      node,
      hot,
      row: this.rows.get(rowKey) ?? null,
      serviceTimeMs,
    };
  }

  /** Spread of reads across nodes, for the report. */
  loadProfile(): { node: number; reads: number }[] {
    return this.nodeReads.map((reads, node) => ({ node, reads }));
  }
}

/** The window a timestamp belongs to, given a window size. */
export function windowStart(atMs: number, windowMs: number): number {
  return Math.floor(atMs / windowMs) * windowMs;
}
