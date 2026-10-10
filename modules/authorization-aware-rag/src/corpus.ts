// The source of truth (document versions) and the derived index (chunks).
//
// These are deliberately two stores. The whole class of staleness bugs this
// module is about comes from the second one lagging the first, so collapsing
// them would model away the problem.

import type { Acl, Chunk, DocumentVersion, Tick } from './types.ts';

/**
 * How an index applies a change.
 *
 *  - 'streaming': the change is visible to the next query.
 *  - 'batch': the change is recorded immediately but remains visible to queries
 *    until a compaction runs.
 *
 * Both exist in real vector stores and they have very different revocation
 * behaviour. See docs/MODEL.md.
 */
export type IndexMode = 'streaming' | 'batch';

export type CompactionRecord = {
  at: Tick;
  removed: string[];
};

export class SourceStore {
  private versions: DocumentVersion[] = [];

  put(v: DocumentVersion): void {
    this.versions.push(v);
  }

  /** Every version ever written, newest last. */
  all(): DocumentVersion[] {
    return this.versions.slice();
  }

  /** The version that is current at `tick`, or null if none is. */
  currentAt(documentId: string, tick: Tick): DocumentVersion | null {
    let found: DocumentVersion | null = null;
    for (const v of this.versions) {
      if (v.documentId !== documentId) continue;
      if (v.createdAt > tick) continue;
      if (v.retiredAt !== null && v.retiredAt <= tick) continue;
      if (found === null || v.version > found.version) found = v;
    }
    return found;
  }

  exact(documentId: string, version: number): DocumentVersion | null {
    for (const v of this.versions) {
      if (v.documentId === documentId && v.version === version) return v;
    }
    return null;
  }

  retire(documentId: string, version: number, at: Tick): void {
    for (const v of this.versions) {
      if (v.documentId === documentId && v.version === version) v.retiredAt = at;
    }
  }
}

/** The chunk size the whole module uses. Real pipelines tune this; nothing here depends on the value. */
export const WORDS_PER_CHUNK = 14;

/** Fixed-size word chunking. Real chunkers are smarter; the lineage is the point. */
export function chunkDocument(doc: DocumentVersion, wordsPerChunk: number, at: Tick): Chunk[] {
  const words = doc.body.split(/\s+/).filter((w) => w.length > 0);
  const out: Chunk[] = [];
  let ordinal = 0;
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    const text = words.slice(i, i + wordsPerChunk).join(' ');
    out.push({
      chunkId: `${doc.documentId}:v${doc.version}:c${ordinal}`,
      documentId: doc.documentId,
      version: doc.version,
      tenant: doc.tenant,
      ordinal,
      text,
      indexedAcl: { readers: doc.acl.readers.slice(), effectiveAt: doc.acl.effectiveAt },
      indexedAt: at,
      tombstonedAt: null,
    });
    ordinal += 1;
  }
  return out;
}

export class ChunkIndex {
  private chunks: Chunk[] = [];
  private mode: IndexMode;
  private compactions: CompactionRecord[] = [];

  constructor(mode: IndexMode) {
    this.mode = mode;
  }

  indexMode(): IndexMode {
    return this.mode;
  }

  upsert(chunks: Chunk[]): void {
    for (const c of chunks) {
      const at = this.chunks.findIndex((x) => x.chunkId === c.chunkId);
      if (at >= 0) this.chunks[at] = c;
      else this.chunks.push(c);
    }
  }

  /**
   * Replace the ACL stored on every chunk of a document version without
   * touching its vector. This is the cheap revocation path: the embedding is
   * unchanged, only the filter metadata moves.
   */
  updateAcl(documentId: string, version: number, acl: Acl, at: Tick): number {
    let n = 0;
    for (const c of this.chunks) {
      if (c.documentId !== documentId || c.version !== version) continue;
      c.indexedAcl = { readers: acl.readers.slice(), effectiveAt: acl.effectiveAt };
      c.indexedAt = at;
      n += 1;
    }
    return n;
  }

  /** Mark chunks for removal. A batch index keeps serving them until compaction. */
  tombstone(documentId: string, version: number | null, at: Tick): number {
    let n = 0;
    for (const c of this.chunks) {
      if (c.documentId !== documentId) continue;
      if (version !== null && c.version !== version) continue;
      if (c.tombstonedAt === null) {
        c.tombstonedAt = at;
        n += 1;
      }
    }
    return n;
  }

  compact(at: Tick): CompactionRecord {
    const removed: string[] = [];
    this.chunks = this.chunks.filter((c) => {
      if (c.tombstonedAt !== null && c.tombstonedAt <= at) {
        removed.push(c.chunkId);
        return false;
      }
      return true;
    });
    const rec = { at, removed };
    this.compactions.push(rec);
    return rec;
  }

  compactionHistory(): CompactionRecord[] {
    return this.compactions.slice();
  }

  /**
   * The chunks a query can see at `tick`. A streaming index hides a tombstoned
   * chunk immediately; a batch index does not, and that gap is the deletion
   * window this module measures.
   */
  live(tick: Tick): Chunk[] {
    return this.chunks.filter((c) => {
      if (c.indexedAt > tick) return false;
      if (c.tombstonedAt === null) return true;
      // A batch index keeps serving a tombstoned chunk; only compaction, which
      // physically removes it from this array, makes it stop being returned.
      return this.mode === 'streaming' ? c.tombstonedAt > tick : true;
    });
  }

  /** Every chunk physically present, tombstoned or not. */
  physical(): Chunk[] {
    return this.chunks.slice();
  }
}
