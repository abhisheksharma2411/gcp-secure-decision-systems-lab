// The gate that keeps real card data out of a public lab.
//
// Every fixture here is assembled from parts at run time. No account number
// literal appears in this file, which is also what keeps the repository secret
// scan clean.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RealCardDataRefused,
  TEST_ACCOUNT_LENGTH,
  TEST_ACCOUNT_PREFIX,
  assertSynthetic,
  classify,
  issuerFamilyOf,
  luhnCheckDigit,
  luhnValid,
  normalise,
  syntheticAccountNumber,
  truncate,
} from "../src/synthetic.ts";

function withCheckDigit(body: string): string {
  return body + luhnCheckDigit(body);
}

test("S1 a synthetic account number is in the test range and passes a mod-10 check", () => {
  const pan = syntheticAccountNumber(7);
  assert.equal(pan.length, TEST_ACCOUNT_LENGTH);
  assert.ok(pan.startsWith(TEST_ACCOUNT_PREFIX));
  assert.ok(luhnValid(pan));
  assert.equal(issuerFamilyOf(pan), null);
});

test("S2 the generator is deterministic and distinct per seed", () => {
  assert.equal(syntheticAccountNumber(7), syntheticAccountNumber(7));
  assert.notEqual(syntheticAccountNumber(7), syntheticAccountNumber(8));
});

test("S3 a live-issuer account number is refused, whatever its check digit", () => {
  for (const head of ["4", "51", "2221", "34", "37", "6011", "65", "3528", "62", "36"]) {
    const body = (head + "0".repeat(32)).slice(0, TEST_ACCOUNT_LENGTH - 1);
    const valid = withCheckDigit(body);
    const invalid = body + String((Number(valid.slice(-1)) + 1) % 10);

    assert.throws(() => assertSynthetic(valid), RealCardDataRefused, `valid-checksum ${head}`);
    assert.throws(() => assertSynthetic(invalid), RealCardDataRefused, `broken-checksum ${head}`);
  }
});

test("S4 the refusal names the issuer family and the rule that fired", () => {
  const body = ("4" + "0".repeat(32)).slice(0, TEST_ACCOUNT_LENGTH - 1);
  try {
    assertSynthetic(withCheckDigit(body));
    assert.fail("expected a refusal");
  } catch (err) {
    assert.ok(err instanceof RealCardDataRefused);
    assert.equal(err.reason, "live-issuer-range");
    assert.equal(err.issuerFamily, "visa");
  }
});

test("S5 a value outside the test range is refused even with no issuer match", () => {
  // Leading 7 belongs to no family in the table, so only the allow-list stops it.
  const body = ("7" + "3".repeat(32)).slice(0, TEST_ACCOUNT_LENGTH - 1);
  try {
    assertSynthetic(withCheckDigit(body));
    assert.fail("expected a refusal");
  } catch (err) {
    assert.ok(err instanceof RealCardDataRefused);
    assert.equal(err.reason, "outside-test-range");
    assert.equal(err.issuerFamily, null);
  }
});

test("S6 a truncated live-issuer number is refused before the length check", () => {
  // Someone pastes the first eight digits of a real card into a bug report.
  const partial = "4" + "9".repeat(7);
  try {
    assertSynthetic(partial);
    assert.fail("expected a refusal");
  } catch (err) {
    assert.ok(err instanceof RealCardDataRefused);
    assert.equal(err.reason, "live-issuer-range");
  }
});

test("S7 separators are normalised before any decision is taken", () => {
  const pan = syntheticAccountNumber(11);
  const spaced = pan.replace(/(.{4})(?=.)/g, "$1 ");
  const hyphenated = pan.replace(/(.{4})(?=.)/g, "$1-");
  assert.equal(normalise(spaced), pan);
  assert.equal(assertSynthetic(spaced), pan);
  assert.equal(assertSynthetic(hyphenated), pan);
});

test("S8 non-digit and empty input is refused rather than ignored", () => {
  for (const bad of ["", "   ", "not-a-number", "9999-00ab-cdef-1234"]) {
    assert.throws(() => assertSynthetic(bad), RealCardDataRefused, bad);
  }
});

test("S9 classify reports the four facts a refusal is built from", () => {
  const pan = syntheticAccountNumber(7);
  const c = classify(pan);
  assert.deepEqual(
    { luhnValid: c.luhnValid, issuerFamily: c.issuerFamily, inTestRange: c.inTestRange },
    { luhnValid: true, issuerFamily: null, inTestRange: true },
  );
});

test("S10 truncation keeps six leading and four trailing digits and nothing else", () => {
  const pan = syntheticAccountNumber(7);
  const t = truncate(pan);
  assert.equal(t.length, pan.length);
  assert.equal(t.slice(0, 6), pan.slice(0, 6));
  assert.equal(t.slice(-4), pan.slice(-4));
  assert.equal(t.slice(6, -4), "*".repeat(6));
  // The display form must not contain the value it describes.
  assert.ok(!t.includes(pan));
});

test("S11 no account-number-shaped literal exists anywhere in the module source", () => {
  // The lab's own guard against the mistake it is warning about.
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const shape = /(?<![0-9])(?:[0-9][ -]?){11,18}[0-9](?![0-9])/g;
  const skipDirs = new Set(["node_modules", ".git", "results"]);
  const findings: string[] = [];

  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (skipDirs.has(name)) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.(ts|md|json|py|sh)$/.test(name)) continue;
      if (name === "package-lock.json") continue;
      const text = readFileSync(path, "utf8");
      for (const match of text.matchAll(shape)) {
        const digits = normalise(match[0]);
        if (digits.length >= 12 && digits.length <= 19) findings.push(`${name}: ${digits.length} digits`);
      }
    }
  };

  walk(root);
  assert.deepEqual(findings, []);
});
