// Synthetic account numbers, and the gate that keeps real ones out.
//
// THIS LAB MUST NEVER RECEIVE REAL CARD DATA. Nothing here is a compliance
// control and nothing here is advice. It is an engineering guard with a
// deliberately narrow job: make the easy mistake fail loudly and early.
//
// Two rules, in this order:
//
//   1. An account number whose leading digits match a live issuer family is
//      refused, whatever its check digit. A Luhn check alone is not the
//      control: a mistyped real card fails Luhn and is still real data.
//   2. Anything that is not in this lab's documented test range is refused.
//      The allow-list is the rule; the issuer table only improves the error
//      message and catches the case the allow-list would have caught anyway.
//
// No account number literal appears anywhere in this module's source. Every
// synthetic value is assembled at run time from the prefix below plus a
// computed check digit, which is also what keeps the repository secret scan
// clean. See docs/MODEL.md for what this does not prevent.

/** The only prefix this lab will accept. Not assigned to any issuer. */
export const TEST_ACCOUNT_PREFIX = "999900";

/** Total length of a synthetic account number produced by this lab. */
export const TEST_ACCOUNT_LENGTH = 16;

/**
 * Leading-digit ranges that belong to live card networks. Present so a refusal
 * can name what it saw. Ranges are expressed as [low, high] over a fixed
 * number of leading digits.
 */
const ISSUER_FAMILIES: ReadonlyArray<{
  readonly family: string;
  readonly digits: number;
  readonly low: number;
  readonly high: number;
}> = [
  { family: "visa", digits: 1, low: 4, high: 4 },
  { family: "mastercard", digits: 2, low: 51, high: 55 },
  { family: "mastercard-2-series", digits: 4, low: 2221, high: 2720 },
  { family: "amex", digits: 2, low: 34, high: 34 },
  { family: "amex", digits: 2, low: 37, high: 37 },
  { family: "diners", digits: 2, low: 36, high: 36 },
  { family: "diners", digits: 2, low: 38, high: 39 },
  { family: "discover", digits: 4, low: 6011, high: 6011 },
  { family: "discover", digits: 2, low: 65, high: 65 },
  { family: "jcb", digits: 4, low: 3528, high: 3589 },
  { family: "unionpay", digits: 2, low: 62, high: 62 },
];

export type RefusalReason =
  | "not-a-digit-string"
  | "wrong-length"
  | "live-issuer-range"
  | "outside-test-range";

export class RealCardDataRefused extends Error {
  readonly reason: RefusalReason;
  readonly issuerFamily: string | null;
  constructor(reason: RefusalReason, issuerFamily: string | null) {
    super(
      `refused: ${reason}${issuerFamily ? ` (${issuerFamily})` : ""}. ` +
        "This lab accepts synthetic account numbers only.",
    );
    this.name = "RealCardDataRefused";
    this.reason = reason;
    this.issuerFamily = issuerFamily;
  }
}

export function normalise(value: string): string {
  return value.replace(/[ -]/g, "");
}

/** Standard mod-10 check. Exported so tests can build fixtures at run time. */
export function luhnValid(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let total = 0;
  const parity = digits.length % 2;
  for (let i = 0; i < digits.length; i += 1) {
    let d = digits.charCodeAt(i) - 48;
    if (i % 2 === parity) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  return total % 10 === 0;
}

/** The check digit that makes `body` + digit pass a mod-10 check. */
export function luhnCheckDigit(body: string): string {
  for (let d = 0; d < 10; d += 1) {
    if (luhnValid(body + String(d))) return String(d);
  }
  /* c8 ignore next */
  throw new Error("unreachable: some digit always closes a Luhn sum");
}

export function issuerFamilyOf(digits: string): string | null {
  for (const range of ISSUER_FAMILIES) {
    if (digits.length < range.digits) continue;
    const head = Number(digits.slice(0, range.digits));
    if (head >= range.low && head <= range.high) return range.family;
  }
  return null;
}

export interface Classification {
  readonly digits: string;
  readonly luhnValid: boolean;
  readonly issuerFamily: string | null;
  readonly inTestRange: boolean;
}

export function classify(value: string): Classification {
  const digits = normalise(value);
  return {
    digits,
    luhnValid: luhnValid(digits),
    issuerFamily: issuerFamilyOf(digits),
    inTestRange:
      digits.length === TEST_ACCOUNT_LENGTH &&
      digits.startsWith(TEST_ACCOUNT_PREFIX),
  };
}

/**
 * The gate. Returns the normalised digits, or throws. Every entry point that
 * can receive an account number calls this first.
 */
export function assertSynthetic(value: string): string {
  const digits = normalise(value);
  if (!/^[0-9]+$/.test(digits) || digits.length === 0) {
    throw new RealCardDataRefused("not-a-digit-string", null);
  }
  const family = issuerFamilyOf(digits);
  if (family !== null && !digits.startsWith(TEST_ACCOUNT_PREFIX)) {
    // Checked before length, and without consulting the check digit, so a
    // truncated or mistyped real number is refused too.
    throw new RealCardDataRefused("live-issuer-range", family);
  }
  if (digits.length !== TEST_ACCOUNT_LENGTH) {
    throw new RealCardDataRefused("wrong-length", family);
  }
  if (!digits.startsWith(TEST_ACCOUNT_PREFIX)) {
    throw new RealCardDataRefused("outside-test-range", family);
  }
  return digits;
}

/**
 * Deterministic synthetic account number. `seed` selects one; the same seed
 * always produces the same value, which is what makes `make report`
 * byte-identical on re-run.
 */
export function syntheticAccountNumber(seed: number): string {
  const bodyLength = TEST_ACCOUNT_LENGTH - TEST_ACCOUNT_PREFIX.length - 1;
  // A small LCG. Not cryptography; this only has to be stable and spread out.
  let state = (Math.abs(Math.trunc(seed)) % 2147483647) + 1;
  let body = "";
  for (let i = 0; i < bodyLength; i += 1) {
    state = (state * 48271) % 2147483647;
    body += String(state % 10);
  }
  const partial = TEST_ACCOUNT_PREFIX + body;
  return partial + luhnCheckDigit(partial);
}

/** First six and last four, which is the widest form this lab ever displays. */
export function truncate(digits: string): string {
  return `${digits.slice(0, 6)}${"*".repeat(digits.length - 10)}${digits.slice(-4)}`;
}
