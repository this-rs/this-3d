import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BACKENDS, fileOf, madeOf, tree, verifyCapabilities, verifyInstalled, writeTable} from './check-capabilities.mjs';

const here = tree(), matrix = JSON.parse(readFileSync(new URL('../docs/capabilities.json', import.meta.url), 'utf8'));
/** The matrix with one line changed, held to the tree. */
const changed = (id, change, over = {}) => () => { const next = structuredClone(matrix); change(next.capabilities.find(row => row.id === id), next.capabilities); return verifyCapabilities(next, {...here, ...over}); };

test('every line of the matrix holds, every public entry has one, and the page is of these lines', () => {
  const {capabilities, entries, levels} = verifyCapabilities(matrix, here);
  equal(entries, Object.keys(here.exports).length); ok(capabilities >= 50); ok(levels.node.verified > 40 && levels.browser.verified > 30 && levels.native.verified > 20 && levels.leptos.verified > 5, JSON.stringify(levels));
  ok(readFileSync(new URL('../docs/capabilities.md', import.meta.url), 'utf8').includes(writeTable(matrix, here.exports)));
});

test('a line without a proof is refused, and so is a proof that is not there, that nobody runs or that never failed', () => {
  throws(changed('grip', row => { delete row.witnesses.node; }), /node is verified and nothing shows it/);
  throws(changed('grip', row => { row.witnesses.node = []; }), /nothing shows it/);
  throws(changed('grip', row => { row.witnesses.node[0].name = 'a load lifts itself'; }), /nothing called/);
  throws(changed('grip', row => { row.witnesses.node[0].file = 'web/test/gone.test.mjs'; }), /no witness/);
  throws(changed('sessions', () => {}, {ran: file => !file.endsWith('session-peers.mjs')}), /nobody runs web\/scripts\/session-peers\.mjs/);
  throws(changed('grip', row => { row.negative = []; }), /nothing has been seen to make its witness fail/);
  throws(changed('grip', row => { row.negative = ['no-such-defect']; }), /no defect/);
  // Of the light of a liquid, which has nothing to do with what a hand carries.
  throws(changed('grip', row => { row.negative = ['tracer-fresnel-one-polarisation']; }), /neither in it nor seen by its witnesses/);
});

test('a level that is not one, a witness of what is not there, and a consumer that uses something else are refused', () => {
  throws(changed('grip', row => { row.levels.native = 'soon'; }), /a level for each/);
  throws(changed('grip', row => { row.levels = {node: 'verified'}; }), /a level for each/);
  throws(changed('grip', row => { row.levels.native = 'verified'; }), /native is verified and nothing shows it/);
  throws(changed('sessions', row => { row.levels.browser = 'untested'; }), /browser is untested and has a witness/);
  throws(changed('incompressible-flow', row => { row.levels.native = 'untested'; row.witnesses = {}; }), /verified nowhere/);
  throws(changed('grip', row => { row.consumers = []; }), /nobody who installed the package uses it/);
  throws(changed('grip', row => { row.consumers = ['scripts/fixtures/consumers/country-consumer.mts']; }), /does not use it/);
});

test('a public entry that no line speaks of, one that is not public, and a line that says too little or too much are refused', () => {
  throws(changed('grip', (row, rows) => { rows.splice(rows.indexOf(row), 1); }), /nothing is said of \.\/grip/);
  throws(changed('grip', () => {}, {exports: {...here.exports, './wings': {import: './web/src/wings.js'}}}), /nothing is said of \.\/wings/);
  throws(changed('grip', row => { row.entries.push('./wings'); }), /no entry of the package/);
  throws(changed('grip', row => { row.crates.push('this-3d-wings'); }), /no crate/);
  throws(changed('grip', row => { row.doc = 'wings'; }), /no page/);
  throws(changed('grip', row => { row.limits = 'none'; }), /limits says nothing/);
  throws(changed('grip', row => { row.better = 'than another engine'; }), /better is not a field/);
  throws(changed('grip', (row, rows) => { rows.push(structuredClone(row)); }), /an identity of its own/);
  throws(changed('grip', row => { row.stability = 'eternal'; }), /how stable/);
  throws(() => verifyCapabilities({schema: 'this.capabilities/2', capabilities: []}, here), /not a matrix/);
});

test('an entry is the file that a consumer gets, and is made of what that file imports', () => {
  equal(fileOf(here.exports, './grip'), 'web/src/grip.js'); equal(fileOf(here.exports, './cell-loader/node'), 'web/support/cell-loader-node.js'); equal(fileOf(here.exports, './wings'), undefined);
  const made = madeOf(['web/src/world.js'], here.read);
  ok(['web/src/world.js', 'web/src/physics.js', 'web/src/actor-motion.js', 'web/src/unwatched.js'].every(file => made.has(file)), [...made].join(' ')); ok(!made.has('web/src/scene-v2.js'));
  deepEqual(BACKENDS, ['node', 'browser', 'native', 'leptos']);
});

test('in an installed package, an entry that was not packed, that does not open or that lacks a name it declares is told', async () => {
  const project = mkdtempSync(join(tmpdir(), 'this-3d-installed-')), at = join(project, 'node_modules/@this-rs/3d'), put = (path, text) => { mkdirSync(join(at, path, '..'), {recursive: true}); writeFileSync(join(at, path), text); };
  try {
    writeFileSync(join(project, 'package.json'), '{"private":true}'); writeFileSync(join(mkdirSyncOf(at), 'package.json'), '{"type":"module"}');
    const exports = {'./hand': {types: './hand.d.ts', import: './hand.js'}};
    await rejects(verifyInstalled(project, exports), /\.\/hand was not packed/);
    put('hand.js', 'export const reach = 1;'); await rejects(verifyInstalled(project, exports), /not declared/);
    put('hand.d.ts', 'export const reach: number;\nexport function hold(): void;\n'); await rejects(verifyInstalled(project, exports), /declares hold and has none/);
    put('eye.js', "import 'three';\nexport const seen = 1;"); put('eye.d.ts', 'export const seen: number;');
    put('hand.d.ts', 'export const reach: number;\n');
    deepEqual(await verifyInstalled(project, {'./eye': {types: './eye.d.ts', import: './eye.js'}}), {entries: 1, opened: 0, names: 0, withoutThree: ['./eye']});
  } finally { rmSync(project, {recursive: true, force: true}); }
});
function mkdirSyncOf(path) { mkdirSync(path, {recursive: true}); return path; }

test('the root of this repository is found from where the script is', () => { ok(here.read('package.json').includes('@this-rs/3d')); equal(here.read('no/such/file'), null); ok(fileURLToPath(import.meta.url).endsWith('check-capabilities.test.mjs')); });
