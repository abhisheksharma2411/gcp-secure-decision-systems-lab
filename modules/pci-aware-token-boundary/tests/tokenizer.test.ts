// Three designs that answer "what is a token" differently.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CiphertextTokenizer,
  DetokenizationRefused,
  HashTokenizer,
  UnknownToken,
  VaultTokenizer,
  safeOutsideBoundary,
} from "../src/tokenizer.ts";
import { KeyEncryptionKey } from "../src/kms.ts";
import { RealCardDataRefused, syntheticAccountNumber, truncate } from "../src/synthetic.ts";
import { T0 } from "../src/fixtures.ts";

function kek(): KeyEncryptionKey {
  return new KeyEncryptionKey("projects/pay-security/keys/pan-kek", T0);
}

const PAN = syntheticAccountNumber(7);

test("T1 every tokenizer refuses a value the synthetic gate rejects", () => {
  const k = kek();
  const live = "4" + "2".repeat(15);
  for (const t of [new CiphertextTokenizer(k), new VaultTokenizer(k, T0), new HashTokenizer("s")]) {
    assert.throws(() => t.tokenize(live), RealCardDataRefused, t.kind);
  }
});

test("T2 a token never contains the value it stands for, in any design", () => {
  const k = kek();
  for (const t of [new CiphertextTokenizer(k), new VaultTokenizer(k, T0), new HashTokenizer("s")]) {
    const token = t.tokenize(PAN);
    assert.ok(!token.value.includes(PAN), t.kind);
    assert.ok(!token.value.includes(PAN.slice(0, 8)), t.kind);
  }
});

test("T3 a vault token is the same value for the same account number", () => {
  const t = new VaultTokenizer(kek(), T0);
  assert.equal(t.tokenize(PAN).value, t.tokenize(PAN).value);
  assert.equal(t.size(), 1);
  assert.notEqual(t.tokenize(PAN).value, t.tokenize(syntheticAccountNumber(8)).value);
});

test("T4 a vault token round-trips, and only through the vault", () => {
  const t = new VaultTokenizer(kek(), T0);
  const token = t.tokenize(PAN);
  assert.equal(t.detokenize(token), PAN);
  const other = new VaultTokenizer(kek(), T0);
  assert.throws(() => other.detokenize({ ...token, value: "tok_absent" }), UnknownToken);
});

test("T5 an irreversible token cannot be redeemed by anyone, including its issuer", () => {
  const t = new HashTokenizer("salt");
  const token = t.tokenize(PAN);
  assert.equal(token.reversibility, "NOT_REVERSIBLE");
  assert.throws(() => t.detokenize(token), DetokenizationRefused);
});

test("T6 a ciphertext token records which key version wrapped it", () => {
  const k = kek();
  const t = new CiphertextTokenizer(k);
  const first = t.tokenize(PAN);
  assert.equal(first.keyVersion, 1);
  k.rotate(T0 + 86_400_000);
  const second = t.tokenize(syntheticAccountNumber(9));
  assert.equal(second.keyVersion, 2);
  // The older token still reverses, because rotation does not re-encrypt.
  assert.equal(t.detokenize(first), PAN);
});

test("T7 reversibility is the property that decides where a token may travel", () => {
  const k = kek();
  const ciphertext = new CiphertextTokenizer(k).tokenize(PAN);
  const vault = new VaultTokenizer(k, T0).tokenize(PAN);
  const hashed = new HashTokenizer("salt").tokenize(PAN);

  // A holder who can call decrypt on the key.
  assert.equal(safeOutsideBoundary(ciphertext, true), false);
  assert.equal(safeOutsideBoundary(vault, true), true);
  assert.equal(safeOutsideBoundary(hashed, true), true);
  // The same ciphertext token is fine where nobody holds the key.
  assert.equal(safeOutsideBoundary(ciphertext, false), true);
});

test("T8 the truncated form is what a support view gets, and it is not reversible", () => {
  const t = new VaultTokenizer(kek(), T0);
  const token = t.tokenize(PAN);
  const shown = t.truncatedFor(token);
  assert.equal(shown, truncate(PAN));
  assert.ok(shown.includes("*"));
  assert.ok(!shown.includes(PAN.slice(6, 12)));
});

test("T9 the three designs disagree about reversibility and agree about nothing else", () => {
  const k = kek();
  assert.deepEqual(
    [
      new CiphertextTokenizer(k).reversibility,
      new VaultTokenizer(k, T0).reversibility,
      new HashTokenizer("s").reversibility,
    ],
    ["BY_KEY_HOLDER", "BY_VAULT_CALLER", "NOT_REVERSIBLE"],
  );
});
