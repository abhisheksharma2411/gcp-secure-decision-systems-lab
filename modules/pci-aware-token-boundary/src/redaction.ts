// Redaction happens before the write, not at the sink.
//
// Cloud Logging's exclusion filters are "applied after log entries are
// received by the Logging API". Whatever a filter drops was already sent, was
// already counted, and in the case of an audit log was already routed to the
// _Required sink, which cannot be modified or deleted. A sink filter is a
// retention decision. It is not redaction. See docs/adr/ADR-003.

import type { Artifact, ArtifactKind, Zone } from "./types.ts";
import { classify } from "./synthetic.ts";

export interface RedactionPolicy {
  /** Field names whose value is replaced wholesale. */
  readonly suppressFields: readonly string[];
  /** Replace any account-number-shaped substring found in any value. */
  readonly suppressByShape: boolean;
  /** Field names allowed to carry a truncated form. */
  readonly truncatedFields: readonly string[];
}

export const STRICT: RedactionPolicy = {
  suppressFields: ["pan", "accountNumber", "cardNumber", "cvv", "track2", "requestBody"],
  suppressByShape: true,
  truncatedFields: ["displayAccount"],
};

export const REDACTED = "[redacted]";

export interface RedactionResult {
  readonly fields: Record<string, string>;
  readonly suppressed: string[];
}

/** Anything that looks like a 12-to-19 digit account number, separators and all. */
const SHAPE = /(?<![0-9])(?:[0-9][ -]?){11,18}[0-9](?![0-9])/g;

export function redact(
  fields: Readonly<Record<string, string>>,
  policy: RedactionPolicy,
): RedactionResult {
  const out: Record<string, string> = {};
  const suppressed: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (policy.suppressFields.includes(key)) {
      out[key] = REDACTED;
      suppressed.push(key);
      continue;
    }
    if (!policy.suppressByShape) {
      out[key] = value;
      continue;
    }
    let touched = false;
    const replaced = value.replace(SHAPE, (match) => {
      const c = classify(match);
      // Replace on shape, not on whether the check digit happens to work: a
      // mistyped account number is still account data.
      if (c.digits.length >= 12 && c.digits.length <= 19) {
        touched = true;
        return REDACTED;
      }
      /* c8 ignore next */
      return match;
    });
    out[key] = replaced;
    if (touched) suppressed.push(key);
  }
  return { fields: out, suppressed: suppressed.sort() };
}

/** Collects everything a run emits, so a scanner can read all of it. */
export class ArtifactSink {
  readonly artifacts: Artifact[] = [];

  emit(kind: ArtifactKind, component: string, zone: Zone, fields: Readonly<Record<string, string>>): Artifact {
    const a: Artifact = { kind, component, zone, fields: { ...fields } };
    this.artifacts.push(a);
    return a;
  }

  byKind(kind: ArtifactKind): Artifact[] {
    return this.artifacts.filter((a) => a.kind === kind);
  }
}

/** Redacts, then writes. The order is the control. */
export class SafeEmitter {
  private readonly sink: ArtifactSink;
  private readonly policy: RedactionPolicy;
  readonly suppressedCount: { value: number } = { value: 0 };

  constructor(sink: ArtifactSink, policy: RedactionPolicy) {
    this.sink = sink;
    this.policy = policy;
  }

  emit(kind: ArtifactKind, component: string, zone: Zone, fields: Readonly<Record<string, string>>): Artifact {
    const r = redact(fields, this.policy);
    this.suppressedCount.value += r.suppressed.length;
    return this.sink.emit(kind, component, zone, r.fields);
  }
}

/**
 * Writes, then drops entries at the sink. Present as a control, not as an
 * option: the dropped entry still reached the API.
 */
export class SinkFilteredEmitter {
  private readonly sink: ArtifactSink;
  private readonly dropFields: readonly string[];
  readonly received: Artifact[] = [];

  constructor(sink: ArtifactSink, dropFields: readonly string[]) {
    this.sink = sink;
    this.dropFields = dropFields;
  }

  emit(kind: ArtifactKind, component: string, zone: Zone, fields: Readonly<Record<string, string>>): Artifact {
    // What the API received, in full.
    this.received.push({ kind, component, zone, fields: { ...fields } });
    const kept: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (!this.dropFields.includes(k)) kept[k] = v;
    }
    return this.sink.emit(kind, component, zone, kept);
  }
}
