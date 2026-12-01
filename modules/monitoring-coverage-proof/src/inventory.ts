// The coverage inventory: for every (source, ledger code) pair, a written claim
// about how it is monitored. It is the thing the coverage check holds the
// pipeline to.
//
// Two dispositions only. A pair is MONITORED by named rules, or it is EXEMPT
// with a reason, an approver and an expiry date. There is no third option, and a
// pair that appears in the ledger without an entry is itself a finding.

import type { SourceId, TxCode } from "./types.ts";

export type Disposition =
  | { kind: "monitored"; rules: string[] }
  | { kind: "exempt"; reason: string; approvedBy: string; expiresOn: string };

export interface InventoryEntry {
  source: SourceId;
  code: TxCode;
  disposition: Disposition;
}

export function baseInventory(): InventoryEntry[] {
  const m = (source: SourceId, code: TxCode, rules: string[]): InventoryEntry => ({
    source,
    code,
    disposition: { kind: "monitored", rules },
  });
  return [
    m("card", "CARD_POS", ["R-CARD-LARGE"]),
    m("card", "CARD_ATM", ["R-ATM-CASH"]),
    m("ach", "ACH_DOM_CR", ["R-ACH-VELOCITY"]),
    m("ach", "ACH_DOM_DR", ["R-ACH-VELOCITY"]),
    m("ach", "ACH_INTL", ["R-ACH-VELOCITY"]),
    m("wire", "WIRE_DOM", ["R-WIRE-LARGE"]),
    m("wire", "WIRE_INTL", ["R-WIRE-LARGE"]),
    m("p2p", "P2P_NETWORK", ["R-P2P-VELOCITY"]),
    m("rdc", "RDC_DEPOSIT", ["R-RDC-NEAR-LIMIT"]),
    {
      source: "core",
      code: "INT_TRANSFER",
      disposition: {
        kind: "exempt",
        reason: "book transfer between two accounts of the same party (synthetic example)",
        approvedBy: "synthetic-approver-01",
        expiresOn: "2027-12-31",
      },
    },
  ];
}

export function findEntry(inv: InventoryEntry[], source: SourceId, code: TxCode): InventoryEntry | undefined {
  return inv.find((e) => e.source === source && e.code === code);
}
