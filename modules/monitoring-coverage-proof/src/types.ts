// Shared vocabulary for the module. Everything here is synthetic: no real bank,
// no real transaction codes, no real customers.

/** A system that books transactions into the core ledger. */
export type SourceId = "card" | "ach" | "wire" | "p2p" | "rdc" | "core";

/**
 * A ledger transaction code. The ledger is the system of record, so this is the
 * finest grain at which "what kind of transaction is this" is known.
 *
 * P2P_EXT does not exist in the baseline world. It appears part-way through the
 * month in scenario G1, the way a new product or a new partner arrives.
 */
export type TxCode =
  | "CARD_POS"
  | "CARD_ATM"
  | "ACH_DOM_CR"
  | "ACH_DOM_DR"
  | "ACH_INTL"
  | "WIRE_DOM"
  | "WIRE_INTL"
  | "P2P_NETWORK"
  | "P2P_EXT"
  | "RDC_DEPOSIT"
  | "INT_TRANSFER";

export const ALL_CODES: readonly TxCode[] = [
  "CARD_POS",
  "CARD_ATM",
  "ACH_DOM_CR",
  "ACH_DOM_DR",
  "ACH_INTL",
  "WIRE_DOM",
  "WIRE_INTL",
  "P2P_NETWORK",
  "P2P_EXT",
  "RDC_DEPOSIT",
  "INT_TRANSFER",
];

/** The source that books each code. Fixed by the synthetic world. */
export const SOURCE_OF: Readonly<Record<TxCode, SourceId>> = {
  CARD_POS: "card",
  CARD_ATM: "card",
  ACH_DOM_CR: "ach",
  ACH_DOM_DR: "ach",
  ACH_INTL: "ach",
  WIRE_DOM: "wire",
  WIRE_INTL: "wire",
  P2P_NETWORK: "p2p",
  P2P_EXT: "p2p",
  RDC_DEPOSIT: "rdc",
  INT_TRANSFER: "core",
};

/** One row in the core ledger: the record the coverage proof is measured against. */
export interface LedgerTx {
  id: string;
  source: SourceId;
  code: TxCode;
  /** Business day, ISO date (YYYY-MM-DD). */
  day: string;
  amountMinor: number;
  partyId: string;
  accountId: string;
}

/**
 * The type the monitoring system uses internally. The normaliser maps ledger
 * codes onto these. A code with no mapping is the failure in scenario G1.
 */
export type MonitoredType =
  | "card_purchase"
  | "cash_withdrawal"
  | "ach_domestic"
  | "ach_international"
  | "wire_domestic"
  | "wire_international"
  | "p2p"
  | "check_deposit";

/** One row in the monitoring store, as the monitoring pipeline wrote it. */
export interface MonitoredRow {
  txId: string;
  source: SourceId;
  code: TxCode;
  monitoredType: MonitoredType;
  day: string;
  amountMinor: number;
  partyId: string;
  /** Hours after the start of `day` at which the row landed in the store. */
  arrivedAtHour: number;
  /** Ids of the rules that evaluated this row. Empty means nobody looked at it. */
  evaluatedBy: string[];
}

export interface Alert {
  ruleId: string;
  day: string;
  partyId: string;
  source: SourceId;
}

/** A moment, expressed as a business day plus hours after its midnight. */
export interface Instant {
  day: string;
  hour: number;
}
