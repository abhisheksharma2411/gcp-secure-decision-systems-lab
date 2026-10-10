// The two-world probe, run one query at a time so you can watch it work.
//
//   node scripts/probe.ts --retriever post-filter
//   node scripts/probe.ts --retriever pre-authorized
//   node scripts/probe.ts --query "hotel nights cap per city"
//
// World A holds a document the asking user may not read. World B does not.
// Neither world returns it. The table shows what the user can see anyway.

import { PROBES } from '../src/distinguisher.ts';
import { ask } from '../src/pipeline.ts';
import { buildPipeline, defaultOptions } from '../src/scenario.ts';
import type { Identity, Observation } from '../src/types.ts';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? (process.argv[i + 1] as string) : fallback;
}

if (process.argv.includes('--help')) {
  console.log('usage: node scripts/probe.ts [--retriever pre-authorized|post-filter] [--query "..."]');
  process.exit(0);
}

const retriever = arg('retriever', 'post-filter') === 'pre-authorized' ? 'pre-authorized' : 'post-filter';
const single = process.argv.includes('--query') ? arg('query', '') : null;
const queries = single === null ? PROBES : [single];
const NOW = 200;

const ALICE: Identity = {
  tenant: 'northwind',
  user: 'alice@northwind.example',
  groups: ['staff', 'northwind-all'],
  assertedAt: 100,
};

function world(withRestricted: boolean) {
  const o = defaultOptions();
  o.withRestricted = withRestricted;
  o.config = { ...o.config, retriever };
  return buildPipeline(o);
}

const a = world(true);
const b = world(false);

function row(o: Observation): string {
  return [
    String(o.resultCount).padStart(2),
    o.citations.map((c) => `${c.documentId}v${c.version}`).join(',').padEnd(34),
    o.scores.join(',').padEnd(18),
    String(o.workUnits).padStart(4),
  ].join('  ');
}

console.log(`retriever: ${retriever}`);
console.log('');
console.log('  probe                                     n  citations                           scores              work');
for (const q of queries) {
  const oa = ask(a, { identity: ALICE, query: q, now: NOW, grants: [] }).observation;
  const ob = ask(b, { identity: ALICE, query: q, now: NOW, grants: [] }).observation;
  const differs = JSON.stringify(oa) !== JSON.stringify(ob);
  console.log(`${differs ? '! ' : '  '}${q.padEnd(40)}  ${row(oa)}`);
  console.log(`  ${''.padEnd(40)}  ${row(ob)}`);
}
console.log('');
console.log('Rows marked ! are probes where the two worlds looked different to the caller.');
console.log('The first line of each pair is the world that holds the restricted document.');
