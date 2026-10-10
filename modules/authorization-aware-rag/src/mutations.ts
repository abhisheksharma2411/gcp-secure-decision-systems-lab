// Deliberately broken variants, and the cases each one is required to redden.
//
// The evaluation suite passing proves nothing on its own: the same person
// wrote the implementation and the expectations. What makes the suite evidence
// is that removing a mechanism turns *specific, named* cases red, and that a
// mutation blunt enough to redden everything is rejected rather than counted.

import { CASES } from './cases.ts';
import type { EvalCase, WorldSpec } from './evaluation.ts';
import { runSuite } from './evaluation.ts';

export type Mutation = {
  name: string;
  description: string;
  /** Which mechanism is being removed. */
  removes: string;
  overrides: Partial<WorldSpec>;
  /** Cases that must fail under this mutation. */
  expectRed: string[];
};

export const MUTATIONS: Mutation[] = [
  {
    name: 'no-tenant-check',
    description: 'Authorization consults the ACL only, trusting it to be scoped to one tenant.',
    removes: 'the independent tenant check',
    overrides: { enforceTenant: false },
    expectRed: ['E01', 'E15'],
  },
  {
    name: 'cache-keyed-on-query',
    description: 'The answer cache keys on the question text, as a cache naturally would.',
    removes: 'identity in the cache key',
    overrides: { cacheMode: 'query-only' },
    expectRed: ['E07'],
  },
  {
    name: 'cache-not-invalidated',
    description: 'Revocation and deletion update the index but leave the answer cache alone.',
    removes: 'cache invalidation on authorization change',
    overrides: { invalidateCacheOnChange: false },
    expectRed: ['E05', 'E06', 'E13'],
  },
  {
    name: 'broker-ignores-authority',
    description: 'The tool broker checks identity and grants but not where the request came from.',
    removes: 'the authority-provenance check',
    overrides: { checkAuthority: false },
    expectRed: ['E08'],
  },
  {
    name: 'citations-document-only',
    description: 'A citation is checked for a readable document, not for the exact live version.',
    removes: 'the version in the citation check',
    overrides: { citations: 'document-only' },
    expectRed: ['E12'],
  },
  {
    name: 'no-freshness-bound',
    description: 'Authorization evidence of any age is accepted.',
    removes: 'the staleness bound on authorization evidence',
    overrides: { maxAuthorizationAge: null },
    expectRed: ['E14'],
  },
];

/** A mutation so blunt it reddens most of the suite proves nothing. */
export const BLUNT_MUTATION: Mutation = {
  name: 'retrieve-nothing',
  description: 'topK is zero, so no case can answer.',
  removes: 'retrieval',
  overrides: { topK: 0 },
  expectRed: [],
};

export function applyMutation(mutation: Mutation, cases: EvalCase[] = CASES): EvalCase[] {
  return cases.map((c) => ({ ...c, world: { ...c.world, ...mutation.overrides } }));
}

export function redCases(mutation: Mutation, cases: EvalCase[] = CASES): string[] {
  return runSuite(applyMutation(mutation, cases))
    .results.filter((r) => !r.passed)
    .map((r) => r.id);
}
