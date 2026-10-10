// Envelope encryption, rotation, and the duties that must not meet.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DestroyedKeyVersion,
  DisabledKeyVersion,
  KEY_ADMIN_ROLE,
  KEY_USER_ROLE,
  KeyEncryptionKey,
  envelopeDecrypt,
  envelopeEncrypt,
  newWrappedDek,
  separationOfDutiesViolations,
  unwrapDek,
} from "../src/kms.ts";
import { syntheticAccountNumber } from "../src/synthetic.ts";
import { DAY, T0 } from "../src/fixtures.ts";

const PAN = syntheticAccountNumber(7);

test("E1 the key encryption key never touches account data", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const ct = envelopeEncrypt(kek, PAN, PAN);
  // What the key wrapped is a data encryption key, not the payload.
  const dek = unwrapDek(kek, ct.dek);
  assert.equal(dek.length, 32);
  assert.ok(!ct.body.includes(Buffer.from(PAN, "utf8").toString("hex")));
});

test("E2 ciphertext round-trips and is not the plaintext in disguise", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const ct = envelopeEncrypt(kek, PAN, PAN);
  assert.equal(envelopeDecrypt(kek, ct), PAN);
  assert.ok(!ct.body.includes(PAN));
  assert.ok(!Buffer.from(ct.body, "hex").toString("latin1").includes(PAN));
});

test("E3 rotation adds a version and leaves existing ciphertext alone", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const before = envelopeEncrypt(kek, PAN, PAN);
  const v2 = kek.rotate(T0 + 90 * DAY);
  assert.equal(v2, 2);
  assert.equal(kek.primaryVersion, 2);
  assert.equal(before.dek.keyVersion, 1);
  assert.equal(envelopeDecrypt(kek, before), PAN);

  const after = envelopeEncrypt(kek, PAN, `${PAN}#2`);
  assert.equal(after.dek.keyVersion, 2);
});

test("E4 disabling a version makes everything it wrapped unreadable, and it comes back", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const ct = envelopeEncrypt(kek, PAN, PAN);
  kek.rotate(T0 + 90 * DAY);
  kek.setState(1, "DISABLED");
  assert.throws(() => envelopeDecrypt(kek, ct), DisabledKeyVersion);
  kek.setState(1, "ENABLED");
  assert.equal(envelopeDecrypt(kek, ct), PAN);
});

test("E5 destroying a version is the one step that does not come back", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const ct = envelopeEncrypt(kek, PAN, PAN);
  kek.rotate(T0 + 90 * DAY);
  kek.setState(1, "DISABLED");
  kek.version(1).state = "DESTROYED";
  assert.throws(() => envelopeDecrypt(kek, ct), DestroyedKeyVersion);
  assert.throws(() => kek.setState(1, "ENABLED"), DestroyedKeyVersion);
});

test("E6 a new write cannot use a destroyed primary", () => {
  const kek = new KeyEncryptionKey("k", T0);
  kek.version(1).state = "DESTROYED";
  assert.throws(() => newWrappedDek(kek, "n"), DestroyedKeyVersion);
});

test("E7 rotation alone does not re-encrypt: it is a separate decision", () => {
  const kek = new KeyEncryptionKey("k", T0);
  const rows = [PAN, syntheticAccountNumber(8), syntheticAccountNumber(9)].map((p) =>
    envelopeEncrypt(kek, p, p),
  );
  kek.rotate(T0 + 90 * DAY);
  assert.deepEqual(rows.map((r) => r.dek.keyVersion), [1, 1, 1]);

  // Re-encrypting is work somebody has to schedule.
  const rewrapped = rows.map((r) => envelopeEncrypt(kek, envelopeDecrypt(kek, r), `${r.body}#r`));
  assert.deepEqual(rewrapped.map((r) => r.dek.keyVersion), [2, 2, 2]);
});

test("E8 a principal holding both key roles on one key is reported", () => {
  const violations = separationOfDutiesViolations([
    { principal: "platform@lab.invalid", role: KEY_ADMIN_ROLE, keyName: "pan-kek" },
    { principal: "platform@lab.invalid", role: KEY_USER_ROLE, keyName: "pan-kek" },
    { principal: "token-service@lab.invalid", role: KEY_USER_ROLE, keyName: "pan-kek" },
    { principal: "security@lab.invalid", role: KEY_ADMIN_ROLE, keyName: "pan-kek" },
  ]);
  assert.deepEqual(violations, ["platform@lab.invalid@pan-kek"]);
});

test("E9 separation of duties is derived, so a grant on another key does not hide it", () => {
  const clean = separationOfDutiesViolations([
    { principal: "security@lab.invalid", role: KEY_ADMIN_ROLE, keyName: "pan-kek" },
    { principal: "security@lab.invalid", role: KEY_USER_ROLE, keyName: "other-kek" },
  ]);
  assert.deepEqual(clean, []);
});

test("E10 encryption is deterministic for a fixed nonce, which is why make report repeats", () => {
  const a = new KeyEncryptionKey("k", T0);
  const b = new KeyEncryptionKey("k", T0);
  assert.deepEqual(envelopeEncrypt(a, PAN, PAN), envelopeEncrypt(b, PAN, PAN));
});
