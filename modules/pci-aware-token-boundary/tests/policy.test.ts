// What may run inside the boundary, and which secret version it reads.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AdmissionRefused,
  PinnedSecret,
  SecretVersionUnavailable,
  admit,
  floatingDependencies,
  vulnerableDependencies,
} from "../src/supplychain.ts";
import type { AdmissionPolicy, BuildArtifact } from "../src/supplychain.ts";

const POLICY: AdmissionPolicy = {
  requiredAuthorities: ["build-attestor", "vulnerability-attestor"],
  requirePinnedDependencies: true,
  blockedVersions: ["left-pad@1.0.3"],
};

function build(over: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    digest: "sha256:aa11",
    attestations: [
      { authority: "build-attestor", digest: "sha256:aa11" },
      { authority: "vulnerability-attestor", digest: "sha256:aa11" },
    ],
    dependencies: [{ name: "left-pad", version: "1.0.4", known: ["1.0.3", "1.0.4"] }],
    ...over,
  };
}

test("P1 a build with both attestations and pinned dependencies is admitted", () => {
  assert.doesNotThrow(() => admit(build(), POLICY));
});

test("P2 a build with no provenance is refused at deploy time", () => {
  try {
    admit(build({ attestations: [] }), POLICY);
    assert.fail("expected a refusal");
  } catch (err) {
    assert.ok(err instanceof AdmissionRefused);
    assert.match(err.reason, /no attestation from build-attestor/);
  }
});

test("P3 an attestation for a different digest does not admit this image", () => {
  const b = build({ attestations: [{ authority: "build-attestor", digest: "sha256:bb22" }, { authority: "vulnerability-attestor", digest: "sha256:aa11" }] });
  assert.throws(() => admit(b, POLICY), AdmissionRefused);
});

test("P4 a floating dependency range is a finding, not a convenience", () => {
  const b = build({ dependencies: [{ name: "left-pad", version: "^1.0.4", known: [] }] });
  assert.deepEqual(floatingDependencies(b), ["left-pad"]);
  assert.throws(() => admit(b, POLICY), AdmissionRefused);
});

test("P5 a known-vulnerable pinned version is refused even though it is pinned", () => {
  const b = build({ dependencies: [{ name: "left-pad", version: "1.0.3", known: [] }] });
  assert.deepEqual(vulnerableDependencies(b, POLICY), ["left-pad@1.0.3"]);
  assert.throws(() => admit(b, POLICY), AdmissionRefused);
});

test("P6 a workload reads the version it was configured with, not whatever is newest", () => {
  const s = new PinnedSecret("acquirer-api-key", "v1-payload");
  const pinned = 1;
  s.addVersion("v2-payload");
  assert.equal(s.access(pinned), "v1-payload");
  assert.equal(s.latestVersion(), 2);
});

test("P7 a bad new version is rolled back by changing one number", () => {
  const s = new PinnedSecret("acquirer-api-key", "good");
  const v2 = s.addVersion("broken");
  assert.equal(s.access(v2), "broken");
  // The rollback is a configuration change, not a secret edit.
  assert.equal(s.access(1), "good");
  s.disable(v2);
  assert.throws(() => s.access(v2), SecretVersionUnavailable);
  assert.equal(s.access(1), "good");
});

test("P8 disable is reversible and destroy is not", () => {
  const s = new PinnedSecret("acquirer-api-key", "good");
  const v2 = s.addVersion("next");
  s.disable(v2);
  s.enable(v2);
  assert.equal(s.access(v2), "next");
  s.destroy(v2);
  assert.throws(() => s.enable(v2), SecretVersionUnavailable);
  assert.throws(() => s.access(v2), SecretVersionUnavailable);
});

test("P9 destroying every version leaves the workload with nothing to read", () => {
  const s = new PinnedSecret("acquirer-api-key", "only");
  s.destroy(1);
  assert.throws(() => s.latestVersion(), SecretVersionUnavailable);
});
