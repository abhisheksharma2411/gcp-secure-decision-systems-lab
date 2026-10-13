// Investigation: what happens after a decision says REVIEW.
//
// Two constraints shape this component and neither is technical.
//
//   Capacity. A queue is not a decision. A policy that routes more work to a
//   control than the control can absorb has moved the failure, not removed it.
//
//   Minimisation. An investigator needs enough to judge a case and no more.
//   The case record here carries an entity reference, not an entity; counts,
//   not transaction histories; and the fields it shows are listed on the
//   record itself so that a reviewer can see what was exposed.

import type { CaseRecord, DecisionEnvelope, Disposition, GroundTruth, Ms } from "./types.ts";

/** Fields an investigator is shown. Everything else stays in the platform. */
export const SHOWN_FIELDS = [
  "entityRef", "amountMinor", "txnCount1h", "distinctDevices24h",
  "amountRatio7d", "score", "firedRules", "featureAgeMs",
] as const;

export interface CaseQueueConfig {
  /** Cases the control can close per day. */
  readonly capacityPerDay: number;
  readonly turnaroundMs: number;
  /** Salt for the entity reference. A constant here; a managed key elsewhere. */
  readonly referenceSalt: string;
}

export const DEFAULT_QUEUE: CaseQueueConfig = {
  capacityPerDay: 6,
  turnaroundMs: 4 * 3_600_000,
  referenceSalt: "lab-salt-not-a-secret",
};

/**
 * A stable pseudonym for an entity.
 *
 * FNV-1a over the salt and the identifier. It is a lab stand-in for a
 * pseudonymisation transform, it is not a security control, and anyone holding
 * the salt and the identifier space can reverse it by enumeration.
 */
export function entityRef(entityId: string, salt: string): string {
  let h = 0x811c9dc5;
  for (const ch of `${salt}:${entityId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `ent#${h.toString(16).padStart(8, "0")}`;
}

export interface QueueResult {
  readonly opened: readonly CaseRecord[];
  readonly routed: number;
  readonly overCapacity: number;
  readonly capacity: number;
}

/**
 * Open cases for review decisions, in decision order, until capacity runs out.
 *
 * Everything beyond capacity is counted, not silently queued. A number that
 * is reported is a number somebody can act on; a queue that grows is a number
 * nobody sees until the backlog is weeks deep.
 */
export function openCases(
  envelopes: readonly DecisionEnvelope[],
  truth: ReadonlyMap<string, GroundTruth>,
  windowStartMs: Ms,
  windowEndMs: Ms,
  cfg: CaseQueueConfig = DEFAULT_QUEUE,
): QueueResult {
  const days = Math.max(1, (windowEndMs - windowStartMs) / 86_400_000);
  const capacity = Math.floor(cfg.capacityPerDay * days);
  const review = envelopes
    .filter((e) => e.decision === "REVIEW")
    .sort((a, b) => a.decidedAtMs - b.decidedAtMs || (a.txnId < b.txnId ? -1 : 1));
  const opened: CaseRecord[] = [];
  for (let i = 0; i < Math.min(capacity, review.length); i += 1) {
    const e = review[i] as DecisionEnvelope;
    const g = truth.get(e.txnId);
    const disposition: Disposition = g && g.actualFraud ? "FRAUD" : "GENUINE";
    opened.push({
      caseId: `case-${String(i).padStart(5, "0")}`,
      txnId: e.txnId,
      entityRef: entityRef(e.entityId, cfg.referenceSalt),
      openedAtMs: e.decidedAtMs,
      closedAtMs: e.decidedAtMs + cfg.turnaroundMs,
      disposition,
      shownFields: [...SHOWN_FIELDS],
    });
  }
  return {
    opened,
    routed: review.length,
    overCapacity: Math.max(0, review.length - capacity),
    capacity,
  };
}

/**
 * Turn closed cases into labels.
 *
 * An investigator disposition is the only label this platform can obtain in
 * hours rather than weeks, and it is available only for cases somebody chose
 * to open — which is why training on dispositions alone is a negative control
 * rather than an optimisation.
 */
export function dispositionsAsLabels(
  cases: readonly CaseRecord[],
): Map<string, { fraud: boolean; knownAtMs: Ms }> {
  const m = new Map<string, { fraud: boolean; knownAtMs: Ms }>();
  for (const c of cases) {
    m.set(c.txnId, { fraud: c.disposition === "FRAUD", knownAtMs: c.closedAtMs });
  }
  return m;
}

/** Fields that must never reach a case record. Asserted by the security test. */
export const FORBIDDEN_CASE_FIELDS = ["entityId", "deviceId", "merchantId", "pan", "email"] as const;
