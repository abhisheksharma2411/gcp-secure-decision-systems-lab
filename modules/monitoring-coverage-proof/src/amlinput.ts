// Where AML AI sits, and the one coverage question it raises.
//
// This file does NOT model AML AI. AML AI is a managed Google Cloud API that
// produces a risk score per party per month from tables you prepare in BigQuery;
// nothing here imitates its scoring. What is modelled is the input side: the
// Transaction table you hand it. Its documented scope is all transactions into
// or out of the accounts in your AccountPartyLink table for the required time
// range, so an export built from a lossy copy inherits every gap in that copy.
//
// The experiment builds the export two ways - from the ledger, and from the
// monitoring store - and checks each against the ledger.

import type { LedgerTx, MonitoredRow, TxCode } from "./types.ts";

/** A row shaped loosely after the AML AI Transaction table. Field names are illustrative. */
export interface AmlTransactionRow {
  transaction_id: string;
  account_id: string;
  type: TxCode;
  book_day: string;
  source_system: string;
}

export type ExportSource = "ledger" | "monitoring-store";

function inMonth(day: string, month: string): boolean {
  return day.slice(0, 7) === month;
}

export function buildAmlExport(
  from: ExportSource,
  ledger: LedgerTx[],
  store: MonitoredRow[],
  month: string,
): AmlTransactionRow[] {
  if (from === "ledger") {
    return ledger
      .filter((t) => inMonth(t.day, month))
      .map((t) => ({ transaction_id: t.id, account_id: t.accountId, type: t.code, book_day: t.day, source_system: t.source }));
  }
  const seen = new Set<string>();
  const out: AmlTransactionRow[] = [];
  for (const r of store) {
    if (!inMonth(r.day, month) || seen.has(r.txId)) continue;
    seen.add(r.txId);
    out.push({ transaction_id: r.txId, account_id: `A${r.partyId.slice(1)}`, type: r.code, book_day: r.day, source_system: r.source });
  }
  return out;
}

export interface AmlExportCheck {
  month: string;
  ledgerRows: number;
  exportRows: number;
  missingByCode: Partial<Record<TxCode, number>>;
  missingTotal: number;
}

/** Every ledger transaction in the month must be in the export. Same rule for every code. */
export function checkAmlExport(ledger: LedgerTx[], exportRows: AmlTransactionRow[], month: string): AmlExportCheck {
  const ids = new Set(exportRows.map((r) => r.transaction_id));
  const missingByCode: Partial<Record<TxCode, number>> = {};
  let ledgerRows = 0;
  let missingTotal = 0;
  for (const t of ledger) {
    if (!inMonth(t.day, month)) continue;
    ledgerRows += 1;
    if (!ids.has(t.id)) {
      missingByCode[t.code] = (missingByCode[t.code] ?? 0) + 1;
      missingTotal += 1;
    }
  }
  return { month, ledgerRows, exportRows: exportRows.length, missingByCode, missingTotal };
}
