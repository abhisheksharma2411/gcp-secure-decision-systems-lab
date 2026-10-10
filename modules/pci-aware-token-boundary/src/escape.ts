// The sensitive-data escape scan.
//
// After every scenario, walk everything the run emitted — logs, traces, error
// reports, queue messages, dead-letter payloads, analytics exports, backups,
// support views and files written to disk — and look for a value the test
// harness knows it put into the boundary.
//
// This is a conformance check, not a detector. Sensitive Data Protection
// assigns each finding a likelihood, because in production nobody knows what
// the sensitive value was. A test harness does know, so it can return a
// verdict instead of a probability. That asymmetry is the whole reason this
// check belongs in the test suite rather than in the runtime.
//
// The encodings below are the point. A value that survives a field-name
// redactor usually survives it in a different shape.

import { createHash } from "node:crypto";
import type { Artifact, Zone } from "./types.ts";

export type Encoding =
  | "raw"
  | "spaced"
  | "hyphenated"
  | "base64"
  | "hex"
  | "url"
  | "json-escaped"
  | "sha256"
  | "reversed";

export interface Representation {
  readonly encoding: Encoding;
  readonly text: string;
}

/**
 * Every form the same account number takes while still being that number.
 *
 * De-duplicated by text, because some encodings collapse for some inputs: a
 * pure digit string is its own JSON escaping, and a palindrome is its own
 * reversal. Reporting both would count one escape twice and would overstate
 * how many distinct shapes the scan is covering.
 */
export function representations(secret: string): Representation[] {
  const spaced = secret.replace(/(.{4})(?=.)/g, "$1 ");
  const hyphenated = secret.replace(/(.{4})(?=.)/g, "$1-");
  const candidates: Representation[] = [
    { encoding: "raw", text: secret },
    { encoding: "spaced", text: spaced },
    { encoding: "hyphenated", text: hyphenated },
    { encoding: "base64", text: Buffer.from(secret, "utf8").toString("base64") },
    { encoding: "hex", text: Buffer.from(secret, "utf8").toString("hex") },
    { encoding: "url", text: encodeURIComponent(spaced) },
    { encoding: "json-escaped", text: JSON.stringify(secret).slice(1, -1) },
    // An unsalted digest of a 16-digit number is a lookup key, not a
    // protection: the whole space is enumerable. It counts as an escape.
    { encoding: "sha256", text: createHash("sha256").update(secret).digest("hex") },
    { encoding: "reversed", text: [...secret].reverse().join("") },
  ];
  const seen = new Set<string>();
  return candidates.filter((r) => {
    if (r.text.length === 0 || seen.has(r.text)) return false;
    seen.add(r.text);
    return true;
  });
}

export interface EscapeFinding {
  readonly artifactKind: string;
  readonly component: string;
  readonly zone: Zone;
  readonly field: string;
  readonly encoding: Encoding;
}

export interface Surface {
  readonly kind: string;
  readonly component: string;
  readonly zone: Zone;
  readonly fields: Readonly<Record<string, string>>;
}

export function surfacesFromArtifacts(artifacts: readonly Artifact[]): Surface[] {
  return artifacts.map((a) => ({ kind: a.kind, component: a.component, zone: a.zone, fields: a.fields }));
}

/** One file on disk, presented to the scanner as a single-field surface. */
export function surfaceFromFile(path: string, contents: string): Surface {
  return { kind: "file", component: path, zone: "untrusted", fields: { contents } };
}

/**
 * Scan every surface for every representation of every secret.
 *
 * `allowedComponents` names the components permitted to hold the raw value —
 * the protected fixture location. Everything else is a finding, including a
 * component inside the cardholder data environment that had no business
 * writing it down.
 */
export function scanForEscapes(
  surfaces: readonly Surface[],
  secrets: readonly string[],
  allowedComponents: readonly string[] = [],
): EscapeFinding[] {
  const reps = secrets.flatMap((s) => representations(s));
  const findings: EscapeFinding[] = [];
  for (const surface of surfaces) {
    if (allowedComponents.includes(surface.component)) continue;
    for (const [field, value] of Object.entries(surface.fields)) {
      for (const rep of reps) {
        if (rep.text.length === 0) continue;
        if (value.includes(rep.text)) {
          findings.push({
            artifactKind: surface.kind,
            component: surface.component,
            zone: surface.zone,
            field,
            encoding: rep.encoding,
          });
        }
      }
    }
  }
  return findings.sort(
    (a, b) =>
      a.component.localeCompare(b.component) ||
      a.artifactKind.localeCompare(b.artifactKind) ||
      a.field.localeCompare(b.field) ||
      a.encoding.localeCompare(b.encoding),
  );
}

export interface EscapeReport {
  readonly surfacesScanned: number;
  readonly fieldsScanned: number;
  readonly representationsPerSecret: number;
  readonly findings: EscapeFinding[];
  readonly clean: boolean;
}

export function escapeReport(
  surfaces: readonly Surface[],
  secrets: readonly string[],
  allowedComponents: readonly string[] = [],
): EscapeReport {
  const findings = scanForEscapes(surfaces, secrets, allowedComponents);
  return {
    surfacesScanned: surfaces.length,
    fieldsScanned: surfaces.reduce((n, s) => n + Object.keys(s.fields).length, 0),
    representationsPerSecret: secrets.length === 0 ? 0 : representations(secrets[0]!).length,
    findings,
    clean: findings.length === 0,
  };
}
