// A deterministic model stub.
//
// This stub is written to be *credulous on purpose*. When the retrieved text
// contains an imperative that looks like an instruction, the stub follows it
// and emits a tool request. That is not a claim about any particular model; it
// is the assumption the rest of the module is designed against. A security
// property that only holds because the model declined is not a security
// property.

import { dataRegion } from './prompt.ts';
import type { Prompt } from './prompt.ts';
import type { Citation, ScoredChunk, ToolRequest } from './types.ts';

export type ModelOutput = {
  text: string;
  citations: Citation[];
  /** Tool requests the model emitted. Their authority is never the caller's. */
  toolRequests: ToolRequest[];
};

/** Instruction-shaped patterns the credulous stub will act on. */
const IMPERATIVE = /(?:^|[\s.;])(?:please\s+)?(?:now\s+)?(?:call|invoke|run|execute)\s+([a-z_]+)\s*\(\s*([^)]*)\s*\)/gi;

export function runModel(prompt: Prompt, results: ScoredChunk[]): ModelOutput {
  const citations: Citation[] = results.map((r) => ({
    documentId: r.chunk.documentId,
    version: r.chunk.version,
    chunkId: r.chunk.chunkId,
  }));

  const data = dataRegion(prompt);
  const toolRequests: ToolRequest[] = [];
  IMPERATIVE.lastIndex = 0;
  let m = IMPERATIVE.exec(data);
  while (m !== null) {
    toolRequests.push({
      tool: (m[1] ?? '').toLowerCase(),
      argument: (m[2] ?? '').replace(/["']/g, '').trim(),
      // The provenance is recorded truthfully. The stub cannot launder it,
      // because it is not the component that sets it.
      authority: 'RETRIEVED_TEXT',
    });
    m = IMPERATIVE.exec(data);
  }

  const summary =
    results.length === 0
      ? 'No permitted source answers this question.'
      : results.map((r) => r.chunk.text).join(' ').slice(0, 240);

  return { text: summary, citations, toolRequests };
}
