// What may run inside the boundary, and which secret version it reads.
//
// A build pipeline that can deploy into the cardholder data environment can
// change what runs there, so the boundary model classifies it as
// security-impacting. That makes provenance a boundary control rather than a
// hygiene control.

export interface Attestation {
  readonly authority: string;
  readonly digest: string;
}

export interface BuildArtifact {
  readonly digest: string;
  readonly attestations: readonly Attestation[];
  readonly dependencies: readonly Dependency[];
}

export interface Dependency {
  readonly name: string;
  /** An exact version, or a range. A range is the finding. */
  readonly version: string;
  readonly known: readonly string[];
}

export interface AdmissionPolicy {
  readonly requiredAuthorities: readonly string[];
  readonly requirePinnedDependencies: boolean;
  readonly blockedVersions: readonly string[];
}

export class AdmissionRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`admission refused: ${reason}`);
    this.name = "AdmissionRefused";
    this.reason = reason;
  }
}

const EXACT = /^[0-9]+\.[0-9]+\.[0-9]+$/;

export function floatingDependencies(build: BuildArtifact): string[] {
  return build.dependencies.filter((d) => !EXACT.test(d.version)).map((d) => d.name).sort();
}

export function vulnerableDependencies(build: BuildArtifact, policy: AdmissionPolicy): string[] {
  return build.dependencies
    .filter((d) => policy.blockedVersions.includes(`${d.name}@${d.version}`))
    .map((d) => `${d.name}@${d.version}`)
    .sort();
}

/**
 * Deploy-time check. Modelled on Binary Authorization: images that conform
 * with the policy are allowed to be deployed, and others are not.
 */
export function admit(build: BuildArtifact, policy: AdmissionPolicy): void {
  for (const authority of policy.requiredAuthorities) {
    const ok = build.attestations.some((a) => a.authority === authority && a.digest === build.digest);
    if (!ok) throw new AdmissionRefused(`no attestation from ${authority} for ${build.digest}`);
  }
  if (policy.requirePinnedDependencies) {
    const floating = floatingDependencies(build);
    if (floating.length > 0) throw new AdmissionRefused(`unpinned dependencies: ${floating.join(", ")}`);
  }
  const vulnerable = vulnerableDependencies(build, policy);
  if (vulnerable.length > 0) throw new AdmissionRefused(`blocked versions: ${vulnerable.join(", ")}`);
}

// --- secret versions --------------------------------------------------------

export type SecretVersionState = "ENABLED" | "DISABLED" | "DESTROYED";

export interface SecretVersion {
  readonly version: number;
  readonly payload: string;
  state: SecretVersionState;
}

export class SecretVersionUnavailable extends Error {}

/**
 * A secret whose consumers name a version number. The `latest` alias exists
 * and is deliberately awkward to use: a workload pinned to a version can be
 * rolled back by the same release process that rolled it forward.
 */
export class PinnedSecret {
  readonly name: string;
  readonly versions: SecretVersion[] = [];

  constructor(name: string, initial: string) {
    this.name = name;
    this.versions.push({ version: 1, payload: initial, state: "ENABLED" });
  }

  addVersion(payload: string): number {
    const v = this.versions.length + 1;
    this.versions.push({ version: v, payload, state: "ENABLED" });
    return v;
  }

  latestVersion(): number {
    const enabled = this.versions.filter((v) => v.state === "ENABLED");
    if (enabled.length === 0) throw new SecretVersionUnavailable(`${this.name} has no enabled version`);
    return enabled[enabled.length - 1]!.version;
  }

  access(version: number): string {
    const v = this.versions.find((x) => x.version === version);
    if (!v) throw new SecretVersionUnavailable(`${this.name}/${version} does not exist`);
    if (v.state !== "ENABLED") throw new SecretVersionUnavailable(`${this.name}/${version} is ${v.state.toLowerCase()}`);
    return v.payload;
  }

  /** Disable before destroying, so the step is reversible for as long as policy allows. */
  disable(version: number): void {
    const v = this.versions.find((x) => x.version === version);
    if (!v) throw new SecretVersionUnavailable(`${this.name}/${version} does not exist`);
    if (v.state === "DESTROYED") throw new SecretVersionUnavailable(`${this.name}/${version} is destroyed`);
    v.state = "DISABLED";
  }

  enable(version: number): void {
    const v = this.versions.find((x) => x.version === version);
    if (!v) throw new SecretVersionUnavailable(`${this.name}/${version} does not exist`);
    if (v.state === "DESTROYED") throw new SecretVersionUnavailable(`${this.name}/${version} is destroyed and cannot be restored`);
    v.state = "ENABLED";
  }

  destroy(version: number): void {
    const v = this.versions.find((x) => x.version === version);
    if (!v) throw new SecretVersionUnavailable(`${this.name}/${version} does not exist`);
    v.state = "DESTROYED";
  }
}
