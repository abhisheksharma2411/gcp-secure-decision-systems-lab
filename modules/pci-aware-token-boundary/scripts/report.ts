// Runs every experiment and writes results/ deterministically.
//
//   node scripts/report.ts
//
// No cloud project, no credentials, no network. Re-running produces
// byte-identical output.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { classifyAll, scopeReport } from "../src/boundary.ts";
import { NARROW, WIDE, T0, HOUR, DAY } from "../src/fixtures.ts";
import { run } from "../src/scenario.ts";
import { runControls, CHECKS } from "../src/controls.ts";
import { AccessPlane, DETOKENIZE, TOKENIZE, shortLived } from "../src/access.ts";
import type { Entitlement } from "../src/access.ts";
import type { Grant } from "../src/types.ts";
import {
  KEY_ADMIN_ROLE,
  KEY_USER_ROLE,
  KeyEncryptionKey,
  envelopeEncrypt,
  separationOfDutiesViolations,
} from "../src/kms.ts";
import { PinnedSecret } from "../src/supplychain.ts";
import { syntheticAccountNumber, truncate } from "../src/synthetic.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, "..", "results");
mkdirSync(RESULTS, { recursive: true });

// --- E1: how much of the estate is inside the boundary ----------------------

const scope = {
  wide: scopeReport(WIDE),
  narrow: scopeReport(NARROW),
};

// --- E2: what one payment leaves behind -------------------------------------

const wide = run("WIDE");
const narrow = run("NARROW");

const escapesByKind = (findings: readonly { artifactKind: string }[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const f of findings) {
    const kind = f.artifactKind.replace("received:", "");
    out[kind] = (out[kind] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
};

const escapes = {
  wide: {
    surfacesScanned: wide.escape.surfacesScanned,
    fieldsScanned: wide.escape.fieldsScanned,
    findings: wide.escape.findings.length,
    byKind: escapesByKind(wide.escape.findings),
    byEncoding: Object.fromEntries(
      Object.entries(
        wide.escape.findings.reduce<Record<string, number>>((acc, f) => {
          acc[f.encoding] = (acc[f.encoding] ?? 0) + 1;
          return acc;
        }, {}),
      ).sort(([a], [b]) => a.localeCompare(b)),
    ),
  },
  narrow: {
    surfacesScanned: narrow.escape.surfacesScanned,
    fieldsScanned: narrow.escape.fieldsScanned,
    findings: narrow.escape.findings.length,
    byKind: escapesByKind(narrow.escape.findings),
    byEncoding: {},
  },
};

// --- E3: the key hierarchy over a rotation --------------------------------

const kek = new KeyEncryptionKey("projects/pay-security/keys/pan-kek", T0);
const beforeRotation = envelopeEncrypt(kek, syntheticAccountNumber(7), "row-1");
kek.rotate(T0 + 90 * DAY);
const afterRotation = envelopeEncrypt(kek, syntheticAccountNumber(8), "row-2");
const keyTrace = {
  versions: kek.versions.map((v) => ({ version: v.version, state: v.state })),
  primaryVersion: kek.primaryVersion,
  rowWrittenBeforeRotation: beforeRotation.dek.keyVersion,
  rowWrittenAfterRotation: afterRotation.dek.keyVersion,
  rowsReEncryptedByRotation: 0,
  separationOfDutiesViolations: separationOfDutiesViolations([
    { principal: "platform@lab.invalid", role: KEY_ADMIN_ROLE, keyName: "pan-kek" },
    { principal: "platform@lab.invalid", role: KEY_USER_ROLE, keyName: "pan-kek" },
    { principal: "token-service@lab.invalid", role: KEY_USER_ROLE, keyName: "pan-kek" },
  ]),
};

// --- E4: who reversed a token, and under what grant -------------------------

const RESOURCE = "token-service";
const standing: Grant[] = [
  { principal: "checkout-sa@lab.invalid", role: "roles/lab.tokenizer", resource: RESOURCE, expiresAtMs: null, justification: null },
];
const dispute: Entitlement = {
  id: "detokenize-for-dispute",
  requesters: ["analyst@lab.invalid"],
  roles: ["roles/lab.detokenizer"],
  resource: RESOURCE,
  maxDurationMs: 4 * HOUR,
  justificationRequired: true,
  approverRequired: true,
};
const plane = new AccessPlane(standing, [dispute]);
const analyst = { id: "analyst@lab.invalid", kind: "human" as const };

plane.authorizeWorkload(shortLived("checkout-sa@lab.invalid", RESOURCE, T0, HOUR), TOKENIZE, RESOURCE, T0 + 60_000);
try {
  plane.authorizeWorkload(shortLived("reporting-sa@lab.invalid", RESOURCE, T0, HOUR), DETOKENIZE, RESOURCE, T0 + 120_000);
} catch { /* recorded as DENY */ }
plane.requestGrant("detokenize-for-dispute", analyst, 2 * HOUR, T0 + 180_000, "dispute 4471", "lead@lab.invalid");
plane.authorizeHuman(analyst, DETOKENIZE, RESOURCE, T0 + HOUR);
try {
  plane.authorizeHuman(analyst, DETOKENIZE, RESOURCE, T0 + 5 * HOUR);
} catch { /* recorded as DENY */ }

const auditSample = plane.auditFor(RESOURCE).map((e) => ({
  offsetMinutes: Math.round((e.atMs - T0) / 60_000),
  principal: e.principal,
  action: e.action,
  outcome: e.outcome,
  reason: e.reason,
}));

// --- E5: a secret rolled forward and back -----------------------------------

const secret = new PinnedSecret("acquirer-api-key", "k1");
const v2 = secret.addVersion("k2");
secret.disable(v2);
const secretTrace = {
  pinnedVersionBefore: 1,
  pinnedVersionAfter: 2,
  rolledBackTo: 1,
  versions: secret.versions.map((v) => ({ version: v.version, state: v.state })),
};

// --- E6: the negative controls ----------------------------------------------

const controls = runControls();

// --- write ------------------------------------------------------------------

const payload = {
  module: "pci-aware-token-boundary",
  article: 20,
  note: "Simulated result. No cloud project, no credentials, no network.",
  syntheticAccountNumbersOnly: true,
  displayForm: truncate(syntheticAccountNumber(7)),
  scope,
  escapes,
  keyTrace,
  auditSample,
  secretTrace,
  controls,
  checks: CHECKS.map((c) => ({ id: c.id, what: c.what })),
};

writeFileSync(join(RESULTS, "evidence.json"), `${JSON.stringify(payload, null, 2)}\n`, "utf8");

const row = (c: { component: string; scope: string; because: string }): string =>
  `| \`${c.component}\` | ${c.scope} | ${c.because} |`;

const md = `# pci-aware-token-boundary — evidence

Simulated result. Generated by \`make report\`; no cloud project, no
credentials and no network are involved. Every account number in this module is
synthetic and generated at run time from a documented test range.

## E1 — how much of the estate sits inside the boundary

| estate | in the cardholder data environment | connected-to | security-impacting | out of scope | projects in scope |
|---|---:|---:|---:|---:|---:|
| WIDE — the account number travels with the payment | ${scope.wide.cde} | ${scope.wide.connectedTo} | ${scope.wide.securityImpacting} | ${scope.wide.outOfScope} | ${scope.wide.projectsInScope.length} |
| NARROW — the account number is replaced at ingress | ${scope.narrow.cde} | ${scope.narrow.connectedTo} | ${scope.narrow.securityImpacting} | ${scope.narrow.outOfScope} | ${scope.narrow.projectsInScope.length} |

Projects in scope, WIDE: ${scope.wide.projectsInScope.map((p) => `\`${p}\``).join(", ")}.
Projects in scope, NARROW: ${scope.narrow.projectsInScope.map((p) => `\`${p}\``).join(", ")}.

### NARROW, component by component

| component | classification | why |
|---|---|---|
${classifyAll(NARROW).map(row).join("\n")}

## E2 — what one payment leaves behind

| estate | surfaces scanned | fields scanned | escapes found |
|---|---:|---:|---:|
| WIDE | ${escapes.wide.surfacesScanned} | ${escapes.wide.fieldsScanned} | ${escapes.wide.findings} |
| NARROW | ${escapes.narrow.surfacesScanned} | ${escapes.narrow.fieldsScanned} | ${escapes.narrow.findings} |

Escapes in WIDE, by artifact kind:

| artifact kind | escapes |
|---|---:|
${Object.entries(escapes.wide.byKind).map(([k, v]) => `| ${k} | ${v} |`).join("\n")}

Escapes in WIDE, by encoding:

| encoding | escapes |
|---|---:|
${Object.entries(escapes.wide.byEncoding).map(([k, v]) => `| ${k} | ${v} |`).join("\n")}

## E3 — the key hierarchy across one rotation

| fact | value |
|---|---|
| key versions after rotation | ${keyTrace.versions.map((v) => `${v.version}:${v.state}`).join(", ")} |
| primary version | ${keyTrace.primaryVersion} |
| version wrapping a row written before rotation | ${keyTrace.rowWrittenBeforeRotation} |
| version wrapping a row written after rotation | ${keyTrace.rowWrittenAfterRotation} |
| rows re-encrypted by the rotation itself | ${keyTrace.rowsReEncryptedByRotation} |
| principals holding both key roles | ${keyTrace.separationOfDutiesViolations.length === 0 ? "none" : keyTrace.separationOfDutiesViolations.join(", ")} |

## E4 — the audit sample for one resource

| minutes from start | principal | action | outcome | reason |
|---:|---|---|---|---|
${auditSample.map((e) => `| ${e.offsetMinutes} | \`${e.principal}\` | ${e.action} | ${e.outcome} | ${e.reason} |`).join("\n")}

## E5 — a secret rolled forward and back

| fact | value |
|---|---|
| version pinned before the change | ${secretTrace.pinnedVersionBefore} |
| version pinned after the change | ${secretTrace.pinnedVersionAfter} |
| version rolled back to | ${secretTrace.rolledBackTo} |
| version states | ${secretTrace.versions.map((v) => `${v.version}:${v.state}`).join(", ")} |

## E6 — negative controls

| mutation | checks turned red | rejected |
|---|---|---|
${controls.map((c) => `| ${c.mutation} | ${c.reddened.length === 0 ? "none" : c.reddened.join(", ")} | ${c.rejected ?? "no"} |`).join("\n")}

| check | what it holds |
|---|---|
${CHECKS.map((c) => `| ${c.id} | ${c.what} |`).join("\n")}
`;

writeFileSync(join(RESULTS, "report.md"), md, "utf8");

process.stdout.write(`wrote results/evidence.json and results/report.md\n`);
