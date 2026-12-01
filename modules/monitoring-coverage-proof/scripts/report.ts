// Runs every scenario and writes results/results.json and results/report.md.
// Every figure in the article comes from one of these two files. No timestamps,
// so a re-run is byte-identical.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAmlExport, checkAmlExport } from "../src/amlinput.ts";
import type { Mutation } from "../src/coverage.ts";
import { alertSeries, type DetectorId } from "../src/detectors.ts";
import { SCENARIOS, oracleFor, runScenario, scenarioById, type ScenarioId } from "../src/scenarios.ts";
import { GAP_START_DAY, monthDays } from "../src/world.ts";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "results");
mkdirSync(out, { recursive: true });

const DETECTORS: DetectorId[] = ["alert-volume", "total-row-floor", "metric-absence", "per-source-rows"];
const MUTATIONS: Mutation[] = ["no-unknown-code", "no-expiry", "no-ingest-compare", "no-screen-compare", "no-distinct", "no-grace", "any-rule-counts"];
const pct = (a: number, b: number): number => (b === 0 ? 100 : Math.round((10000 * a) / b) / 100);

const runs = SCENARIOS.map((s) => runScenario(s));

const scenarios = runs.map((r) => ({
  id: r.scenario.id,
  title: r.scenario.title,
  isGap: r.scenario.isGap,
  checkedAt: r.scenario.checkAt,
  expected: [...r.scenario.expected].sort(),
  found: r.signature,
  pass: JSON.stringify(r.signature) === JSON.stringify([...r.scenario.expected].sort()),
  ledgerTransactions: r.ledger.length,
  alerts: r.alerts.length,
  coverage: {
    closedNonExemptTransactions: r.coverage.totals.ledgerCount,
    screened: r.coverage.totals.screened,
    countCoveragePct: pct(r.coverage.totals.screened, r.coverage.totals.ledgerCount),
    valueCoveragePct: pct(r.coverage.totals.screenedValueMinor, r.coverage.totals.ledgerValueMinor),
    gapRows: r.coverage.totals.gapRows,
    pendingRows: r.coverage.totals.pendingRows,
  },
}));

const matrix = runs.map((r) => ({
  id: r.scenario.id,
  isGap: r.scenario.isGap,
  detectors: Object.fromEntries(DETECTORS.map((d) => [d, r.detectors[d].firedDays.length])) as Record<DetectorId, number>,
  coverageCheck: r.coverage.totals.gapRows > 0 ? r.coverage.rows.filter((x) => x.status === "gap").map((x) => x.day).filter((d, i, a) => a.indexOf(d) === i).length : 0,
}));

const plantedGaps: ScenarioId[] = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "E1"];
const caughtCount = Object.fromEntries(
  [...DETECTORS, "coverage-check"].map((d) => [
    d,
    plantedGaps.filter((id) => {
      const m = matrix.find((x) => x.id === id);
      if (!m) return false;
      return d === "coverage-check" ? m.coverageCheck > 0 : m.detectors[d as DetectorId] > 0;
    }).length,
  ]),
);

const days = monthDays();
const series = Object.fromEntries(
  (["C0", "GALL", "G5"] as ScenarioId[]).map((id) => {
    const r = runs.find((x) => x.scenario.id === id);
    if (!r) throw new Error(id);
    const s = alertSeries(r.alerts, days, GAP_START_DAY);
    return [id, { counts: s.counts, baselineMean: Math.round(s.baselineMean * 10) / 10, low: Math.round(s.low * 10) / 10, high: Math.round(s.high * 10) / 10 }];
  }),
);

const gall = runs.find((x) => x.scenario.id === "GALL");
if (!gall) throw new Error("GALL");
const workedExample = gall.coverage.rows
  .filter((r) => r.day === GAP_START_DAY)
  .map((r) => ({ source: r.source, code: r.code, ledger: r.ledgerCount, ingested: r.ingestedDistinct, screened: r.screened, status: r.status, findings: r.findings }));

const mutations = MUTATIONS.map((m) => ({
  mutation: m,
  reddened: SCENARIOS.filter((s) => JSON.stringify(runScenario(s, m).signature) !== JSON.stringify([...s.expected].sort())).map((s) => s.id),
}));

const oracle = runs
  .filter((r) => r.scenario.checkAt.day === "2027-03-31")
  .map((r) => {
    const keys = r.coverage.rows.filter((x) => x.status === "gap").map((x) => `${x.day}|${x.code}`).sort();
    return { id: r.scenario.id, agree: JSON.stringify(keys) === JSON.stringify(oracleFor(r)), gapKeys: keys.length };
  });

const aml = (["C0", "GALL"] as ScenarioId[]).flatMap((id) => {
  const r = runScenario(scenarioById(id));
  return (["ledger", "monitoring-store"] as const).map((from) => {
    const c = checkAmlExport(r.ledger, buildAmlExport(from, r.ledger, r.store, "2027-03"), "2027-03");
    return { scenario: id, builtFrom: from, ledgerRows: c.ledgerRows, exportRows: c.exportRows, missingTotal: c.missingTotal, missingByCode: c.missingByCode };
  });
});

const results = {
  label: "Simulated result",
  generatedBy: "make report",
  world: { firstDay: days[0], lastDay: days[days.length - 1], gapStartDay: GAP_START_DAY },
  scenarios,
  detectionMatrix: matrix,
  plantedGaps,
  caughtCount,
  alertSeries: { days, ...series },
  workedExample: { scenario: "GALL", day: GAP_START_DAY, rows: workedExample },
  mutations,
  oracle,
  amlInput: aml,
};

writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2) + "\n");

const md: string[] = [];
md.push("# Monitoring coverage proof - results", "", "*Simulated result. Synthetic ledger, synthetic rules. Regenerate with `make report`.*", "");
md.push("## Scenarios", "", "| id | scenario | expected findings | found | pass | count coverage | value coverage |", "|---|---|---|---|---|---:|---:|");
for (const s of scenarios) md.push(`| ${s.id} | ${s.title} | ${s.expected.join("<br>") || "none"} | ${s.found.join("<br>") || "none"} | ${s.pass ? "yes" : "NO"} | ${s.coverage.countCoveragePct}% | ${s.coverage.valueCoveragePct}% |`);
md.push("", "## Detection matrix (days fired, from the gap day on)", "", `| id | ${DETECTORS.join(" | ")} | coverage check |`, `|---|${DETECTORS.map(() => "---:").join("|")}|---:|`);
for (const m of matrix) md.push(`| ${m.id} | ${DETECTORS.map((d) => m.detectors[d]).join(" | ")} | ${m.coverageCheck} |`);
md.push("", `Planted gaps caught (of ${plantedGaps.length}: ${plantedGaps.join(", ")}):`, "");
for (const [d, n] of Object.entries(caughtCount)) md.push(`- ${d}: ${n}`);
md.push("", `## Worked example: GALL on ${GAP_START_DAY}`, "", "| source | code | ledger | ingested | screened | status | findings |", "|---|---|---:|---:|---:|---|---|");
for (const w of workedExample) md.push(`| ${w.source} | ${w.code} | ${w.ledger} | ${w.ingested} | ${w.screened} | ${w.status} | ${w.findings.join(", ")} |`);
md.push("", "## Daily alerts (alert-volume control)", "", `| day | ${Object.keys(series).join(" | ")} |`, `|---|${Object.keys(series).map(() => "---:").join("|")}|`);
days.forEach((d, i) => md.push(`| ${d} | ${Object.values(series).map((s) => s.counts[i]).join(" | ")} |`));
md.push("", ...Object.entries(series).map(([k, s]) => `- ${k}: baseline mean ${s.baselineMean}, band ${s.low} to ${s.high}`));
md.push("", "## Mutations", "", "| mutation | scenarios reddened |", "|---|---|");
for (const m of mutations) md.push(`| ${m.mutation} | ${m.reddened.join(", ")} |`);
md.push("", "## Oracle agreement (month-end scenarios)", "", "| id | agree | gap rows |", "|---|---|---:|");
for (const o of oracle) md.push(`| ${o.id} | ${o.agree ? "yes" : "NO"} | ${o.gapKeys} |`);
md.push("", "## AML AI input export (Transaction table) completeness", "", "| scenario | built from | ledger rows | export rows | missing | missing by code |", "|---|---|---:|---:|---:|---|");
for (const a of aml) md.push(`| ${a.scenario} | ${a.builtFrom} | ${a.ledgerRows} | ${a.exportRows} | ${a.missingTotal} | ${Object.entries(a.missingByCode).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"} |`);
md.push("");
writeFileSync(join(out, "report.md"), md.join("\n"));

const failed = scenarios.filter((s) => !s.pass).length + oracle.filter((o) => !o.agree).length;
console.log(`report: ${scenarios.length} scenarios, ${failed} failures; wrote results/results.json and results/report.md`);
if (failed > 0) process.exit(1);
