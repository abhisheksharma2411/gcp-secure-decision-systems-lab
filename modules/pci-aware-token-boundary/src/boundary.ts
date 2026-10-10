// Scope is derived from the connection graph, never declared.
//
// A component cannot carry a field saying it is out of scope. The only way to
// move it out is to remove what put it in: the data it holds, the connections
// it can open, the security service it provides, or its authority over what
// runs in the cardholder data environment. See docs/adr/ADR-002.

import type { Boundary, Component, Connection, ScopeClass } from "./types.ts";

export interface Classified {
  readonly component: string;
  readonly scope: ScopeClass;
  /** The specific fact that put it there. Ordered, first match wins. */
  readonly because: string;
}

function holdsAccountData(c: Component): boolean {
  return c.holds === "ACCOUNT_NUMBER";
}

function edgesFrom(b: Boundary, id: string): Connection[] {
  return b.connections.filter((e) => e.from === id);
}

function edgesTo(b: Boundary, id: string): Connection[] {
  return b.connections.filter((e) => e.to === id);
}

/** Every component that holds account data, by definition. */
export function cdeMembers(b: Boundary): Set<string> {
  return new Set(b.components.filter(holdsAccountData).map((c) => c.id));
}

/**
 * Classify one component. The order of the checks is the contract: a
 * component that both holds account data and can deploy to the CDE is
 * reported as CDE, because that is the stronger statement.
 */
export function classifyComponent(b: Boundary, c: Component): Classified {
  const cde = cdeMembers(b);

  if (holdsAccountData(c)) {
    return { component: c.id, scope: "CDE", because: "stores, processes or transmits account data" };
  }
  if (c.canDeployToCde) {
    return {
      component: c.id,
      scope: "SECURITY_IMPACTING",
      because: "can change what runs inside the cardholder data environment",
    };
  }
  if (c.providesSecurityServices) {
    return {
      component: c.id,
      scope: "SECURITY_IMPACTING",
      because: "provides a security service to the cardholder data environment",
    };
  }
  // A component that can open a connection into the CDE is connected-to. A
  // component the CDE writes to is connected-to only if the write can carry
  // account data or the component can call back.
  for (const e of edgesFrom(b, c.id)) {
    if (cde.has(e.to)) {
      return { component: c.id, scope: "CONNECTED_TO", because: `opens a connection to ${e.to}` };
    }
  }
  for (const e of edgesTo(b, c.id)) {
    if (!cde.has(e.from)) continue;
    if (e.carries === "ACCOUNT_NUMBER") {
      return { component: c.id, scope: "CDE", because: `receives account data from ${e.from}` };
    }
    if (e.direction === "READ_WRITE" || e.direction === "READ") {
      // The CDE reads from it, so it can influence what the CDE does.
      return { component: c.id, scope: "CONNECTED_TO", because: `${e.from} reads from it` };
    }
  }
  return { component: c.id, scope: "OUT_OF_SCOPE", because: "no account data, no path into the boundary" };
}

export function classifyAll(b: Boundary): Classified[] {
  return b.components.map((c) => classifyComponent(b, c)).sort((x, y) => x.component.localeCompare(y.component));
}

export function inScope(b: Boundary): Classified[] {
  return classifyAll(b).filter((c) => c.scope !== "OUT_OF_SCOPE");
}

export interface ScopeReport {
  readonly total: number;
  readonly cde: number;
  readonly connectedTo: number;
  readonly securityImpacting: number;
  readonly outOfScope: number;
  readonly projectsInScope: string[];
}

export function scopeReport(b: Boundary): ScopeReport {
  const classified = classifyAll(b);
  const byId = new Map(b.components.map((c) => [c.id, c]));
  const projects = new Set<string>();
  for (const c of classified) {
    if (c.scope !== "OUT_OF_SCOPE") projects.add(byId.get(c.component)!.project);
  }
  return {
    total: classified.length,
    cde: classified.filter((c) => c.scope === "CDE").length,
    connectedTo: classified.filter((c) => c.scope === "CONNECTED_TO").length,
    securityImpacting: classified.filter((c) => c.scope === "SECURITY_IMPACTING").length,
    outOfScope: classified.filter((c) => c.scope === "OUT_OF_SCOPE").length,
    projectsInScope: [...projects].sort(),
  };
}

// --- egress -----------------------------------------------------------------

export interface EgressRule {
  readonly fromComponent: string;
  readonly toDestination: string;
}

export class EgressDenied extends Error {
  readonly from: string;
  readonly to: string;
  constructor(from: string, to: string) {
    super(`egress denied: ${from} -> ${to}`);
    this.name = "EgressDenied";
    this.from = from;
    this.to = to;
  }
}

/**
 * Default deny. A component inside the perimeter reaches only destinations an
 * explicit rule names. The perimeter is a second answer to a question IAM has
 * already answered once, which is the point of having it.
 */
export function egressAllowed(rules: readonly EgressRule[], from: string, to: string): boolean {
  return rules.some((r) => r.fromComponent === from && r.toDestination === to);
}

export function assertEgress(rules: readonly EgressRule[], from: string, to: string): void {
  if (!egressAllowed(rules, from, to)) throw new EgressDenied(from, to);
}

/** A perimeter left in dry-run mode reports what it would have stopped and stops nothing. */
export function egressWouldDeny(
  rules: readonly EgressRule[],
  from: string,
  to: string,
  enforced: boolean,
): { allowed: boolean; wouldDeny: boolean } {
  const permitted = egressAllowed(rules, from, to);
  return { allowed: enforced ? permitted : true, wouldDeny: !permitted };
}
