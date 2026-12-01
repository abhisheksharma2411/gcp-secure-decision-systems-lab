// The synthetic core ledger. One month, eleven transaction codes, six sources.
//
// Every number here is an *illustrative* volume chosen to make the experiment
// legible, not a claim about any real bank. The shape that matters: one large
// source (card) that produces most alerts, several mid-sized ones, and small
// ones whose loss is invisible in any total.

import { makeRng } from "./rng.ts";
import type { LedgerTx, TxCode } from "./types.ts";
import { SOURCE_OF } from "./types.ts";

export const FIRST_DAY = "2027-03-01";
export const DAY_COUNT = 28;
/** The day every planted gap starts. Days before it are the alert-volume baseline. */
export const GAP_START_DAY = "2027-03-15";

/** Mean daily volume per code in the baseline world. */
export const DAILY_VOLUME: Readonly<Record<TxCode, number>> = {
  CARD_POS: 900,
  CARD_ATM: 120,
  ACH_DOM_CR: 300,
  ACH_DOM_DR: 260,
  ACH_INTL: 15,
  WIRE_DOM: 40,
  WIRE_INTL: 12,
  P2P_NETWORK: 180,
  P2P_EXT: 0,
  RDC_DEPOSIT: 60,
  INT_TRANSFER: 50,
};

/** Mean amount per code, in minor units (cents). Amounts are exponential around it. */
const MEAN_AMOUNT: Readonly<Record<TxCode, number>> = {
  CARD_POS: 6_000,
  CARD_ATM: 20_000,
  ACH_DOM_CR: 150_000,
  ACH_DOM_DR: 90_000,
  ACH_INTL: 400_000,
  WIRE_DOM: 2_500_000,
  WIRE_INTL: 1_800_000,
  P2P_NETWORK: 9_000,
  P2P_EXT: 12_000,
  RDC_DEPOSIT: 250_000,
  INT_TRANSFER: 300_000,
};

export const PARTY_COUNT = 400;

export function addDays(isoDay: string, n: number): string {
  // Date with an explicit UTC timestamp is deterministic; no wall clock is read.
  const t = Date.UTC(
    Number(isoDay.slice(0, 4)),
    Number(isoDay.slice(5, 7)) - 1,
    Number(isoDay.slice(8, 10)) + n,
  );
  return new Date(t).toISOString().slice(0, 10);
}

export function monthDays(): string[] {
  return Array.from({ length: DAY_COUNT }, (_, i) => addDays(FIRST_DAY, i));
}

export interface WorldOptions {
  seed?: number;
  /** Extra codes that start booking on a given day, at a given daily volume. */
  newCodes?: { code: TxCode; fromDay: string; dailyVolume: number }[];
}

/** Generate the ledger. */
export function generateLedger(opts: WorldOptions = {}): LedgerTx[] {
  // The baseline world and any added codes draw from separate random streams, so
  // adding a code leaves every baseline transaction byte-for-byte unchanged. A
  // scenario then differs from the clean month only by what it plants.
  const base = makeRng(opts.seed ?? 26);
  const extra = makeRng((opts.seed ?? 26) + 1_000);
  const out: LedgerTx[] = [];
  const counters = { T: 0, X: 0 };
  const emit = (rng: ReturnType<typeof makeRng>, prefix: "T" | "X", day: string, code: TxCode, volume: number): void => {
    // +/- 10% daily noise on volume.
    const n = Math.round(volume * (0.9 + 0.2 * rng.next()));
    for (let i = 0; i < n; i++) {
      // One draw in three goes to the busiest tenth of parties, so velocity rules have something to find.
      const busy = rng.next() < 0.35;
      const p = busy ? rng.int(0, PARTY_COUNT / 10 - 1) : rng.int(0, PARTY_COUNT - 1);
      const partyId = `P${String(p).padStart(4, "0")}`;
      const amount = Math.max(100, Math.round(-Math.log(1 - rng.next()) * MEAN_AMOUNT[code]));
      counters[prefix] += 1;
      out.push({
        id: `${prefix}${String(counters[prefix]).padStart(7, "0")}`,
        source: SOURCE_OF[code],
        code,
        day,
        amountMinor: amount,
        partyId,
        accountId: `A${partyId.slice(1)}`,
      });
    }
  };
  for (const day of monthDays()) {
    for (const code of Object.keys(DAILY_VOLUME) as TxCode[]) {
      if (DAILY_VOLUME[code] > 0) emit(base, "T", day, code, DAILY_VOLUME[code]);
    }
    for (const x of opts.newCodes ?? []) {
      if (day >= x.fromDay) emit(extra, "X", day, x.code, x.dailyVolume);
    }
  }
  return out;
}
