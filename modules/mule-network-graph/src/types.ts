// The property graph the detectors see, and the ground truth they must never see.
//
// Time is in whole minutes from the start of a synthetic 28-day window.
// Money is in whole pence. No real account, person, bank or payment appears here.

export const MINUTE = 1;
export const HOUR = 60;
export const DAY = 24 * HOUR;
export const WINDOW_DAYS = 28;
export const WINDOW_END = WINDOW_DAYS * DAY;

/** "R" is the receiving firm whose view the article takes. "X" is every other firm. */
export type Firm = "R" | "X";
export type AccountKind = "personal" | "business";

export interface Account {
  id: string;
  firm: Firm;
  kind: AccountKind;
  /** Day the account was opened, relative to the window start (negative = before). */
  openedDay: number;
  /** Balance at the start of the window. Known to the firm for its own accounts only. */
  openingBalance: number;
}

/** A Transfers edge: money from one account to another. */
export interface Payment {
  id: string;
  from: string;
  to: string;
  amount: number;
  at: number;
}

/** A UsesDevice edge: the account was first used from this device at `at`. */
export interface DeviceLink {
  account: string;
  device: string;
  at: number;
}

/** Everything a detector may read. No labels. */
export interface Observed {
  accounts: Account[];
  payments: Payment[];
  deviceLinks: DeviceLink[];
  /**
   * Payer>payee pairs seen in the twelve months before the window. In the
   * proposed design this is a batch feature computed in BigQuery and written
   * back to Spanner; here it is a precomputed set.
   */
  knownPairs: Set<string>;
}

export type RingPattern = "collector" | "chain" | "shared-device" | "distributor" | "slow";
export const RING_PATTERNS: readonly RingPattern[] = ["collector", "chain", "shared-device", "distributor", "slow"];

export type BenignRole =
  | "ordinary"
  | "family"
  | "landlord"
  | "letting-agent"
  | "merchant"
  | "shuffler"
  | "organiser"
  | "payroll";
export const BENIGN_ROLES: readonly BenignRole[] = [
  "ordinary", "family", "landlord", "letting-agent", "merchant", "shuffler", "organiser", "payroll",
];

export interface Ring {
  id: string;
  pattern: RingPattern;
  /** Mule accounts in the ring, at any firm, in hop order where that applies. */
  members: string[];
  /** Payments from victims into the ring. */
  victimPayments: string[];
  /** Payments from the ring to cash-out merchants. */
  cashOutPayments: string[];
}

/** Labels. Read only by the evaluator, the report and the tests. */
export interface Truth {
  rings: Ring[];
  muleOf: Map<string, string>;
  roleOf: Map<string, BenignRole>;
  /** Organisers who collect and pay out inside a few hours: the planted hard look-alike. */
  fastOrganisers: Set<string>;
}

export interface World {
  observed: Observed;
  truth: Truth;
}

export const pairKey = (from: string, to: string): string => `${from}>${to}`;
