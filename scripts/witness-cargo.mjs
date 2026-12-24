// Runs what cargo built in its place (`CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER="node …/scripts/witness-cargo.mjs"`), and keeps
// each of its tests by its name, as `witness.mjs` does for those of Node.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {basename, join} from 'node:path';
import {inside, keep} from './witness.mjs';

const [program, ...args] = process.argv.slice(2), said = [], child = spawn(program, args, {stdio: ['inherit', 'pipe', 'inherit']});
child.stdout.on('data', chunk => { said.push(chunk); process.stdout.write(chunk); });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('close', (code, signal) => {
  const crate = process.env.CARGO_MANIFEST_DIR, name = basename(program).replace(/-[0-9a-f]{16}(\.exe)?$/, ''), file = crate && join(crate, 'tests', name + '.rs');
  // The tests of a file of `tests` have it for a name; those that stand in the sources are told by their module.
  const tests = [...Buffer.concat(said).toString().matchAll(/^test (\S+) \.\.\. (ok|ignored|FAILED)/gm)].map(([, test, result]) => ({name: test.split('::').at(-1), result: {ok: 'held', ignored: 'skipped', FAILED: 'failed'}[result]}));
  if (crate && tests.length) keep({kind: 'crate', file: file && existsSync(file) ? inside(file) : null, crate: inside(crate), tests});
  process.exitCode = signal ? 1 : code;
});
