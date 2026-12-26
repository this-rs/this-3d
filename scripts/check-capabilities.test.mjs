import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BACKENDS, declares, fileOf, madeOf, tree, verifyCapabilities, verifyInstalled, verifyRan, writeTable} from './check-capabilities.mjs';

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

test('a name that only a comment has, or another text, is declared by nobody', () => {
  const text = "// test('what is only said', () => {});\n/* test('nor here'); */\nconst why = 'a load that slips'; // 'what is said beside'\ntest('a load\\'s weight', () => {}); test(`in\\`side`, x);";
  const has = name => declares('web/test/x.test.mjs', text, name);
  deepEqual(['what is only said', 'nor here', 'a load that slips', 'what is said beside', "a load's weight", 'a load'].map(has), [false, false, false, false, true, false]);
  const rust = '/// fn told_only()\nfn told_only_here(x: f64) {}\n#[test]\nfn held() {}'; deepEqual(['fn told_only', 'fn told_only_here', 'fn held', 'fn hel'].map(name => declares('src/lib.rs', rust, name)), [false, true, true, false]);
  const script = "// console.log('Said nowhere: OK')\nthrow new Error('Never: OK');\nconsole.log(`All of it: OK (${version})`); console.log({a: 'One: OK', b: 'Two: OK'}[mode]);";
  deepEqual(['Said nowhere: OK', 'Never: OK', 'All of it: OK', 'Two: OK', 'Three: OK'].map(name => declares('web/scripts/x.mjs', script, name)), [false, false, true, true, false]);
  // The line of the matrix whose test is taken away, and whose name stays in a comment.
  const {file, name} = matrix.capabilities.find(({id}) => id === 'grip').witnesses.node[0], gone = path => path === file ? `// ${name}\n// test('${name}')\n` : here.read(path);
  throws(changed('grip', () => {}, {read: gone}), /has nothing called/);
});

test('what was run tells for itself: held, failed or not there, and what was skipped was not run', () => {
  const small = {capabilities: [{witnesses: {node: [{file: 'web/test/a.test.mjs', name: 'one'}], native: [{file: 'crates/x/src/deep/b.rs', name: 'fn two'}, {file: 'crates/x/tests/c.rs', name: 'fn three'}, {file: 'src/lib.rs', name: 'fn four'}], browser: [{file: 'web/scripts/d.mjs', name: 'All of it: OK'}]}}]};
  const reports = ({one = 'held', two = 'held', three = 'held', four = 'held', code = 0, said = 'x\nAll of it: OK (chrome)\n'} = {}) => [{kind: 'tests', tests: [{file: 'web/test/a.test.mjs', name: 'one', result: one}, {file: 'web/test/b.test.mjs', name: 'one', result: 'held'}]},
    {kind: 'crate', file: null, crate: 'crates/x', tests: [{name: 'two', result: two}]}, {kind: 'crate', file: 'crates/x/tests/c.rs', crate: 'crates/x', tests: [{name: 'three', result: three}]}, {kind: 'crate', file: null, crate: '', tests: [{name: 'four', result: four}]}, {kind: 'script', file: 'web/scripts/d.mjs', code, said}];
  equal(verifyRan(small, reports()).held.length, 5);
  for (const [change, list, name] of [[{one: 'failed'}, 'failed', 'web/test/a.test.mjs: one'], [{one: 'skipped'}, 'missing', 'web/test/a.test.mjs: one'], [{two: 'skipped'}, 'missing', 'crates/x/src/deep/b.rs: fn two'], [{three: 'failed'}, 'failed', 'crates/x/tests/c.rs: fn three'], [{four: 'failed'}, 'failed', 'src/lib.rs: fn four'],
    [{code: 1}, 'failed', 'web/scripts/d.mjs: All of it: OK'], [{said: 'x\n'}, 'missing', 'web/scripts/d.mjs: All of it: OK']]) { const told = verifyRan(small, reports(change)); deepEqual([told[list], told.held.length], [[name], 4], JSON.stringify(change)); }
  // Skipped by one who could not run it, held by another who could.
  equal(verifyRan(small, [...reports({one: 'skipped'}), ...reports()]).held.length, 5); equal(verifyRan(small, []).missing.length, 5);
});

test('a test, a script and a crate each tell what became of them, and nobody does who was not asked', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'this-3d-witness-')), told = join(scratch, 'told'), hook = new URL('./witness.mjs', import.meta.url).href, cargo = fileURLToPath(new URL('./witness-cargo.mjs', import.meta.url));
  const read = () => { let names = []; try { names = readdirSync(told); } catch { /* Nobody told anything. */ } const all = names.map(name => JSON.parse(readFileSync(join(told, name), 'utf8'))); rmSync(told, {recursive: true, force: true}); return all; };
  try {
    writeFileSync(join(scratch, 'a.test.mjs'), "import test from 'node:test'; test('held', async t => { await t.test('inside', () => {}); }); test('skipped', {skip: true}, () => {}); test('failed', () => { throw 1; });");
    const tests = env => spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${hook}`, '--test-reporter-destination=stdout', join(scratch, 'a.test.mjs')], {encoding: 'utf8', env: {...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined, WITNESSES: undefined, ...env}});
    equal(tests({}).status, 1); deepEqual(read(), []);
    tests({WITNESSES: told}); deepEqual(read().flatMap(({tests}) => tests.map(({name, result}) => [name, result])).sort(), [['failed', 'failed'], ['held', 'held'], ['inside', 'held'], ['skipped', 'skipped']]);
    // A script of the package, which says what it said, and ends as it ended.
    const script = args => spawnSync(process.execPath, [`--import=${hook}`, '--import=data:text/javascript,console.log("told")', 'web/scripts/gen-scene-table.mjs', ...args], {cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', env: {...process.env, NODE_TEST_CONTEXT: undefined, WITNESSES: told}});
    const ran = script(['--check']); deepEqual([ran.status, ran.stdout, read()], [0, 'told\n', [{kind: 'script', file: 'web/scripts/gen-scene-table.mjs', code: 0, said: 'told\n'}]]);
    // What cargo builds is run in its place, and its tests are read.
    const program = join(scratch, 'wire-0123456789abcdef'); writeFileSync(program, '#!/bin/sh\necho "test a::b::held ... ok"\necho "test left ... ignored"\necho "test broken ... FAILED"\nexit 3\n'); chmodSync(program, 0o755);
    const crate = spawnSync(process.execPath, [cargo, program], {encoding: 'utf8', env: {...process.env, WITNESSES: told, CARGO_MANIFEST_DIR: fileURLToPath(new URL('../crates/mesh-edit', import.meta.url))}});
    equal(crate.status, 3); ok(crate.stdout.includes('test left ... ignored')); deepEqual(read(), [{kind: 'crate', file: 'crates/mesh-edit/tests/wire.rs', crate: 'crates/mesh-edit', tests: [{name: 'held', result: 'held'}, {name: 'left', result: 'skipped'}, {name: 'broken', result: 'failed'}]}]);
  } finally { rmSync(scratch, {recursive: true, force: true}); }
});

test('a level that is not one, a witness of what is not there, and a consumer that uses something else are refused', () => {
  throws(changed('grip', row => { row.levels.native = 'soon'; }), /a level for each/);
  throws(changed('grip', row => { row.levels = {node: 'verified'}; }), /a level for each/);
  throws(changed('grip', row => { row.levels.native = 'verified'; }), /native is verified and nothing shows it/);
  throws(changed('sessions', row => { row.levels.browser = 'untested'; }), /browser is untested and has a witness/);
  throws(changed('incompressible-flow', row => { for (const backend of Object.keys(row.levels)) row.levels[backend] = 'untested'; row.witnesses = {}; }), /verified nowhere/);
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
