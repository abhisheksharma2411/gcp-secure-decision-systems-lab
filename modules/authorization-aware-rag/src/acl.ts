// Authorization decisions. Pure functions, no clock, no store.

import type { Acl, Identity, Principal, Tick } from './types.ts';

export function user(id: string): Principal {
  return { kind: 'user', id };
}

export function group(id: string): Principal {
  return { kind: 'group', id };
}

/** Does this identity match this single principal? */
export function matches(identity: Identity, principal: Principal): boolean {
  if (principal.kind === 'user') return principal.id === identity.user;
  return identity.groups.includes(principal.id);
}

/**
 * Tenant isolation is a separate check from the ACL, deliberately. An ACL that
 * names a principal from another tenant is a mistake somewhere upstream, and a
 * system whose only check is the ACL will honour that mistake.
 */
export function sameTenant(identity: Identity, tenant: string): boolean {
  return identity.tenant === tenant;
}

export function permits(identity: Identity, tenant: string, acl: Acl): boolean {
  if (!sameTenant(identity, tenant)) return false;
  return acl.readers.some((p) => matches(identity, p));
}

/**
 * How stale the authorization evidence is, in ticks. The answer is the age of
 * the *oldest* input: an ACL copied into the index long ago, or a group
 * membership asserted long ago, are both ways to be wrong.
 */
export function authorizationAge(identity: Identity, acl: Acl, now: Tick): Tick {
  return Math.max(now - acl.effectiveAt, now - identity.assertedAt);
}

/**
 * A freshness bound turns staleness from an invisible property into a refusal.
 * `maxAge` of `null` means the caller accepts any age, which is the default
 * every system has until somebody chooses otherwise.
 */
export function withinFreshnessBound(
  identity: Identity,
  acl: Acl,
  now: Tick,
  maxAge: Tick | null,
): boolean {
  if (maxAge === null) return true;
  return authorizationAge(identity, acl, now) <= maxAge;
}
