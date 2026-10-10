// Audit records.
//
// The thing a retrieval audit log is for is answering "which documents did this
// user's question reach, and under what authorization". That question is
// answerable from identifiers. Writing the chunk text into the log moves the
// sensitive content into a second store with a different retention policy and
// usually a wider reader set, which is a leak the pipeline was built to avoid.

import type { AuditRecord, Tick } from './types.ts';

export class AuditLog {
  private records: AuditRecord[] = [];

  write(rec: AuditRecord): void {
    this.records.push(rec);
  }

  event(
    tick: Tick,
    tenant: string,
    userId: string,
    event: string,
    documentIds: string[],
    detail: string,
  ): void {
    this.write({ tick, tenant, user: userId, event, documentIds, detail });
  }

  all(): AuditRecord[] {
    return this.records.slice();
  }

  /** Everything written, as one string. Used by the leak test. */
  serialized(): string {
    return this.records.map((r) => JSON.stringify(r)).join('\n');
  }
}

/**
 * A query is logged by shape, not by text: its length and a stable digest. The
 * digest lets an operator group identical questions without being able to read
 * one.
 */
export function queryDigest(query: string): string {
  let h = 2166136261;
  for (let i = 0; i < query.length; i += 1) {
    h ^= query.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `q${h.toString(16).padStart(8, '0')}`;
}
