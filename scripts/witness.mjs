// What a witness says of itself when it is run, kept in the folder that `WITNESSES` names, for `check-capabilities.mjs --ran` to
// read: a claim is held up by what was run and passed, and not by a name that is written somewhere. Without `WITNESSES` it does nothing.
//
//   NODE_OPTIONS='--import=…/scripts/witness.mjs'          a script says how it ended and what it told; a page, by the script that drove it
//   node --test --test-reporter=…/scripts/witness.mjs …    each test, by its name: held, skipped or failed
//
// Those of a crate are told by `witness-cargo.mjs`, which cargo runs in their place.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isMainThread} from 'node:worker_threads';

const root = fileURLToPath(new URL('../', import.meta.url)), folder = process.env.WITNESSES;
/** Keeps one report, under a name that no other process takes. */
export function keep(report) {
  if (!folder) return;
  mkdirSync(resolve(folder), {recursive: true});
  writeFileSync(join(resolve(folder), `${process.pid}-${process.hrtime.bigint()}.json`), JSON.stringify(report));
}
/** A path of this repository, as its matrix writes it. */
export const inside = path => relative(root, path.startsWith('file:') ? fileURLToPath(path) : resolve(path)).replaceAll('\\', '/');

/** The tests of `node --test`. */
export default async function* (events) {
  const tests = [];
  for await (const {type, data} of events) if ((type === 'test:pass' || type === 'test:fail') && data.file) tests.push({file: inside(data.file), name: data.name, result: type === 'test:fail' ? 'failed' : data.skip !== undefined || data.todo !== undefined ? 'skipped' : 'held'});
  if (tests.length) keep({kind: 'tests', tests});
}

const script = process.argv[1] ? inside(process.argv[1]) : '';
if (folder && isMainThread && !process.env.NODE_TEST_CONTEXT && /^(web\/scripts|crates\/[^/]+\/tests)\/[^/]+\.[cm]?js$/.test(script)) {
  const said = [], write = process.stdout.write;
  process.stdout.write = function (chunk, ...rest) { said.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()); return write.call(this, chunk, ...rest); };
  process.on('exit', code => keep({kind: 'script', file: script, code, said: said.join('').slice(-200_000)}));
}
