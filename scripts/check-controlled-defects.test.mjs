import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {check, failed, validate} from './check-controlled-defects.mjs';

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
