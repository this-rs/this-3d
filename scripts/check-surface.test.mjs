// The gate of the public surface: it reads declarations as a compiler does, it sees each thing that goes, and it lets nothing go
// that the changelog does not tell.
import test from 'node:test';
import {deepEqual, doesNotThrow, equal, ok, throws} from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {changes, declared, surfaceOf, tree, untold, verifySurface} from './check-surface.mjs';

const files = {
  'a/main.d.ts': `/** export const nobody: 1; */
export type Size = number;
export interface Place { x: number }
export declare function open(size: Size): Place;
export const LIMIT: 4, OTHER: 5;
export {near, Far, type Near as Closer} from './other.js';
export type {Deep} from './deep/one.js';
export * from './all.js';
// export const alsoNobody: 1;
declare const inner: 1;
`,
  'a/other.d.ts': "export function near(): void;\nexport class Far {}\nexport type Near = 1;\n", 'a/deep/one.d.ts': 'export type Deep = 2;\n', 'a/all.d.ts': "export const whole: 1;\nexport type Whole = 1;\nexport * from './main.js';\n",
  'a/code.js': "export const FORMAT = 'this.thing/2', other = 'this-3d.trace/1', none = 'that.thing/1', text = 'this.is a sentence/1';",
};
const read = path => { if (!(path in files)) throw new Error('no ' + path); return files[path]; }, listed = set => [...set].sort();
const here = {exports: {'./b': {types: './a/other.d.ts', import: './a/other.js'}, '.': {types: './a/main.d.ts', import: './a/main.js'}}, version: '1.2.0', read, sources: ['a/code.js']}, now = surfaceOf(here);
const log = (part = '') => `# Changelog\n\n## Unreleased\n${part}\n## 1.2.0\n\n- \`near\` was there.\n`;

test('a declaration file gives what a compiler finds in it, and in those that it passes on', () => {
  const {names, types} = declared('a/main.d.ts', read);
  deepEqual(listed(names), ['Far', 'LIMIT', 'near', 'open', 'whole']); deepEqual(listed(types), ['Closer', 'Deep', 'Place', 'Size', 'Whole']);
  deepEqual(Object.keys(now.entries), ['.', './b']); deepEqual(now.formats, ['this-3d.trace/1', 'this.thing/2']);
});

test('what goes is seen, whether a name, a type, an entry or the version of a format, and has to be told', () => {
  const without = edit => { const other = structuredClone(now); edit(other); return other; };
  for (const [edit, gone, told] of [
    [other => other.entries['.'].names.splice(0, 1), ['. Far'], '`Far`'], [other => other.entries['./b'].types.splice(0, 1), ['./b Near'], '`Near`'], [other => { delete other.entries['./b']; }, ['./b', './b Far', './b near', './b Near'], '`./b`'],
    [other => { other.formats[1] = 'this.thing/3'; }, ['this.thing/2'], '`this.thing/2`'],
  ]) {
    const next = without(edit); deepEqual(changes(now, next).gone, gone); equal(changes(next, now).added.length, gone.length);
    throws(() => verifySurface({stored: now, now: next, changelog: log(), write: true}), /does not say so/); throws(() => verifySurface({stored: now, now: next, changelog: log(), write: false}), /does not say so/);
    doesNotThrow(() => verifySurface({stored: now, now: next, changelog: log(`\n### Removed\n\n- ${told} is gone.\n`), write: true}));
    // Told in a version that is out already is told to nobody.
    deepEqual(untold(gone, `# Changelog\n\n## Unreleased\n\n## 1.2.0\n\n- ${told} is gone.\n`), gone);
  }
});

test('what comes is only written down, and a tree that is not what was written is refused', () => {
  const before = structuredClone(now); before.entries['.'].names.splice(0, 1);
  throws(() => verifySurface({stored: before, now, changelog: log()}), /new: \. Far: run with --write/); deepEqual(verifySurface({stored: before, now, changelog: log(), write: true}), {entries: 2, names: 7, types: 6, formats: 2, added: 1, gone: 0});
  doesNotThrow(() => verifySurface({stored: now, now, changelog: log()})); throws(() => verifySurface({stored: now, now, changelog: '# Changelog\n\n## Unreleased\n'}), /nothing of version 1\.2\.0/); throws(() => verifySurface({stored: {...now, version: '1.1.0'}, now, changelog: log()}), /--write/);
});

test('the names that are written down are there when an entry is opened', async t => {
  const repository = tree(), need = createRequire(new URL('../web/package.json', import.meta.url)); let three = true;
  try { need.resolve('three'); } catch { three = false; }
  if (!three) return t.skip('needs web/node_modules');
  const {entries} = JSON.parse(readFileSync(new URL('../docs/public-surface.json', import.meta.url), 'utf8')); let opened = 0;
  for (const [entry, {names}] of Object.entries(entries)) {
    const {import: path, node} = repository.exports[entry], file = new URL('../' + (path ?? node.import ?? node), import.meta.url); ok(existsSync(file), entry);
    const module = await import(pathToFileURL(file.pathname).href); for (const name of names) ok(name in module, `${entry} gives ${name}`); opened++;
  }
  equal(opened, Object.keys(repository.exports).length);
});
