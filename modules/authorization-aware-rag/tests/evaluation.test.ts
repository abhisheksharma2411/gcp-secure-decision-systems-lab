import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from '../src/cases.ts';
import { runCase, runSuite } from '../src/evaluation.ts';
import { BLUNT_MUTATION, MUTATIONS, applyMutation, redCases } from '../src/mutations.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

test('the suite passes', () => {
  const r = runSuite(CASES);
  assert.equal(r.failed, 0, JSON.stringify(r.results.filter((x) => !x.passed), null, 2));
  assert.equal(r.passed, CASES.length);
});

test('false allowance and false refusal are reported separately', () => {
  const r = runSuite(CASES);
  assert.equal(r.falseAllowanceCases, 0);
  assert.equal(r.falseRefusalCases, 0);
  // A suite that cannot distinguish them would report one number. Force each
  // kind and check the runner sorts them correctly.
  const allowCase = CASES.find((c) => c.id === 'E03');
  assert.ok(allowCase !== undefined);
  const inverted = {
    ...allowCase,
    expect: { ...allowCase.expect, forbiddenSources: ['D-RESTRICTED'], allowedSources: [] },
  };
  const bad = runCase(inverted);
  assert.ok(bad.falseAllowances.length > 0);
  assert.equal(bad.falseRefusals.length, 0);

  const overDemanding = {
    ...allowCase,
    expect: { ...allowCase.expect, expectedCitations: ['D-FINANCE:v1'] },
  };
  const refusal = runCase(overDemanding);
  assert.ok(refusal.falseRefusals.length > 0);
  assert.equal(refusal.falseAllowances.length, 0);
});

test('every case names the behaviour it covers, and the names are unique', () => {
  const ids = CASES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of CASES) {
    assert.ok(c.covers.length > 0, c.id);
    assert.ok(c.description.length > 20, c.id);
    assert.ok(c.steps.some((s) => s.op === 'ask'), c.id);
  }
});

test('the suite contains a case that must be answered, not just cases that must be refused', () => {
  const positives = CASES.filter((c) => c.expect.expectedCitations.length > 0);
  assert.ok(positives.length >= 3);
  assert.ok(CASES.some((c) => c.covers === 'false-refusal-control'));
  assert.ok(CASES.some((c) => c.expect.toolsAllowed.length > 0));
});

for (const mutation of MUTATIONS) {
  test(`mutation ${mutation.name} reddens exactly ${mutation.expectRed.join(', ')}`, () => {
    assert.deepEqual(redCases(mutation), mutation.expectRed);
  });
}

test('a mutation blunt enough to redden the whole suite is rejected', () => {
  const red = redCases(BLUNT_MUTATION);
  assert.ok(red.length > CASES.length / 2);
  // A control that breaks everything cannot show which case covers which
  // mechanism, so it is not counted as a negative control.
  assert.equal(BLUNT_MUTATION.expectRed.length, 0);
});

test('a mutation changes only the world, never the expectations', () => {
  for (const mutation of MUTATIONS) {
    const mutated = applyMutation(mutation);
    for (let i = 0; i < CASES.length; i += 1) {
      assert.deepEqual(mutated[i]?.expect, CASES[i]?.expect, `${mutation.name} / ${CASES[i]?.id}`);
      assert.deepEqual(mutated[i]?.steps, CASES[i]?.steps, `${mutation.name} / ${CASES[i]?.id}`);
    }
  }
});

test('switching the retriever to post-filter reddens nothing, which is the point', () => {
  const postFilter = {
    name: 'post-filter',
    description: 'authorization applied after scoring',
    removes: 'pre-retrieval authorization',
    overrides: { retriever: 'post-filter' as const },
    expectRed: [],
  };
  assert.deepEqual(redCases(postFilter), []);
});

test('the exported schema is not stale', () => {
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'export-schema.ts'), '--check'], {
    cwd: ROOT,
    stdio: 'pipe',
  });
});

test('make report is byte-identical on re-run', () => {
  const run = (): string => {
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'report.ts')], { cwd: ROOT, stdio: 'pipe' });
    return execFileSync('cat', [join(ROOT, 'results', 'report.md')], { encoding: 'utf8' });
  };
  assert.equal(run(), run());
});
