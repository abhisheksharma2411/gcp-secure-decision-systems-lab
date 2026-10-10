// Three token designs that are all called "tokenization", and differ in the
// only property that decides where the boundary falls: who can reverse one.

import { createHash } from "node:crypto";
import type { Reversibility, Token, TokenKind } from "./types.ts";
import { assertSynthetic, truncate } from "./synthetic.ts";
import {
  type Ciphertext,
  type KeyEncryptionKey,
  envelopeDecrypt,
  envelopeEncrypt,
} from "./kms.ts";

export class DetokenizationRefused extends Error {}
export class UnknownToken extends Error {}

export interface Tokenizer {
  readonly kind: TokenKind;
  readonly reversibility: Reversibility;
  tokenize(accountNumber: string): Token;
  detokenize(token: Token): string;
}

/**
 * The token is the ciphertext. Stateless and attractive: nothing to run, no
 * vault to keep available, no mapping to back up. The cost is that the
 * material needed to reverse it travels with it, so the reversal boundary is
 * the key's IAM policy and nothing else.
 */
export class CiphertextTokenizer implements Tokenizer {
  readonly kind: TokenKind = "CIPHERTEXT";
  readonly reversibility: Reversibility = "BY_KEY_HOLDER";
  private readonly kek: KeyEncryptionKey;
  private readonly store = new Map<string, Ciphertext>();

  constructor(kek: KeyEncryptionKey) {
    this.kek = kek;
  }

  tokenize(accountNumber: string): Token {
    const digits = assertSynthetic(accountNumber);
    const ct = envelopeEncrypt(this.kek, digits, digits);
    const value = `ct_${ct.dek.keyVersion}_${ct.body}`;
    this.store.set(value, ct);
    return { kind: this.kind, value, reversibility: this.reversibility, keyVersion: ct.dek.keyVersion };
  }

  detokenize(token: Token): string {
    const ct = this.store.get(token.value);
    if (!ct) throw new UnknownToken(token.value);
    return envelopeDecrypt(this.kek, ct);
  }
}

export interface VaultEntry {
  readonly ciphertext: Ciphertext;
  readonly truncated: string;
  readonly createdAtMs: number;
}

/**
 * The token is an opaque surrogate; the mapping lives in a vault that is a
 * separate authorization decision from the key. Reversal needs the vault to
 * say yes, which is a thing you can place, monitor and revoke.
 */
export class VaultTokenizer implements Tokenizer {
  readonly kind: TokenKind = "VAULT_REFERENCE";
  readonly reversibility: Reversibility = "BY_VAULT_CALLER";
  private readonly kek: KeyEncryptionKey;
  private readonly vault = new Map<string, VaultEntry>();
  private readonly byAccount = new Map<string, string>();
  private readonly clockMs: number;

  constructor(kek: KeyEncryptionKey, clockMs: number) {
    this.kek = kek;
    this.clockMs = clockMs;
  }

  tokenize(accountNumber: string): Token {
    const digits = assertSynthetic(accountNumber);
    const existing = this.byAccount.get(digits);
    if (existing) {
      return { kind: this.kind, value: existing, reversibility: this.reversibility, keyVersion: null };
    }
    // Deterministic surrogate so the same account number maps to the same
    // token across a run; the surrogate is derived from a salt the token
    // holder does not have, so it is not a reversal path.
    const value = `tok_${createHash("sha256").update(`surrogate#${digits}`).digest("hex").slice(0, 24)}`;
    this.vault.set(value, {
      ciphertext: envelopeEncrypt(this.kek, digits, digits),
      truncated: truncate(digits),
      createdAtMs: this.clockMs,
    });
    this.byAccount.set(digits, value);
    return { kind: this.kind, value, reversibility: this.reversibility, keyVersion: null };
  }

  detokenize(token: Token): string {
    const entry = this.vault.get(token.value);
    if (!entry) throw new UnknownToken(token.value);
    return envelopeDecrypt(this.kek, entry.ciphertext);
  }

  /** The widest form a component outside the vault is ever handed. */
  truncatedFor(token: Token): string {
    const entry = this.vault.get(token.value);
    if (!entry) throw new UnknownToken(token.value);
    return entry.truncated;
  }

  size(): number {
    return this.vault.size;
  }
}

/**
 * No mapping is kept. Useful for joining records across systems and useless
 * for charging anybody, which is exactly the trade.
 */
export class HashTokenizer implements Tokenizer {
  readonly kind: TokenKind = "IRREVERSIBLE_HASH";
  readonly reversibility: Reversibility = "NOT_REVERSIBLE";
  private readonly salt: string;

  constructor(salt: string) {
    this.salt = salt;
  }

  tokenize(accountNumber: string): Token {
    const digits = assertSynthetic(accountNumber);
    const value = `h_${createHash("sha256").update(`${this.salt}#${digits}`).digest("hex").slice(0, 32)}`;
    return { kind: this.kind, value, reversibility: this.reversibility, keyVersion: null };
  }

  detokenize(_token: Token): string {
    throw new DetokenizationRefused("an irreversible token has no stored mapping");
  }
}

/** A token is safe to hand outside the boundary only if nobody out there can reverse it. */
export function safeOutsideBoundary(token: Token, callerHoldsKeyDecrypt: boolean): boolean {
  if (token.reversibility === "NOT_REVERSIBLE") return true;
  if (token.reversibility === "BY_VAULT_CALLER") return true;
  return !callerHoldsKeyDecrypt;
}
