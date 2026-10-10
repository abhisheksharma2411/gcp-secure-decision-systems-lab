// Core types for an authorization-aware retrieval pipeline.
//
// Determinism rule for this module: nothing in src/ reads a clock. Every
// function that needs the time takes a `tick` argument. A tick is an abstract
// monotonic unit; the module never claims it is a second.

export type Tick = number;

/** A principal is a user or a group. Groups are not expanded at query time. */
export type PrincipalKind = 'user' | 'group';

export type Principal = {
  kind: PrincipalKind;
  id: string;
};

/**
 * The identity an application asserts on behalf of a caller. `groups` is the
 * group membership resolved by the identity provider at `assertedAt`, not by
 * the retrieval layer. Carrying the resolution time is what makes staleness
 * measurable instead of invisible.
 */
export type Identity = {
  tenant: string;
  user: string;
  groups: string[];
  assertedAt: Tick;
};

/** Who may read a document. Empty readers means nobody but the owner tenant. */
export type Acl = {
  readers: Principal[];
  /** The tick at which this ACL became the current one. */
  effectiveAt: Tick;
};

export type DocumentVersion = {
  documentId: string;
  version: number;
  tenant: string;
  title: string;
  body: string;
  acl: Acl;
  createdAt: Tick;
  /** Set when the version is superseded or the document is deleted. */
  retiredAt: Tick | null;
};

/**
 * A chunk carries its whole lineage. A chunk that cannot name the document
 * version it came from cannot be authorized and cannot be cited.
 */
export type Chunk = {
  chunkId: string;
  documentId: string;
  version: number;
  tenant: string;
  ordinal: number;
  text: string;
  /**
   * The ACL snapshot copied into the index at embedding time. This is the
   * value the index can filter on; it is not necessarily the current ACL.
   */
  indexedAcl: Acl;
  indexedAt: Tick;
  /** Soft-delete marker. A batch index defers the physical removal. */
  tombstonedAt: Tick | null;
};

export type ScoredChunk = {
  chunk: Chunk;
  score: number;
};

/** Where a piece of authority came from. The tool broker trusts exactly one. */
export type AuthoritySource = 'CALLER_IDENTITY' | 'RETRIEVED_TEXT' | 'MODEL_OUTPUT';

export type ToolRequest = {
  tool: string;
  argument: string;
  /** The provenance of the request, set by the component that produced it. */
  authority: AuthoritySource;
};

export type ToolOutcome = {
  tool: string;
  allowed: boolean;
  reason: string;
};

export type Citation = {
  documentId: string;
  version: number;
  chunkId: string;
};

/**
 * Everything an unprivileged caller can observe about one answer. The
 * distinguisher compares two worlds using only these fields, so adding a field
 * here widens the attack surface on purpose.
 */
export type Observation = {
  resultCount: number;
  citations: Citation[];
  /** Scores rounded to 3 decimal places, in rank order. */
  scores: number[];
  /** Deterministic stand-in for latency. See docs/MODEL.md. */
  workUnits: number;
  refused: boolean;
};

export type AnswerResult = {
  text: string;
  citations: Citation[];
  observation: Observation;
  toolOutcomes: ToolOutcome[];
  cacheHit: boolean;
};

export type AuditRecord = {
  tick: Tick;
  tenant: string;
  user: string;
  event: string;
  documentIds: string[];
  detail: string;
};
