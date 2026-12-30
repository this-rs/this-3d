// What only a browser or a named machine runs is read here, so that a slip of the pen does not wait for it.
import {equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Each module is compiled and none is run, in a process that is allowed to. */
const READER = `
import {Script, SourceTextModule} from 'node:vm';
import {readFileSync} from 'node:fs';
const names = JSON.parse(readFileSync(0, 'utf8')), wrong = [];
for (const name of names) try { const text = readFileSync(name, 'utf8'); name.endsWith('.jsbody') ? new Function(text) : name.endsWith('.cjs') ? new Script('(function (exports, require, module) {' + text + '\\n})', {filename: name}) : new SourceTextModule(text, {identifier: name}); } catch (error) { wrong.push(name + ': ' + error.message); }
console.log(JSON.stringify({read: names.length, wrong}));`;

test('every module of the package, of its examples and of its scripts reads as one, whoever runs it', t => {
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.mjs', '*.cjs', '*.jsbody', 'web/src/*.js', 'web/authoring/*.js', 'web/presentation/*.js', 'web/support/*.js'], {cwd: root, encoding: 'utf8'});
  if (listed.status !== 0) return t.skip('no working copy');
  const done = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', READER], {cwd: root, encoding: 'utf8', input: JSON.stringify(listed.stdout.split('\n').filter(Boolean))});
  equal(done.status, 0, done.stderr);
  const {read, wrong} = JSON.parse(done.stdout);
  equal(wrong.length, 0, wrong.join('\n')); ok(read > 400, String(read));
  t.diagnostic(`${read} modules`);
});
