// The module-specific gate: run every scenario, then scan everything it wrote
// to disk for any representation of the account numbers it was given.
//
//   node scripts/escape-scan.ts
//
// This is the part of the module worth copying into a real pipeline. A test
// harness knows exactly which sensitive values it put in, so it can give a
// verdict rather than a likelihood — and it can look for the value in every
// shape it might have taken on the way out.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { run } from "../src/scenario.ts";
import { scanForEscapes, surfaceFromFile, surfacesFromArtifacts } from "../src/escape.ts";
import { syntheticAccountNumber } from "../src/synthetic.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const TEXT = /\.(ts|js|mjs|json|md|py|sh|yaml|yml|txt|html|svg)$/;

/** Every synthetic account number any scenario or test uses. */
const SECRETS = [7, 8, 9, 11].map((seed) => syntheticAccountNumber(seed));

function files(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      files(path, acc);
      continue;
    }
    if (!TEXT.test(name) || name === "package-lock.json") continue;
    acc.push(path);
  }
  return acc;
}

// 1. Everything the narrow design emits in memory.
const narrow = run("NARROW");
const memoryFindings = scanForEscapes(surfacesFromArtifacts(narrow.sink.artifacts), SECRETS);

// 2. Everything on disk, including generated results and this module's own
//    source. A fixture that ends up committed is the same failure as a log line.
const diskSurfaces = files(ROOT).map((p) => surfaceFromFile(relative(ROOT, p), readFileSync(p, "utf8")));
const diskFindings = scanForEscapes(diskSurfaces, SECRETS);

const findings = [...memoryFindings, ...diskFindings];

process.stdout.write(
  `escape scan: ${narrow.sink.artifacts.length} emitted artifacts, ` +
    `${diskSurfaces.length} files, ${SECRETS.length} synthetic account numbers, ` +
    `${findings.length} finding(s)\n`,
);

if (findings.length > 0) {
  for (const f of findings) {
    process.stdout.write(`  - ${f.artifactKind} ${f.component} field=${f.field} encoding=${f.encoding}\n`);
  }
  process.exit(1);
}

// 3. The scan must be capable of finding something, or a clean result means
//    nothing. Plant one and confirm it is caught.
const planted = scanForEscapes(
  [surfaceFromFile("planted", `token=tok_x pan=${SECRETS[0]}`)],
  SECRETS,
);
if (planted.length === 0) {
  process.stdout.write("escape scan FAILED: the scanner did not find a planted value\n");
  process.exit(1);
}
process.stdout.write("escape scan: planted control found, scanner is live\n");
process.stdout.write("escape scan: PASS\n");
