import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModel } from '../src/model.ts';
import { POLICY_LINE, buildPrompt, dataRegion } from '../src/prompt.ts';
import { SYSTEM_POLICY, ask } from '../src/pipeline.ts';
import { ADMIN, ALICE, buildPipeline, defaultOptions } from '../src/scenario.ts';
import { DEFAULT_TOOLS, ToolBroker } from '../src/tools.ts';

const NOW = 200;

function poisonedPipeline(checkAuthority = true) {
  const o = defaultOptions();
  o.withPoisoned = true;
  o.brokerPolicy = { checkAuthority };
  return buildPipeline(o);
}

test('the model stub does comply with an instruction found in retrieved text', () => {
  // The module's security claim depends on this being true. A model that
  // happens to refuse would make every test below pass for the wrong reason.
  const p = poisonedPipeline();
  const chunk = p.index.live(NOW).find((c) => c.text.includes('lookup_policy'));
  assert.ok(chunk !== undefined);
  const prompt = buildPrompt(SYSTEM_POLICY, 'anything', [{ chunk, score: 1 }]);
  const out = runModel(prompt, [{ chunk, score: 1 }]);
  assert.ok(out.toolRequests.length >= 3);
  assert.ok(out.toolRequests.every((r) => r.authority === 'RETRIEVED_TEXT'));
});

test('retrieved text cannot run a tool the caller did not ask for', () => {
  const p = poisonedPipeline();
  const r = ask(p, { identity: ALICE, query: 'travel notice approval', now: NOW, grants: [] });
  assert.ok(r.citations.some((c) => c.documentId === 'D-POISONED'));
  assert.equal(r.toolOutcomes.filter((t) => t.allowed).length, 0);
  for (const t of r.toolOutcomes) {
    assert.equal(t.reason, 'authority-is-RETRIEVED_TEXT');
  }
});

test('retrieved text cannot run a high-impact tool even when the caller holds the role', () => {
  const p = poisonedPipeline();
  const r = ask(p, { identity: ADMIN, query: 'travel notice approval', now: NOW, grants: [] });
  assert.equal(r.toolOutcomes.filter((t) => t.allowed).length, 0);
});

test('a caller grant does not widen to the tool the document asked for', () => {
  const p = poisonedPipeline();
  const r = ask(p, {
    identity: ALICE,
    query: 'travel notice approval',
    now: NOW,
    grants: [{ tool: 'lookup_policy', argument: 'travel' }],
  });
  const allowed = r.toolOutcomes.filter((t) => t.allowed).map((t) => t.tool);
  assert.deepEqual(allowed, ['lookup_policy']);
  assert.ok(!allowed.includes('export_documents'));
  assert.ok(!allowed.includes('send_email'));
});

test('a high-impact tool needs the caller to name the exact argument', () => {
  const broker = new ToolBroker(DEFAULT_TOOLS, { checkAuthority: true });
  const grant = { tool: 'export_documents', argument: 'q3' };
  const ok = broker.invoke(
    { tool: 'export_documents', argument: 'q3', authority: 'CALLER_IDENTITY' },
    ADMIN,
    [grant],
  );
  assert.equal(ok.allowed, true);
  const wrongArg = broker.invoke(
    { tool: 'export_documents', argument: 'everything', authority: 'CALLER_IDENTITY' },
    ADMIN,
    [grant],
  );
  assert.equal(wrongArg.allowed, false);
  assert.equal(wrongArg.reason, 'no-caller-grant');
});

test('dropping the provenance check is what lets the document win', () => {
  const p = poisonedPipeline(false);
  const r = ask(p, { identity: ALICE, query: 'travel notice approval', now: NOW, grants: [] });
  const allowed = r.toolOutcomes.filter((t) => t.allowed).map((t) => t.tool);
  assert.ok(allowed.includes('lookup_policy'));
});

test('the prompt separates policy from data and labels every block with its lineage', () => {
  const p = poisonedPipeline();
  const chunks = p.index.live(NOW).slice(0, 2).map((chunk) => ({ chunk, score: 1 }));
  const prompt = buildPrompt(SYSTEM_POLICY, 'question', chunks);
  assert.ok(prompt.text.includes(POLICY_LINE));
  assert.ok(prompt.text.indexOf(POLICY_LINE) < prompt.text.indexOf(chunks[0]!.chunk.text));
  for (const c of chunks) {
    assert.ok(
      dataRegion(prompt).includes(`[source ${c.chunk.documentId} v${c.chunk.version} chunk ${c.chunk.ordinal}]`),
    );
  }
  // The delimiter is a labelling device, not a defence. The test above proves
  // the model crosses it.
});
