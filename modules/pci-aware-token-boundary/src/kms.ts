// A key hierarchy with envelope encryption, modelled on Cloud KMS.
//
// Real cryptography (AES-256-GCM from Node's standard library, which is not a
// runtime dependency) so the ciphertext is genuinely opaque. Determinism comes
// from passing the initialisation vector in rather than generating one, which
// is acceptable here only because every value encrypted in this lab is
// synthetic and every run re-derives the same fixture. Do not copy that
// decision into anything real; see docs/MODEL.md.

import { createCipheriv, createDecipheriv, createHash } from "node:crypto";

export type KeyVersionState = "ENABLED" | "DISABLED" | "DESTROYED";

export interface KeyVersion {
  readonly version: number;
  readonly material: Buffer;
  state: KeyVersionState;
  readonly createdAtMs: number;
}

export class DestroyedKeyVersion extends Error {}
export class DisabledKeyVersion extends Error {}

/**
 * A key encryption key. Its versions wrap data encryption keys; they never
 * touch account data directly.
 */
export class KeyEncryptionKey {
  readonly name: string;
  readonly versions: KeyVersion[];
  primaryVersion: number;

  constructor(name: string, createdAtMs: number) {
    this.name = name;
    this.versions = [
      { version: 1, material: deriveMaterial(name, 1), state: "ENABLED", createdAtMs },
    ];
    this.primaryVersion = 1;
  }

  /**
   * Add a version and make it primary. Existing ciphertext is deliberately
   * untouched: Cloud KMS documents that rotation "doesn't re-encrypt your data
   * and doesn't disable or delete previous key versions".
   */
  rotate(atMs: number): number {
    const next = this.versions.length + 1;
    this.versions.push({
      version: next,
      material: deriveMaterial(this.name, next),
      state: "ENABLED",
      createdAtMs: atMs,
    });
    this.primaryVersion = next;
    return next;
  }

  version(n: number): KeyVersion {
    const v = this.versions.find((x) => x.version === n);
    if (!v) throw new Error(`no such key version: ${this.name}/${n}`);
    return v;
  }

  setState(n: number, state: KeyVersionState): void {
    const v = this.version(n);
    if (v.state === "DESTROYED") throw new DestroyedKeyVersion(`${this.name}/${n} is destroyed`);
    v.state = state;
  }
}

function deriveMaterial(name: string, version: number): Buffer {
  // Fixed, derived key material. A real deployment never sees this value at
  // all: Cloud KMS does not export key material.
  return createHash("sha256").update(`${name}#${version}#lab`).digest();
}

export interface WrappedDek {
  readonly keyName: string;
  readonly keyVersion: number;
  readonly wrapped: string;
}

export interface Ciphertext {
  readonly dek: WrappedDek;
  readonly iv: string;
  readonly tag: string;
  readonly body: string;
}

function usable(v: KeyVersion): void {
  if (v.state === "DESTROYED") throw new DestroyedKeyVersion(`key version ${v.version} is destroyed`);
  if (v.state === "DISABLED") throw new DisabledKeyVersion(`key version ${v.version} is disabled`);
}

/** Generate a data encryption key and wrap it with the KEK's primary version. */
export function newWrappedDek(kek: KeyEncryptionKey, nonce: string): { dek: Buffer; wrapped: WrappedDek } {
  const dek = createHash("sha256").update(`dek#${nonce}`).digest();
  const v = kek.version(kek.primaryVersion);
  usable(v);
  const wrapped = xorHex(dek, v.material);
  return { dek, wrapped: { keyName: kek.name, keyVersion: v.version, wrapped } };
}

export function unwrapDek(kek: KeyEncryptionKey, wrapped: WrappedDek): Buffer {
  const v = kek.version(wrapped.keyVersion);
  usable(v);
  return Buffer.from(xorHex(Buffer.from(wrapped.wrapped, "hex"), v.material), "hex");
}

function xorHex(a: Buffer, b: Buffer): string {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i]! ^ b[i % b.length]!;
  return out.toString("hex");
}

/** Encrypt under a fresh DEK, which is itself wrapped by the KEK. */
export function envelopeEncrypt(kek: KeyEncryptionKey, plaintext: string, nonce: string): Ciphertext {
  const { dek, wrapped } = newWrappedDek(kek, nonce);
  const iv = createHash("sha256").update(`iv#${nonce}`).digest().subarray(0, 12);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    dek: wrapped,
    iv: iv.toString("hex"),
    tag: cipher.getAuthTag().toString("hex"),
    body: body.toString("hex"),
  };
}

export function envelopeDecrypt(kek: KeyEncryptionKey, ct: Ciphertext): string {
  const dek = unwrapDek(kek, ct.dek);
  const decipher = createDecipheriv("aes-256-gcm", dek, Buffer.from(ct.iv, "hex"));
  decipher.setAuthTag(Buffer.from(ct.tag, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(ct.body, "hex")),
    decipher.final(),
  ]).toString("utf8");
}

// --- separation of duties ---------------------------------------------------

export const KEY_ADMIN_ROLE = "roles/cloudkms.admin";
export const KEY_USER_ROLE = "roles/cloudkms.cryptoKeyEncrypterDecrypter";

export interface KeyGrant {
  readonly principal: string;
  readonly role: string;
  readonly keyName: string;
}

/**
 * Principals holding both lifecycle and cryptographic authority over one key.
 * Derived from the grant set rather than declared, so adding a broad role
 * anywhere makes the violation reappear with no flag changed.
 */
export function separationOfDutiesViolations(grants: readonly KeyGrant[]): string[] {
  const admin = new Map<string, Set<string>>();
  const user = new Map<string, Set<string>>();
  for (const g of grants) {
    const bucket = g.role === KEY_ADMIN_ROLE ? admin : g.role === KEY_USER_ROLE ? user : null;
    if (!bucket) continue;
    if (!bucket.has(g.keyName)) bucket.set(g.keyName, new Set());
    bucket.get(g.keyName)!.add(g.principal);
  }
  const out: string[] = [];
  for (const [keyName, admins] of admin) {
    for (const p of admins) {
      if (user.get(keyName)?.has(p)) out.push(`${p}@${keyName}`);
    }
  }
  return out.sort();
}
