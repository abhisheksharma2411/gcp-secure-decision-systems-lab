// Who may reverse a token, and for how long.
//
// Article 9 covers Workload Identity Federation and Privileged Access Manager
// as general mechanisms. This module narrows them to one operation: the call
// that turns a token back into an account number.

import type { AuditEntry, Grant, Principal } from "./types.ts";

export const TOKENIZE = "tokenize";
export const DETOKENIZE = "detokenize";
export const READ_TRUNCATED = "readTruncated";

export type Operation = typeof TOKENIZE | typeof DETOKENIZE | typeof READ_TRUNCATED;

export interface WorkloadCredential {
  readonly subject: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly audience: string;
}

export class AccessDenied extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`access denied: ${reason}`);
    this.name = "AccessDenied";
    this.reason = reason;
  }
}

/** Roles that carry each operation. Narrow on purpose. */
const ROLE_OPERATIONS: Readonly<Record<string, readonly Operation[]>> = {
  "roles/lab.tokenizer": [TOKENIZE],
  "roles/lab.detokenizer": [DETOKENIZE, READ_TRUNCATED],
  "roles/lab.truncatedReader": [READ_TRUNCATED],
};

export interface Entitlement {
  readonly id: string;
  readonly requesters: readonly string[];
  readonly roles: readonly string[];
  readonly resource: string;
  readonly maxDurationMs: number;
  readonly justificationRequired: boolean;
  readonly approverRequired: boolean;
}

export class AccessPlane {
  private readonly standing: Grant[];
  private readonly entitlements: Map<string, Entitlement>;
  private readonly temporary: Grant[] = [];
  readonly audit: AuditEntry[] = [];

  constructor(standing: readonly Grant[], entitlements: readonly Entitlement[]) {
    this.standing = [...standing];
    this.entitlements = new Map(entitlements.map((e) => [e.id, e]));
  }

  /**
   * Request a time-bound grant. Modelled on Privileged Access Manager, which
   * revokes the roles at the end of the grant duration without anyone acting.
   */
  requestGrant(
    entitlementId: string,
    principal: Principal,
    durationMs: number,
    nowMs: number,
    justification: string | null,
    approvedBy: string | null,
  ): Grant[] {
    const e = this.entitlements.get(entitlementId);
    if (!e) throw new AccessDenied(`no such entitlement: ${entitlementId}`);
    if (!e.requesters.includes(principal.id)) throw new AccessDenied("principal is not a requester");
    if (e.justificationRequired && !justification) throw new AccessDenied("justification required");
    if (e.approverRequired && !approvedBy) throw new AccessDenied("approval required");
    if (durationMs > e.maxDurationMs) throw new AccessDenied("duration exceeds the entitlement maximum");

    const granted = e.roles.map((role) => ({
      principal: principal.id,
      role,
      resource: e.resource,
      expiresAtMs: nowMs + durationMs,
      justification,
    }));
    this.temporary.push(...granted);
    this.record(
      nowMs,
      principal.id,
      `grant:${entitlementId}`,
      e.resource,
      "ALLOW",
      `time-bound: ${Math.round(durationMs / 60_000)} minutes`,
    );
    return granted;
  }

  effectiveGrants(principalId: string, nowMs: number): Grant[] {
    return [...this.standing, ...this.temporary].filter(
      (g) => g.principal === principalId && (g.expiresAtMs === null || g.expiresAtMs > nowMs),
    );
  }

  /** Human path. Every decision is recorded, allowed or refused. */
  authorizeHuman(principal: Principal, op: Operation, resource: string, nowMs: number): void {
    const grants = this.effectiveGrants(principal.id, nowMs);
    const ok = grants.some(
      (g) => g.resource === resource && (ROLE_OPERATIONS[g.role] ?? []).includes(op),
    );
    this.record(nowMs, principal.id, op, resource, ok ? "ALLOW" : "DENY", ok ? "held role" : "no grant carries this operation");
    if (!ok) throw new AccessDenied(`${principal.id} may not ${op} on ${resource}`);
  }

  /**
   * Workload path. A credential with no expiry is refused outright rather
   * than treated as long-lived: there is no branch that can retire one.
   */
  authorizeWorkload(
    cred: WorkloadCredential,
    op: Operation,
    resource: string,
    nowMs: number,
  ): void {
    const deny = (reason: string): never => {
      this.record(nowMs, cred.subject, op, resource, "DENY", reason);
      throw new AccessDenied(reason);
    };
    if (cred.audience !== resource) deny(`credential audience ${cred.audience} does not match ${resource}`);
    if (!Number.isFinite(cred.expiresAtMs)) deny("credential has no expiry");
    if (cred.expiresAtMs <= nowMs) deny("credential has expired");
    const grants = this.effectiveGrants(cred.subject, nowMs);
    const ok = grants.some(
      (g) => g.resource === resource && (ROLE_OPERATIONS[g.role] ?? []).includes(op),
    );
    if (!ok) deny(`${cred.subject} may not ${op} on ${resource}`);
    this.record(nowMs, cred.subject, op, resource, "ALLOW", "short-lived credential, held role");
  }

  private record(
    atMs: number,
    principal: string,
    action: string,
    resource: string,
    outcome: "ALLOW" | "DENY",
    reason: string,
  ): void {
    this.audit.push({ atMs, principal, action, resource, outcome, reason });
  }

  /** Every attempt against one resource, in order. The evidence sample. */
  auditFor(resource: string): AuditEntry[] {
    return this.audit.filter((a) => a.resource === resource);
  }
}

export function shortLived(subject: string, audience: string, issuedAtMs: number, lifetimeMs: number): WorkloadCredential {
  return { subject, audience, issuedAtMs, expiresAtMs: issuedAtMs + lifetimeMs };
}

/** A stored key has no expiry. Modelled so a test can assert it never ends. */
export function storedKeyCredential(subject: string, audience: string, issuedAtMs: number): WorkloadCredential {
  return { subject, audience, issuedAtMs, expiresAtMs: Number.POSITIVE_INFINITY };
}
