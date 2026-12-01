// An independent oracle for the coverage check.
//
// The check (coverage.ts) works the way a warehouse query would: it groups and
// counts. This oracle does the expensive thing instead: it walks every ledger
// transaction and looks for that transaction's own rows in the monitoring store,
// by id. It shares no helper with the check - no key builder, no counter, no
// time arithmetic (it is only ever asked about a fully-arrived month).
//
// If the counting in coverage.ts were wrong, the two would disagree. That is the
// property the oracle exists to give, and the reason it is written separately.

import type { InventoryEntry } from "./inventory.ts";
import type { LedgerTx, MonitoredRow } from "./types.ts";

/** `day|code` for every (day, code) holding at least one uncovered or duplicated transaction. */
export function oracleGapKeys(ledger: LedgerTx[], store: MonitoredRow[], inventory: InventoryEntry[]): string[] {
  const byId = new Map<string, MonitoredRow[]>();
  for (const r of store) {
    const list = byId.get(r.txId);
    if (list) list.push(r);
    else byId.set(r.txId, [r]);
  }
  const out = new Set<string>();
  for (const tx of ledger) {
    let entry: InventoryEntry | undefined;
    for (const e of inventory) if (e.source === tx.source && e.code === tx.code) entry = e;
    const mark = (): void => {
      out.add(tx.day + "|" + tx.code);
    };
    if (entry === undefined) { mark(); continue; }
    const d = entry.disposition;
    if (d.kind === "exempt") {
      if (tx.day > d.expiresOn) mark();
      continue;
    }
    const mine = byId.get(tx.id) ?? [];
    if (mine.length === 0) { mark(); continue; }
    if (mine.length > 1) mark();
    let looked = false;
    for (const row of mine) for (const ruleId of row.evaluatedBy) if (d.rules.indexOf(ruleId) >= 0) looked = true;
    if (!looked) mark();
  }
  return [...out].sort();
}
