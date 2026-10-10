// Negative controls.
//
// A suite that stays green when you remove the thing it tests is measuring
// nothing. Every mechanism this module claims to check is removed here, one at
// a time, and each removal must turn specific, named checks red.
//
// Two rules make the evidence mean something:
//
//   1. A mutation that reddens no check is rejected — it removed nothing.
//   2. A mutation that reddens every check is rejected too. "Everything broke"
//      does not show which check covers which mechanism.

import type { RedactionPolicy } from "./redaction.ts";
import { ArtifactSink, SafeEmitter, STRICT } from "./redaction.ts";
import type { Encoding, Surface } from "./escape.ts";
import { representations } from "./escape.ts";
import { classifyAll, type Classified } from "./boundary.ts";
import { NARROW, T0, HOUR } from "./fixtures.ts";
import { AccessPlane, DETOKENIZE, type Entitlement } from "./access.ts";
import { issuerFamilyOf, luhnValid, syntheticAccountNumber, TEST_ACCOUNT_PREFIX } from "./synthetic.ts";
import { KeyEncryptionKey } from "./kms.ts";
import { CiphertextTokenizer, VaultTokenizer, safeOutsideBoundary } from "./tokenizer.ts";

export interface Variant {
  readonly id: string;
  readonly redaction: RedactionPolicy;
  /** Which representations the escape scanner is willing to look for. */
  readonly encodings: readonly Encoding[];
  readonly grantsExpire: boolean;
  /** True when scope is read off a declared field instead of derived. */
  readonly scopeDeclared: boolean;
  readonly syntheticGuard: "prefix-and-issuer" | "luhn-only";
  readonly tokenOutsideBoundary: "VAULT_REFERENCE" | "CIPHERTEXT";
}

const ALL_ENCODINGS: readonly Encoding[] = [
  "raw", "spaced", "hyphenated", "base64", "hex", "url", "json-escaped", "sha256", "reversed",
];

export const BASELINE: Variant = {
  id: "baseline",
  redaction: STRICT,
  encodings: ALL_ENCODINGS,
  grantsExpire: true,
  scopeDeclared: false,
  syntheticGuard: "prefix-and-issuer",
  tokenOutsideBoundary: "VAULT_REFERENCE",
};

export const MUTATIONS: readonly Variant[] = [
  { ...BASELINE, id: "no-op" },
  { ...BASELINE, id: "field-name-redaction-only", redaction: { ...STRICT, suppressByShape: false } },
  { ...BASELINE, id: "raw-encoding-only", encodings: ["raw"] },
  { ...BASELINE, id: "grants-never-expire", grantsExpire: false },
  { ...BASELINE, id: "scope-declared-not-derived", scopeDeclared: true },
  { ...BASELINE, id: "luhn-only-guard", syntheticGuard: "luhn-only" },
  { ...BASELINE, id: "ciphertext-token-outside", tokenOutsideBoundary: "CIPHERTEXT" },
];

// --- the checks -------------------------------------------------------------

export interface Check {
  readonly id: string;
  readonly what: string;
  run(v: Variant): boolean;
}

function scanWith(v: Variant, surfaces: readonly Surface[], secret: string): number {
  const reps = representations(secret).filter((r) => v.encodings.includes(r.encoding));
  let n = 0;
  for (const s of surfaces) {
    for (const value of Object.values(s.fields)) {
      for (const rep of reps) if (value.includes(rep.text)) n += 1;
    }
  }
  return n;
}

/** A trace attribute whose name nobody thought to put on a suppression list. */
function traceSurfaces(v: Variant, secret: string): Surface[] {
  const sink = new ArtifactSink();
  const emitter = new SafeEmitter(sink, v.redaction);
  emitter.emit("trace", "order-service", "connected", {
    span: "charge",
    "payment.instrument": secret,
  });
  return sink.artifacts.map((a) => ({ kind: a.kind, component: a.component, zone: a.zone, fields: a.fields }));
}

function dlqSurfaces(v: Variant, secret: string): Surface[] {
  const sink = new ArtifactSink();
  const emitter = new SafeEmitter(sink, v.redaction);
  emitter.emit("dead_letter", "order-service", "connected", {
    topic: "charges.dlq",
    body: Buffer.from(secret, "utf8").toString("base64"),
  });
  return sink.artifacts.map((a) => ({ kind: a.kind, component: a.component, zone: a.zone, fields: a.fields }));
}

const DECLARED_SCOPE: Readonly<Record<string, boolean>> = {
  // What a team declares when it is asked which services are "payment"
  // services. The audit sink and the build pipeline are neither, so they are
  // declared out, and the declaration is wrong.
  "audit-sink": false,
  "build-pipeline": false,
};

function classifyUnder(v: Variant): Classified[] {
  const derived = classifyAll(NARROW);
  if (!v.scopeDeclared) return derived;
  return derived.map((c) =>
    DECLARED_SCOPE[c.component] === false
      ? { component: c.component, scope: "OUT_OF_SCOPE" as const, because: "declared out of scope" }
      : c,
  );
}

function entitlement(): Entitlement {
  return {
    id: "detokenize-for-dispute",
    requesters: ["analyst@lab.invalid"],
    roles: ["roles/lab.detokenizer"],
    resource: "token-service",
    maxDurationMs: 4 * HOUR,
    justificationRequired: true,
    approverRequired: true,
  };
}

function guardAccepts(v: Variant, digits: string): boolean {
  if (v.syntheticGuard === "luhn-only") return !luhnValid(digits);
  const family = issuerFamilyOf(digits);
  if (family !== null && !digits.startsWith(TEST_ACCOUNT_PREFIX)) return false;
  return digits.startsWith(TEST_ACCOUNT_PREFIX);
}

export const CHECKS: readonly Check[] = [
  {
    id: "K1",
    what: "an account number in an unlisted trace attribute is suppressed before the write",
    run: (v) => scanWith(v, traceSurfaces(v, syntheticAccountNumber(7)), syntheticAccountNumber(7)) === 0,
  },
  {
    id: "K2",
    what: "a base64 account number in a dead-letter payload is found by the scan",
    run: (v) => {
      const secret = syntheticAccountNumber(7);
      // The scanner must find it, because the redactor cannot see through the
      // encoding. A scan that finds nothing here is a scan that is not looking.
      return scanWith(v, dlqSurfaces(v, secret), secret) > 0;
    },
  },
  {
    id: "K3",
    what: "a temporary detokenization grant stops working when it expires",
    run: (v) => {
      const analyst = { id: "analyst@lab.invalid", kind: "human" as const };
      const issuing = new AccessPlane([], [entitlement()]);
      const granted = issuing.requestGrant(
        "detokenize-for-dispute",
        analyst,
        2 * HOUR,
        T0,
        "dispute 4471",
        "lead@lab.invalid",
      );
      // The mutation is one field: the same grant, issued with no end date.
      const effective = v.grantsExpire ? granted : granted.map((g) => ({ ...g, expiresAtMs: null }));
      const plane = new AccessPlane(effective, []);
      try {
        plane.authorizeHuman(analyst, DETOKENIZE, "token-service", T0 + 9 * HOUR);
        return false;
      } catch {
        return true;
      }
    },
  },
  {
    id: "K4",
    what: "the audit sink and the build pipeline are in scope because of what they can do",
    run: (v) => {
      const classified = classifyUnder(v);
      const sink = classified.find((c) => c.component === "audit-sink");
      const build = classified.find((c) => c.component === "build-pipeline");
      return sink?.scope !== "OUT_OF_SCOPE" && build?.scope !== "OUT_OF_SCOPE";
    },
  },
  {
    id: "K5",
    what: "a live-issuer account number is refused even when its check digit is wrong",
    run: (v) => {
      // Assembled at run time; no account number literal exists in this file.
      const body = "4" + "1".repeat(14);
      const bad = body + "0";
      const mistyped = luhnValid(bad) ? body + "1" : bad;
      return !guardAccepts(v, mistyped);
    },
  },
  {
    id: "K6",
    what: "a token handed outside the boundary cannot be reversed by its holder",
    run: (v) => {
      const kek = new KeyEncryptionKey("projects/pay-security/keys/pan-kek", T0);
      const pan = syntheticAccountNumber(7);
      const token =
        v.tokenOutsideBoundary === "CIPHERTEXT"
          ? new CiphertextTokenizer(kek).tokenize(pan)
          : new VaultTokenizer(kek, T0).tokenize(pan);
      // The analytics service account was granted encrypter/decrypter on the
      // key eighteen months ago, for a migration that finished.
      return safeOutsideBoundary(token, true);
    },
  },
];

// --- the runner -------------------------------------------------------------

export interface MutationResult {
  readonly mutation: string;
  readonly reddened: string[];
  readonly rejected: string | null;
}

/**
 * The rule that decides whether a mutation counts as evidence. Exported so a
 * test can exercise it directly, rather than restating it.
 */
export function rejectionFor(
  mutationId: string,
  reddened: readonly string[],
  checkCount: number,
): string | null {
  if (mutationId === "no-op") return null;
  if (reddened.length === 0) return "removed nothing";
  if (reddened.length === checkCount) return "blunt: reddened every check";
  return null;
}

export function runControls(): MutationResult[] {
  const baseline = new Set(CHECKS.filter((c) => c.run(BASELINE)).map((c) => c.id));
  return MUTATIONS.map((m) => {
    const reddened = CHECKS.filter((c) => baseline.has(c.id) && !c.run(m)).map((c) => c.id);
    return { mutation: m.id, reddened, rejected: rejectionFor(m.id, reddened, CHECKS.length) };
  });
}

/** Which checks pass with nothing removed. Every one of them, or the suite is broken. */
export function baselineGreen(): string[] {
  return CHECKS.filter((c) => c.run(BASELINE)).map((c) => c.id);
}
