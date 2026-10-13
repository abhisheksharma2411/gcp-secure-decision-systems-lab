// The escape scan, which is the part of this module worth copying.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  escapeReport,
  representations,
  scanForEscapes,
  surfaceFromFile,
  surfacesFromArtifacts,
} from "../src/escape.ts";
import type { Surface } from "../src/escape.ts";
import { ArtifactSink, REDACTED, SafeEmitter, SinkFilteredEmitter, STRICT, redact } from "../src/redaction.ts";
import { syntheticAccountNumber } from "../src/synthetic.ts";
import { run } from "../src/scenario.ts";

const PAN = syntheticAccountNumber(7);

function surfaces(fields: Record<string, string>): Surface[] {
  return [{ kind: "log", component: "order-service", zone: "connected", fields }];
}

test("X1 eight distinct representations of one value, and the raw form is one of them", () => {
  const reps = representations(PAN);
  // Nine encodings are defined; a pure digit string is its own JSON escaping,
  // so that one collapses into `raw` and is dropped rather than counted twice.
  assert.equal(reps.length, 8);
  assert.deepEqual(
    [...new Set(reps.map((r) => r.encoding))].sort(),
    ["base64", "hex", "hyphenated", "raw", "reversed", "sha256", "spaced", "url"],
  );
  assert.equal(new Set(reps.map((r) => r.text)).size, 8);
});

test("X2 the scan finds an account number in every encoding it is hiding in", () => {
  for (const rep of representations(PAN)) {
    const findings = scanForEscapes(surfaces({ body: `prefix ${rep.text} suffix` }), [PAN]);
    assert.equal(findings.length >= 1, true, rep.encoding);
    assert.ok(findings.some((f) => f.encoding === rep.encoding), rep.encoding);
  }
});

test("X3 a clean surface produces no finding", () => {
  const report = escapeReport(surfaces({ token: "tok_abc", amount: "4200" }), [PAN]);
  assert.deepEqual(report.findings, []);
  assert.equal(report.clean, true);
});

test("X4 an unsalted digest of an account number counts as an escape", () => {
  const sha = representations(PAN).find((r) => r.encoding === "sha256")!;
  const findings = scanForEscapes(surfaces({ joinKey: sha.text }), [PAN]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.encoding, "sha256");
});

test("X5 the protected fixture location is the only exemption", () => {
  const inFixture: Surface[] = [{ kind: "file", component: "tests/fixtures", zone: "cde", fields: { pan: PAN } }];
  assert.equal(scanForEscapes(inFixture, [PAN], ["tests/fixtures"]).length, 0);
  assert.equal(scanForEscapes(inFixture, [PAN], []).length, 1);
});

test("X6 a file on disk is scanned the same way an artifact is", () => {
  const f = surfaceFromFile("results/report.md", `| copies | 13 |\n| pan | ${PAN} |`);
  const findings = scanForEscapes([f], [PAN]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.component, "results/report.md");
});

test("X7 the wide design leaks through every artifact kind the scan knows about", () => {
  const outcome = run("WIDE");
  assert.equal(outcome.escape.clean, false);
  const kinds = new Set(outcome.escape.findings.map((f) => f.artifactKind.replace("received:", "")));
  for (const expected of [
    "log", "trace", "message", "error_report", "dead_letter", "analytics_export", "support_view", "backup",
  ]) {
    assert.ok(kinds.has(expected), `expected an escape through ${expected}`);
  }
});

test("X8 the narrow design emits the same artifacts and none of them carry the value", () => {
  const outcome = run("NARROW");
  assert.deepEqual(outcome.escape.findings, []);
  assert.equal(outcome.escape.clean, true);
  // Nine, not the wide design's eight: the token service logs its own
  // issuance. The difference that matters is what is inside them.
  assert.equal(outcome.sink.artifacts.length, 9);
  assert.deepEqual(outcome.componentsThatSawAccountData, ["token-service"]);
});

test("X9 dropping a field at the sink does not stop the escape", () => {
  const sink = new ArtifactSink();
  const filtered = new SinkFilteredEmitter(sink, ["pan"]);
  filtered.emit("log", "checkout-web", "cde", { event: "submitted", pan: PAN });

  // Nothing in the stored artifact.
  assert.deepEqual(scanForEscapes(surfacesFromArtifacts(sink.artifacts), [PAN]), []);
  // The write still carried it.
  const received = filtered.received.map((a) => ({
    kind: `received:${a.kind}`, component: a.component, zone: a.zone, fields: a.fields,
  }));
  assert.equal(scanForEscapes(received, [PAN]).length, 1);
});

test("X10 redacting before the write removes it from both", () => {
  const sink = new ArtifactSink();
  const safe = new SafeEmitter(sink, STRICT);
  safe.emit("log", "checkout-web", "cde", { event: "submitted", pan: PAN });
  assert.equal(sink.artifacts[0]!.fields.pan, REDACTED);
  assert.deepEqual(scanForEscapes(surfacesFromArtifacts(sink.artifacts), [PAN]), []);
});

test("X11 shape redaction catches a field nobody put on the suppression list", () => {
  const r = redact({ "payment.instrument": PAN }, STRICT);
  assert.equal(r.fields["payment.instrument"], REDACTED);
  assert.deepEqual(r.suppressed, ["payment.instrument"]);
});

test("X12 shape redaction does not see through an encoding, and the scan does", () => {
  const encoded = Buffer.from(PAN, "utf8").toString("base64");
  const r = redact({ body: encoded }, STRICT);
  assert.equal(r.fields.body, encoded, "the redactor leaves it alone");
  assert.equal(scanForEscapes(surfaces({ body: encoded }), [PAN]).length, 1, "the scan finds it");
});

test("X13 the report counts what it looked at, so a scan of nothing cannot pass", () => {
  const outcome = run("NARROW");
  assert.ok(outcome.escape.surfacesScanned >= 9);
  assert.ok(outcome.escape.fieldsScanned >= 18);
  assert.equal(outcome.escape.representationsPerSecret, 8);
});
