// The scenario catalogue. Every planted gap starts on GAP_START_DAY, so the
// first fourteen days are a clean baseline for the alert-volume control.
//
// `expected` is written by hand from the scenario's definition, before looking at
// any output: the exact set of KIND:CODE findings the coverage check must raise.

import { checkCoverage, findingSignature, type CoverageReport, type Mutation } from "./coverage.ts";
import {
  alertVolume, metricAbsence, perSourceRows, totalRowFloor,
  type DetectorId, type DetectorResult,
} from "./detectors.ts";
import { baseInventory, type InventoryEntry } from "./inventory.ts";
import { oracleGapKeys } from "./oracle.ts";
import { baseConfig, runPipeline, type PipelineConfig } from "./pipeline.ts";
import type { Alert, Instant, LedgerTx, MonitoredRow } from "./types.ts";
import { GAP_START_DAY, generateLedger, monthDays, type WorldOptions } from "./world.ts";

export type ScenarioId = "C0" | "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "GALL" | "L1" | "E1";

export interface Scenario {
  id: ScenarioId;
  title: string;
  /** True when the scenario plants a real coverage gap. */
  isGap: boolean;
  world: WorldOptions;
  configure: (cfg: PipelineConfig) => void;
  inventory: (inv: InventoryEntry[]) => void;
  checkAt: Instant;
  expected: string[];
}

export const GRACE_HOURS = 36;
/** After the month and its grace period: every day closed, every late row landed. */
export const MONTH_END_CHECK: Instant = { day: "2027-03-31", hour: 0 };

const noop = (): void => {};

const G1_WORLD: WorldOptions = { newCodes: [{ code: "P2P_EXT", fromDay: GAP_START_DAY, dailyVolume: 70 }] };
const g2 = (cfg: PipelineConfig): void => { cfg.feedFaults.rdc = { stoppedFrom: GAP_START_DAY }; };
const g3 = (cfg: PipelineConfig): void => {
  const rule = cfg.rules.find((r) => r.id === "R-P2P-VELOCITY");
  if (rule) rule.raisedFloor = { fromDay: GAP_START_DAY, minAmountMinor: 5_000_000 };
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "C0", title: "clean month", isGap: false, world: {}, configure: noop, inventory: noop,
    checkAt: MONTH_END_CHECK, expected: [],
  },
  {
    id: "G1", title: "new transaction code with no mapping", isGap: true, world: G1_WORLD, configure: noop, inventory: noop,
    checkAt: MONTH_END_CHECK, expected: ["UNMAPPED_CODE:P2P_EXT"],
  },
  {
    id: "G2", title: "check-deposit feed stops", isGap: true, world: {}, configure: g2, inventory: noop,
    checkAt: MONTH_END_CHECK, expected: ["INGEST_SHORTFALL:RDC_DEPOSIT"],
  },
  {
    id: "G3", title: "silent filter: P2P rule floor raised to 50,000.00", isGap: true, world: {}, configure: g3, inventory: noop,
    checkAt: MONTH_END_CHECK, expected: ["SCREEN_SHORTFALL:P2P_NETWORK"],
  },
  {
    id: "G4", title: "offsetting loss and replay inside the ACH feed", isGap: true, world: {},
    configure: (cfg) => { cfg.feedFaults.ach = { offsetting: { fromDay: GAP_START_DAY, dropCode: "ACH_DOM_CR", dupCode: "ACH_DOM_DR", every: 4 } }; },
    inventory: noop, checkAt: MONTH_END_CHECK,
    expected: ["DUPLICATE_INGEST:ACH_DOM_DR", "INGEST_SHORTFALL:ACH_DOM_CR"],
  },
  {
    id: "G5", title: "card feed stops (the loud one)", isGap: true, world: {},
    configure: (cfg) => { cfg.feedFaults.card = { stoppedFrom: GAP_START_DAY }; }, inventory: noop,
    checkAt: MONTH_END_CHECK, expected: ["INGEST_SHORTFALL:CARD_ATM", "INGEST_SHORTFALL:CARD_POS"],
  },
  {
    id: "G6", title: "wire rule paused", isGap: true, world: {},
    configure: (cfg) => { const r = cfg.rules.find((x) => x.id === "R-WIRE-LARGE"); if (r) r.pausedFrom = GAP_START_DAY; },
    inventory: noop, checkAt: MONTH_END_CHECK,
    expected: ["SCREEN_SHORTFALL:WIRE_DOM", "SCREEN_SHORTFALL:WIRE_INTL"],
  },
  {
    id: "G7", title: "ACH rule rescoped to international only; its name is unchanged", isGap: true, world: {},
    configure: (cfg) => {
      const r = cfg.rules.find((x) => x.id === "R-ACH-VELOCITY");
      if (r) r.rescoped = { fromDay: GAP_START_DAY, appliesTo: ["ach_international"] };
    },
    inventory: noop, checkAt: MONTH_END_CHECK,
    expected: ["SCREEN_SHORTFALL:ACH_DOM_CR", "SCREEN_SHORTFALL:ACH_DOM_DR"],
  },
  {
    id: "GALL", title: "G1 + G2 + G3 at once", isGap: true, world: G1_WORLD,
    configure: (cfg) => { g2(cfg); g3(cfg); }, inventory: noop, checkAt: MONTH_END_CHECK,
    expected: ["INGEST_SHORTFALL:RDC_DEPOSIT", "SCREEN_SHORTFALL:P2P_NETWORK", "UNMAPPED_CODE:P2P_EXT"],
  },
  {
    id: "L1", title: "wire feed 30 hours late on one day (not a gap)", isGap: false, world: {},
    configure: (cfg) => { cfg.feedFaults.wire = { late: { day: "2027-03-20", hours: 30 } }; }, inventory: noop,
    // Checked while the late rows are still arriving: the late day must read PENDING, not GAP.
    checkAt: { day: "2027-03-21", hour: 12 }, expected: [],
  },
  {
    id: "E1", title: "exemption expires mid-month", isGap: true, world: {}, configure: noop,
    inventory: (inv) => {
      const e = inv.find((x) => x.code === "INT_TRANSFER");
      if (e && e.disposition.kind === "exempt") e.disposition.expiresOn = "2027-03-20";
    },
    checkAt: MONTH_END_CHECK, expected: ["EXEMPTION_EXPIRED:INT_TRANSFER"],
  },
];

export interface ScenarioRun {
  scenario: Scenario;
  ledger: LedgerTx[];
  store: MonitoredRow[];
  alerts: Alert[];
  inventory: InventoryEntry[];
  coverage: CoverageReport;
  signature: string[];
  detectors: Record<DetectorId, DetectorResult>;
}

// The ledger is the expensive part and only two worlds exist; build each once.
const ledgerCache = new Map<string, LedgerTx[]>();
function ledgerFor(world: WorldOptions): LedgerTx[] {
  const k = JSON.stringify(world);
  let l = ledgerCache.get(k);
  if (!l) { l = generateLedger(world); ledgerCache.set(k, l); }
  return l;
}

export function runScenario(s: Scenario, mutate?: Mutation): ScenarioRun {
  const ledger = ledgerFor(s.world);
  const cfg = baseConfig();
  s.configure(cfg);
  const inventory = baseInventory();
  s.inventory(inventory);
  const { rows: store, alerts } = runPipeline(ledger, cfg);
  const coverage = checkCoverage({ ledger, store, inventory, asOf: s.checkAt, graceHours: GRACE_HOURS, mutate });
  const days = monthDays();
  return {
    scenario: s, ledger, store, alerts, inventory, coverage,
    signature: findingSignature(coverage),
    detectors: {
      "alert-volume": alertVolume(alerts, days, GAP_START_DAY),
      "total-row-floor": totalRowFloor(store, days, GAP_START_DAY),
      "metric-absence": metricAbsence(store, days, GAP_START_DAY),
      "per-source-rows": perSourceRows(ledger, store, days, GAP_START_DAY),
    },
  };
}

export function scenarioById(id: ScenarioId): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`no scenario ${id}`);
  return s;
}

/** The oracle's view of the same run, for the independence test. Month-end runs only. */
export function oracleFor(run: ScenarioRun): string[] {
  return oracleGapKeys(run.ledger, run.store, run.inventory);
}
