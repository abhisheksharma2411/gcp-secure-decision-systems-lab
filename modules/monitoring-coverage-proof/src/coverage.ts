// The coverage check. This is the article's mechanism.
//
// For every closed business day and every (source, ledger code) pair it compares
// three numbers that come from three different places:
//
//   ledger      - what the system of record booked                (the truth)
//   ingested    - distinct transactions that reached monitoring    (did it arrive?)
//   screened    - of those, how many a DECLARED rule evaluated      (did anyone look?)
//
// and holds them to the inventory's written claim. It never reads the pipeline's
// own counters: it counts rows. In BigQuery this is one GROUP BY over a ledger
// export joined to the monitoring store; here it is a Map.
//
// Coverage is a property of the input, not of the detection logic. Nothing here
// asks whether a rule is any good at finding money laundering.

import type { InventoryEntry } from "./inventory.ts";
import type { Instant, LedgerTx, MonitoredRow, SourceId, TxCode } from "./types.ts";

export type FindingKind =
  | "UNMAPPED_CODE" // the ledger books a code the inventory has never heard of
  | "INGEST_SHORTFALL" // fewer distinct transactions reached monitoring than were booked
  | "DUPLICATE_INGEST" // the same transaction landed more than once
  | "SCREEN_SHORTFALL" // transactions landed but no declared rule evaluated them
  | "EXEMPTION_EXPIRED"; // an exemption has passed its expiry date

export type RowStatus = "covered" | "exempt" | "pending" | "gap";

/**
 * Deliberately broken variants, used only by the mutation tests to prove that
 * named scenarios depend on each part of the check. Production callers pass none.
 */
export type Mutation =
  | "no-unknown-code"
  | "no-expiry"
  | "no-ingest-compare"
  | "no-screen-compare"
  | "no-distinct"
  | "no-grace"
  | "any-rule-counts";

export interface CoverageInput {
  ledger: LedgerTx[];
  store: MonitoredRow[];
  inventory: InventoryEntry[];
  asOf: Instant;
  /** How long after a day ends before its counts are final. Late data inside this is not a gap. */
  graceHours: number;
  mutate?: Mutation;
}

export interface CoverageRow {
  day: string;
  source: SourceId;
  code: TxCode;
  ledgerCount: number;
  ledgerValueMinor: number;
  ingestedRows: number;
  ingestedDistinct: number;
  screened: number;
  screenedValueMinor: number;
  status: RowStatus;
  findings: FindingKind[];
}

export interface CoverageReport {
  rows: CoverageRow[];
  /** Over closed, non-exempt rows. */
  totals: {
    ledgerCount: number;
    screened: number;
    ledgerValueMinor: number;
    screenedValueMinor: number;
    gapRows: number;
    pendingRows: number;
  };
}

function hoursSinceDayStart(day: string, at: Instant): number {
  const ms = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return (ms(at.day) - ms(day)) / 3_600_000 + at.hour;
}

interface Acc {
  day: string;
  source: SourceId;
  code: TxCode;
  ledgerCount: number;
  ledgerValueMinor: number;
  ingestedRows: number;
  ingestedIds: Set<string>;
  screenedIds: Set<string>;
  screenedValueMinor: number;
}

export function checkCoverage(input: CoverageInput): CoverageReport {
  const { ledger, store, inventory, asOf, mutate } = input;
  const grace = mutate === "no-grace" ? 0 : input.graceHours;
  const acc = new Map<string, Acc>();
  const get = (day: string, source: SourceId, code: TxCode): Acc => {
    const k = `${day}~${source}~${code}`;
    let a = acc.get(k);
    if (!a) {
      a = {
        day, source, code, ledgerCount: 0, ledgerValueMinor: 0, ingestedRows: 0,
        ingestedIds: new Set(), screenedIds: new Set(), screenedValueMinor: 0,
      };
      acc.set(k, a);
    }
    return a;
  };

  for (const t of ledger) {
    const a = get(t.day, t.source, t.code);
    a.ledgerCount += 1;
    a.ledgerValueMinor += t.amountMinor;
  }

  const entryFor = (source: SourceId, code: TxCode): InventoryEntry | undefined =>
    inventory.find((e) => e.source === source && e.code === code);

  for (const r of store) {
    // Only what has landed by the check time is visible to the check.
    if (r.arrivedAtHour > hoursSinceDayStart(r.day, asOf)) continue;
    const a = get(r.day, r.source, r.code);
    a.ingestedRows += 1;
    a.ingestedIds.add(r.txId);
    const entry = entryFor(r.source, r.code);
    const declared = entry?.disposition.kind === "monitored" ? entry.disposition.rules : [];
    const looked =
      mutate === "any-rule-counts" || (mutate === "no-unknown-code" && entry === undefined)
        ? r.evaluatedBy.length > 0
        : r.evaluatedBy.some((id) => declared.includes(id));
    if (looked && !a.screenedIds.has(r.txId)) {
      a.screenedIds.add(r.txId);
      a.screenedValueMinor += r.amountMinor;
    }
  }

  const rows: CoverageRow[] = [];
  const totals = { ledgerCount: 0, screened: 0, ledgerValueMinor: 0, screenedValueMinor: 0, gapRows: 0, pendingRows: 0 };

  for (const a of [...acc.values()].sort((x, y) => (x.day + x.source + x.code).localeCompare(y.day + y.source + y.code))) {
    const ingestedDistinct = a.ingestedIds.size;
    const ingestedForCompare = mutate === "no-distinct" ? a.ingestedRows : ingestedDistinct;
    const screened = a.screenedIds.size;
    const closed = hoursSinceDayStart(a.day, asOf) >= 24 + grace;
    const findings: FindingKind[] = [];
    let status: RowStatus;

    let entry = entryFor(a.source, a.code);
    if (mutate === "no-unknown-code" && entry === undefined) {
      entry = { source: a.source, code: a.code, disposition: { kind: "monitored", rules: [] } };
    }

    if (!closed) {
      status = "pending";
    } else if (!entry) {
      findings.push("UNMAPPED_CODE");
      status = "gap";
    } else if (entry.disposition.kind === "exempt") {
      if (mutate !== "no-expiry" && a.day > entry.disposition.expiresOn) {
        findings.push("EXEMPTION_EXPIRED");
        status = "gap";
      } else {
        status = "exempt";
      }
    } else {
      if (mutate !== "no-ingest-compare" && ingestedForCompare < a.ledgerCount) findings.push("INGEST_SHORTFALL");
      if (mutate !== "no-distinct" && a.ingestedRows > ingestedDistinct) findings.push("DUPLICATE_INGEST");
      if (mutate !== "no-screen-compare" && screened < ingestedDistinct) findings.push("SCREEN_SHORTFALL");
      status = findings.length > 0 ? "gap" : "covered";
    }

    if (status === "pending") totals.pendingRows += 1;
    if (status === "gap") totals.gapRows += 1;
    if (status === "covered" || status === "gap") {
      totals.ledgerCount += a.ledgerCount;
      totals.ledgerValueMinor += a.ledgerValueMinor;
      totals.screened += Math.min(screened, a.ledgerCount);
      totals.screenedValueMinor += Math.min(a.screenedValueMinor, a.ledgerValueMinor);
    }

    rows.push({
      day: a.day, source: a.source, code: a.code,
      ledgerCount: a.ledgerCount, ledgerValueMinor: a.ledgerValueMinor,
      ingestedRows: a.ingestedRows, ingestedDistinct,
      screened, screenedValueMinor: a.screenedValueMinor,
      status, findings,
    });
  }
  return { rows, totals };
}

/** The distinct `KIND:CODE` pairs a report found. Used to compare against expectations. */
export function findingSignature(report: CoverageReport): string[] {
  const s = new Set<string>();
  for (const r of report.rows) for (const f of r.findings) s.add(`${f}:${r.code}`);
  return [...s].sort();
}
