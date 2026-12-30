import {test} from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bindDescent} from '../src/descent.js';
import {createGeneration} from '../src/generation.js';

const wasm = await WebAssembly.compile(await readFile(new URL('../build/generation.wasm', import.meta.url)));
const api = new WebAssembly.Instance(wasm).exports;
const descend = bindDescent(api);
const impossible = {worth: [], oneOf: [[]]};
const fork = {worth: [7, 5], apart: [[0, 1]], oneOf: [[0, 1]]};
const child = (because, left, question = fork) => ({because, left, question});

test('one self-contained generation module supplies a checked, reusable descent', () => {
  deepEqual(WebAssembly.Module.imports(wasm), []);
  throws(() => bindDescent({}), /ABI/);
  throws(() => bindDescent({...api, descent_abi: () => 0}), /ABI/);
  const a = descend(fork);
  deepEqual(a.parts, [{path: [], taken: [0]}]);
  equal(api.descent_input(1048577), 0);
  const n = api.descent_solve(), address = api.descent_output();
  const invalid = JSON.parse(new TextDecoder().decode(new Uint8Array(api.memory.buffer, address, n)));
  equal(invalid.status, 'invalid');
  deepEqual(invalid.parts, []);
  deepEqual(descend(fork), a);
});

test('descent and terrain share one generation instance and its lifetime', async () => {
  const generation = await createGeneration(wasm);
  const before = generation.descend(fork);
  const tile = generation.generateTile({recipe: {seed: 11}, x: 0, z: 0, cells: 8, cellSize: 1});
  equal(tile.receipt.samples, 81);
  deepEqual(generation.descend(fork), before);
  generation.dispose();
  throws(() => generation.descend(fork), /disposed/);
  deepEqual(before.parts, [{path: [], taken: [0]}]);
});

test('an impossible descendant undoes its parent and siblings, then opens another branch', () => {
  const model = {...fork, children: [
    child([0], 10),
    child([0], 6, impossible),
    child([1], 5, {...fork, children: [child([0], 2)]}),
  ]};
  const solved = descend(model, {seed: 33});
  equal(solved.status, 'ok');
  equal(solved.returned, 1);
  deepEqual(solved.parts, [
    {path: [], taken: [1]}, {path: [2], taken: [0]}, {path: [2, 0], taken: [0]},
  ]);
  deepEqual(solved.scales.map(s => s.worth), [5, 7, 7]);
  ok(solved.scales.every(s => s.proved === s.parts && s.most === s.worth));
  // Stops after the contradictory child. The previous branch must be
  // gone even if there is no budget left to try another root choice.
  const interrupted = descend(model, {parts: 3});
  deepEqual(interrupted.parts, []);
  equal(interrupted.scales[0].cut, 1);
  equal(interrupted.returned, 1);
  deepEqual(descend(model, {seed: 33}), solved);
});

test('detail threshold, parent activation and resource cuts have distinct receipts', () => {
  const model = {...fork, children: [
    child([0], 3), child([0], 2), child([0], 16), child([0, 1], 30),
  ]};
  const result = descend(model, {parts: 2, enough: 3});
  deepEqual(result.parts.map(s => s.path), [[], [2]]);
  const s = result.scales[1];
  deepEqual([s.letBe, s.letBeLeft, s.cut, s.cutLeft], [1, 2, 1, 3]);
  const empty = descend(model, {steps: 0});
  equal(empty.status, 'ok');
  deepEqual(empty.parts, []);
  equal(empty.scales[0].cut, 1);
});

test('proven optima, unproved feasible choices and refusals stay distinct', () => {
  const q = {worth: [5, 3, 3], apart: [[0, 1], [0, 2]]};
  const bound = descend(q, {each: 0});
  deepEqual(bound.parts[0].taken, [0]);
  equal(bound.scales[0].proved, 0);
  ok(bound.scales[0].most >= 6);
  const solved = descend(q);
  deepEqual(solved.parts[0].taken, [1, 2]);
  equal(solved.scales[0].proved, 1);
  equal(solved.scales[0].most, 6);
  ok(solved.steps > 0);
  for (const steps of [1, 2, 5, 12]) {
    const partial = descend(q, {steps});
    ok(partial.steps <= steps);
    if (partial.scales[0]?.proved) equal(partial.scales[0].worth, 6);
  }
  for (const [status, model, options] of [
    ['impossible', impossible],
    ['exhausted', {...fork, children: [child([0], 1, impossible), child([1], 1, impossible)]}],
    ['unknown', {...fork, children: [child([0], 1, {...q, oneOf: [[1]]})]}, {each: 0}],
  ]) {
    const result = descend(model, options);
    equal(result.status, status);
    deepEqual(result.parts, []);
    deepEqual(result.scales, []);
  }
});

test('independent enumeration agrees with the native proofs including dependencies', () => {
  // A canopy can shelter moss, or the moss needs a stone. Tall stems
  // exclude each other and the two incompatible ground covers.
  const allowed = b => (b[0] || b[1]) && !(b[0] && b[1]) && !(b[0] && b[4]) &&
    !(b[3] && b[4]) && (!b[3] || b[0] || b[2]);
  for (let seed = 0; seed < 16; seed++) {
    const worth = Array.from({length: 5}, (_, i) => 1 + ((seed * (i + 3) + i * 7) % 13));
    const q = {worth, apart: [[0, 1], [0, 4], [3, 4]], needs: [[3, [0, 2]]], oneOf: [[0, 1]]};
    let best = 0;
    for (let mask = 0; mask < 32; mask++) {
      const flags = worth.map((_, i) => !!(mask & (1 << i)));
      if (allowed(flags)) best = Math.max(best, worth.reduce((n, w, i) => n + (flags[i] ? w : 0), 0));
    }
    const result = descend(q, {seed});
    equal(result.status, 'ok');
    ok(allowed(worth.map((_, i) => result.parts[0].taken.includes(i))));
    equal(result.scales[0].proved, 1);
    equal(result.scales[0].worth, best);
  }
});

test('malformed, hidden and oversized questions are refused before search', () => {
  let deep = fork;
  for (let i = 0; i < 17; i++) deep = {worth: [1], children: [child([0], 1, deep)]};
  const cyclic = {worth: [1]};
  cyclic.children = [child([0], 1, cyclic)];
  for (const q of [null, {}, [[1]], cyclic, deep, {worth: [-1]}, {worth: [Infinity]},
    {worth: [.25]}, {worth: [1n]}, {worth: Array(257).fill(1)}, {...fork, extra: 1},
    {...fork, apart: [[1, 1]]}, {...fork, needs: [[0, [2]]]},
    {...fork, children: [child([3], 8)]},
    {...fork, children: [child([1], 0, {worth: [1], oneOf: [[42]]})]}]) {
    equal(descend(q).status, 'invalid');
  }
  for (const options of [[], {seed: -1}, {steps: 16_000_001}, {each: 4_000_001},
    {parts: 8193}, {enough: -1}, {seed: 2 ** 53}, {unknown: 0}])
    equal(descend(fork, options).status, 'invalid');
  equal(descend(fork).status, 'ok');
});
