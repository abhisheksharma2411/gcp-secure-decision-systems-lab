// A model of the transaction-monitoring pipeline: feeds deliver ledger rows, a
// normaliser maps ledger codes to monitored types, rules evaluate rows and raise
// alerts. In the Google Cloud design these are Pub/Sub, Dataflow and a rules
// stage writing to BigQuery; here they are plain functions.
//
// Three places lose transactions silently, and they are the three planted gaps:
//   1. a feed that stops delivering            (G2, G5)
//   2. a code the normaliser has no mapping for (G1) - the row is dropped
//   3. a rule filter that excludes rows         (G3) - the row lands but nobody looks
// None of the three raises an error. That is the point.

import type { Alert, LedgerTx, MonitoredRow, MonitoredType, SourceId, TxCode } from "./types.ts";

export type RuleKind = "amount" | "velocity" | "none";

export interface Rule {
  id: string;
  appliesTo: MonitoredType[];
  /** Rows below this amount are not evaluated by the rule at all. */
  minAmountMinor: number;
  kind: RuleKind;
  /** amount: alert when a row is at or above this. velocity: alert at this many rows per party-day. none: never alerts. */
  threshold: number;
  /** If set, the rule stops evaluating from this day on (a "paused" rule). */
  pausedFrom?: string;
  /** If set, from this day the rule's amount floor is raised: a filter change nobody announces. */
  raisedFloor?: { fromDay: string; minAmountMinor: number };
  /** If set, from this day the rule evaluates only these types: a rescope that keeps the rule's name. */
  rescoped?: { fromDay: string; appliesTo: MonitoredType[] };
}

export interface FeedFault {
  /** The feed delivers nothing from this day on. */
  stoppedFrom?: string;
  /** Rows of this day arrive this many hours late. */
  late?: { day: string; hours: number };
  /** From `fromDay`, lose one row in `every` of `dropCode`, and replay as many rows of `dupCode`. */
  offsetting?: { fromDay: string; dropCode: TxCode; dupCode: TxCode; every: number };
}

export interface PipelineConfig {
  codeMap: Partial<Record<TxCode, MonitoredType>>;
  rules: Rule[];
  feedFaults: Partial<Record<SourceId, FeedFault>>;
}

/** The baseline mapping: every code that exists in the baseline world, except the internal transfer. */
export const BASE_CODE_MAP: Readonly<Partial<Record<TxCode, MonitoredType>>> = {
  CARD_POS: "card_purchase",
  CARD_ATM: "cash_withdrawal",
  ACH_DOM_CR: "ach_domestic",
  ACH_DOM_DR: "ach_domestic",
  ACH_INTL: "ach_international",
  WIRE_DOM: "wire_domestic",
  WIRE_INTL: "wire_international",
  P2P_NETWORK: "p2p",
  RDC_DEPOSIT: "check_deposit",
};

export const BASE_RULES: readonly Rule[] = [
  { id: "R-CARD-LARGE", appliesTo: ["card_purchase"], minAmountMinor: 0, kind: "amount", threshold: 18_000 },
  { id: "R-ATM-CASH", appliesTo: ["cash_withdrawal"], minAmountMinor: 0, kind: "amount", threshold: 70_000 },
  { id: "R-ACH-VELOCITY", appliesTo: ["ach_domestic", "ach_international"], minAmountMinor: 0, kind: "velocity", threshold: 6 },
  { id: "R-WIRE-LARGE", appliesTo: ["wire_domestic", "wire_international"], minAmountMinor: 0, kind: "amount", threshold: 6_000_000 },
  { id: "R-P2P-VELOCITY", appliesTo: ["p2p"], minAmountMinor: 0, kind: "velocity", threshold: 5 },
  { id: "R-RDC-NEAR-LIMIT", appliesTo: ["check_deposit"], minAmountMinor: 0, kind: "amount", threshold: 900_000 },
  // A record-level check that touches every row and raises no alert. It exists so
  // that "some rule evaluated this row" and "the rule we said monitors it did" are
  // different statements - scenario G7 depends on the difference.
  {
    id: "R-RECORD-CHECK",
    appliesTo: ["card_purchase", "cash_withdrawal", "ach_domestic", "ach_international", "wire_domestic", "wire_international", "p2p", "check_deposit"],
    minAmountMinor: 0, kind: "none", threshold: 0,
  },
];

export function baseConfig(): PipelineConfig {
  return {
    codeMap: { ...BASE_CODE_MAP },
    rules: BASE_RULES.map((r) => ({ ...r, appliesTo: [...r.appliesTo] })),
    feedFaults: {},
  };
}

function deliver(ledger: LedgerTx[], cfg: PipelineConfig): { tx: LedgerTx; arrivedAtHour: number }[] {
  const out: { tx: LedgerTx; arrivedAtHour: number }[] = [];
  // Offsetting faults need a per-source, per-day count of dropped rows.
  const dropped = new Map<string, number>();
  ledger.forEach((tx, i) => {
    const fault = cfg.feedFaults[tx.source];
    const baseHour = 1 + (i % 22); // streaming: rows land through the day
    if (fault?.stoppedFrom !== undefined && tx.day >= fault.stoppedFrom) return;
    const off = fault?.offsetting;
    if (off && tx.day >= off.fromDay && tx.code === off.dropCode && i % off.every === 0) {
      const k = `${tx.source}|${tx.day}`;
      dropped.set(k, (dropped.get(k) ?? 0) + 1);
      return;
    }
    const lateHours = fault?.late && fault.late.day === tx.day ? fault.late.hours : 0;
    out.push({ tx, arrivedAtHour: baseHour + lateHours });
  });
  // Replay: re-deliver as many rows of dupCode as were dropped, same day, same source.
  for (const [source, fault] of Object.entries(cfg.feedFaults)) {
    const off = fault?.offsetting;
    if (!off) continue;
    for (const [k, n] of dropped) {
      const [droppedSource, day] = k.split("|");
      if (droppedSource !== source) continue;
      const candidates = ledger.filter((t) => t.source === source && t.day === day && t.code === off.dupCode);
      for (let j = 0; j < n && j < candidates.length; j++) {
        out.push({ tx: candidates[j], arrivedAtHour: 23 });
      }
    }
  }
  return out;
}

function ruleActive(rule: Rule, day: string): boolean {
  return rule.pausedFrom === undefined || day < rule.pausedFrom;
}

function scopeOn(rule: Rule, day: string): MonitoredType[] {
  return rule.rescoped && day >= rule.rescoped.fromDay ? rule.rescoped.appliesTo : rule.appliesTo;
}

function floorOn(rule: Rule, day: string): number {
  return rule.raisedFloor && day >= rule.raisedFloor.fromDay ? rule.raisedFloor.minAmountMinor : rule.minAmountMinor;
}

/** Run the pipeline over the whole month. Returns the monitoring store and the alerts. */
export function runPipeline(
  ledger: LedgerTx[],
  cfg: PipelineConfig,
): { rows: MonitoredRow[]; alerts: Alert[] } {
  const rows: MonitoredRow[] = [];
  for (const { tx, arrivedAtHour } of deliver(ledger, cfg)) {
    const monitoredType = cfg.codeMap[tx.code];
    if (monitoredType === undefined) continue; // no mapping: dropped, and nothing says so
    const evaluatedBy = cfg.rules
      .filter((r) => ruleActive(r, tx.day) && scopeOn(r, tx.day).includes(monitoredType) && tx.amountMinor >= floorOn(r, tx.day))
      .map((r) => r.id);
    rows.push({
      txId: tx.id,
      source: tx.source,
      code: tx.code,
      monitoredType,
      day: tx.day,
      amountMinor: tx.amountMinor,
      partyId: tx.partyId,
      arrivedAtHour,
      evaluatedBy,
    });
  }
  return { rows, alerts: raiseAlerts(rows, cfg.rules) };
}

function raiseAlerts(rows: MonitoredRow[], rules: Rule[]): Alert[] {
  const alerts: Alert[] = [];
  const velocity = new Map<string, { n: number; source: MonitoredRow["source"] }>();
  for (const row of rows) {
    for (const ruleId of row.evaluatedBy) {
      const rule = rules.find((r) => r.id === ruleId);
      if (!rule) continue;
      if (rule.kind === "amount" && row.amountMinor >= rule.threshold) {
        alerts.push({ ruleId, day: row.day, partyId: row.partyId, source: row.source });
      }
      if (rule.kind === "velocity") {
        const k = `${ruleId}|${row.day}|${row.partyId}`;
        const v = velocity.get(k) ?? { n: 0, source: row.source };
        v.n += 1;
        velocity.set(k, v);
      }
    }
  }
  for (const [k, v] of velocity) {
    const [ruleId, day, partyId] = k.split("|");
    const rule = rules.find((r) => r.id === ruleId);
    if (rule && v.n >= rule.threshold) alerts.push({ ruleId, day, partyId, source: v.source });
  }
  return alerts;
}
