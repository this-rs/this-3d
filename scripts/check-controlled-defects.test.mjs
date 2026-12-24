import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {check, failed, shared, validate} from './check-controlled-defects.mjs';

const manifest = JSON.parse(readFileSync(new URL('controlled-defects.json', import.meta.url), 'utf8'));
const sample = {id: 'sample', issue: 1, why: 'x', file: 'docs/scene-primitives.md', find: 'a', replace: 'b', tests: ['t'], fails: ['n']};

test('the manifest is well formed and every entry names an issue, a reason and a witness', () => {
  a.equal(validate(manifest.defects), manifest.defects);
  a.ok(manifest.defects.length >= 12);
  validate([{...sample, tests: undefined, command: ['node', 'scripts/x.cjs']}]);
  for (const change of [{id: 'Not_An_Id'}, {issue: '168'}, {why: ''}, {replace: sample.find}, {tests: []}, {fails: []}, {note: 'x'},
    {command: ['node', 'x']}, {tests: undefined}])
    a.throws(() => validate([{...sample, ...change}]), TypeError, JSON.stringify(change));
  a.throws(() => validate([sample, sample]), /repeated/);
});

test('what one job leaves out another one runs', () => {
  const ran = ['ci.yml', 'browser-engines.yml'].flatMap(file => [...readFileSync(new URL('../.github/workflows/' + file, import.meta.url), 'utf8').matchAll(/check-controlled-defects\.mjs(?: --(but-)?issue (\d+))?(?: --part \S+ matrix\.part \S+)?$/gm)]);
  const out = ran.filter(([, but]) => but).map(([, , issue]) => issue), own = ran.filter(([, but, issue]) => !but && issue).map(([, , issue]) => issue);
  a.equal(ran.length, out.length + own.length + ran.filter(([, , issue]) => !issue).length);
  a.ok(ran.length > own.length, 'one of them runs all, or all but some');
  a.deepEqual(out.sort(), own.sort());
  for (const issue of own) a.ok(manifest.defects.some(defect => defect.issue === Number(issue)), `there is none of ${issue}`);
});

test('several machines have all of them between them, none twice, and a witness with all of its own', () => {
  for (const many of [1, 4, 6, 9]) {
    const parts = Array.from({length: many}, (_, k) => shared(manifest.defects, k + 1, many)), all = parts.flat();
    a.equal(all.length, manifest.defects.length);
    a.equal(new Set(all).size, all.length);
    const where = new Map();
    for (const [k, part] of parts.entries()) for (const {tests, command} of part) {
      const key = (tests ?? command).join(' ');
      a.equal(where.get(key) ?? k, k, key);
      where.set(key, k);
    }
  }
  for (const [which, many] of [[0, 6], [7, 6], [1.5, 6], [1, 0], [1, NaN]]) a.throws(() => shared(manifest.defects, which, many), TypeError);
});

test('CI runs every part, and no more', () => {
  const [, list] = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').match(/part: \[([\d, ]+)\]/);
  const [, many] = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').match(/--part \$\{\{ matrix\.part \}\}\/(\d+)/);
  a.deepEqual(list.split(',').map(Number), Array.from({length: Number(many)}, (_, k) => k + 1));
});

test('failed test names are read from the TAP output, top level only', () => {
  a.deepEqual(failed('ok 1 - fine\nnot ok 2 - broken thing\n    not ok 1 - nested\nnot ok 3 - other\n'), ['broken thing', 'other']);
});

test('a defect nobody notices is reported as survived, and a stale entry is an error', () => {
  const witness = ['test/scene-primitive-contract.test.mjs'];
  // A change of wording in a comment-like place of the documentation: no test of that file reads it.
  const harmless = {...sample, id: 'harmless', file: 'docs/scene-primitives.md', find: '## Not covered', replace: '## Not covered ', tests: witness, fails: ['anything']};
  const [result] = check([harmless]);
  a.equal(result.detected, false);
  a.deepEqual(result.missing, ['anything']);
  a.equal(readFileSync(new URL('../docs/scene-primitives.md', import.meta.url), 'utf8').includes('## Not covered \n'), false, 'the file is restored');
  a.throws(() => check([{...harmless, find: 'text that is not in the file'}]), /occurs 0 times/);
});

test('with a defect in place, only the tests that are to fail are run, whatever signs their names are made of', () => {
  const folder = mkdtempSync(join(tmpdir(), 'defects-')), witness = join(folder, 'both.test.mjs'), seen = join(folder, 'seen');
  try {
    // Two tests notice the same defect. One is named by the entry.
    writeFileSync(witness, `import test from 'node:test';
import {ok} from 'node:assert';
import {appendFileSync, readFileSync} from 'node:fs';
const told = () => ok(readFileSync(${JSON.stringify(fileURLToPath(new URL('../docs/scene-primitives.md', import.meta.url)))}, 'utf8').includes('## Not covered\\n'));
test('what is not covered (a list, 1/2) is told: + [all] of it?', told);
test('another sees it too', () => { appendFileSync(${JSON.stringify(seen)}, 'x'); told(); });
`);
    const defect = {...sample, file: 'docs/scene-primitives.md', find: '## Not covered', replace: '## Nothing said', tests: [witness], fails: ['what is not covered (a list, 1/2) is told: + [all]']};
    const [result] = check([defect]);
    a.deepEqual([result.detected, result.failures], [true, ['what is not covered (a list, 1/2) is told: + [all] of it?']]);
    a.equal(readFileSync(seen, 'utf8'), 'x', 'run once, before the defect was there');
    // A name that no test has is told as missing: nothing passes for want of a test.
    const [stale] = check([{...defect, fails: ['a test of old']}]);
    a.deepEqual([stale.detected, stale.missing], [false, ['a test of old']]);
  } finally { rmSync(folder, {recursive: true, force: true}); }
});
