// Shared vocabulary for the payment data boundary.
//
// Node's type stripping does not support enums or parameter properties, so
// every union below is a string union and every class declares its fields.

/** Where a component sits relative to the cardholder data environment. */
export type ScopeClass =
  | "CDE" // stores, processes or transmits account data
  | "CONNECTED_TO" // can reach the CDE, or is reachable from it
  | "SECURITY_IMPACTING" // compromise would yield access to the CDE
  | "OUT_OF_SCOPE"; // none of the above

/** The direction a connection may be opened in. */
export type Direction = "READ" | "WRITE" | "READ_WRITE";

/** What a component is allowed to hold. */
export type DataClass =
  | "ACCOUNT_NUMBER" // the sensitive value itself
  | "TOKEN" // a reference to it
  | "TRUNCATED" // first six and last four digits
  | "NONE";

export type Zone = "cde" | "connected" | "untrusted";

export interface Component {
  readonly id: string;
  readonly project: string;
  readonly zone: Zone;
  /** What this component is permitted to hold, by design. */
  readonly holds: DataClass;
  /** True when the component provides a security service to the CDE. */
  readonly providesSecurityServices: boolean;
  /** True when the component can change what runs in, or who may reach, the CDE. */
  readonly canDeployToCde: boolean;
}

export interface Connection {
  readonly from: string;
  readonly to: string;
  readonly direction: Direction;
  /** What travels over this connection. */
  readonly carries: DataClass;
}

export interface Boundary {
  readonly components: readonly Component[];
  readonly connections: readonly Connection[];
}

/** How a token can be turned back into an account number, if at all. */
export type Reversibility =
  | "BY_KEY_HOLDER" // anyone who can call decrypt on the wrapping key
  | "BY_VAULT_CALLER" // only a caller the vault authorizes
  | "NOT_REVERSIBLE"; // no stored mapping exists

export type TokenKind = "CIPHERTEXT" | "VAULT_REFERENCE" | "IRREVERSIBLE_HASH";

export interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly reversibility: Reversibility;
  /** Present only when the kind is CIPHERTEXT: which key version wrapped it. */
  readonly keyVersion: number | null;
}

/** Anything a component emits that outlives the request. */
export type ArtifactKind =
  | "log"
  | "trace"
  | "error_report"
  | "message"
  | "dead_letter"
  | "analytics_export"
  | "backup"
  | "support_view";

export interface Artifact {
  readonly kind: ArtifactKind;
  readonly component: string;
  readonly zone: Zone;
  /** Flat field path to value. Values are strings so a scanner can read them. */
  readonly fields: Readonly<Record<string, string>>;
}

export interface Principal {
  readonly id: string;
  readonly kind: "human" | "workload";
}

export interface Grant {
  readonly principal: string;
  readonly role: string;
  readonly resource: string;
  /** null means the grant never ends. */
  readonly expiresAtMs: number | null;
  readonly justification: string | null;
}

export interface AuditEntry {
  readonly atMs: number;
  readonly principal: string;
  readonly action: string;
  readonly resource: string;
  readonly outcome: "ALLOW" | "DENY";
  readonly reason: string;
}
