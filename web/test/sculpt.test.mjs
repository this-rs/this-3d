// The strokes of a figure, at several levels at once: what is made, taken back, made again and written down. The editor stands
// for the Rust one here; the two of them together are `scripts/detailed-figure-browser.mjs` and `detailed-figure.test.mjs`.
import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createSculpt} from '@this-rs/3d/sculpt';

/** It cuts each triangle in four, and moves what is under a brush along its direction. `refuse` says which stroke, on which mesh. */
function editor({refuse = () => false, slow = false} = {}) {
  const asked = [], heard = [], cut = ({positions, faces, sharp_edges = []}) => {
    const middles = new Map(), points = [...positions], between = (a, b) => { const key = Math.min(a, b) + '-' + Math.max(a, b); if (!middles.has(key)) { middles.set(key, points.length); points.push(points[a].map((v, k) => (v + points[b][k]) / 2)); } return middles.get(key); };
    const quarters = faces.flatMap(({vertices: [a, b, c]}) => { const [x, y, z] = [between(a, b), between(b, c), between(c, a)]; return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]].map(vertices => ({vertices})); });
    return {positions: points, faces: quarters, sharp_edges: sharp_edges.flatMap(([a, b, sharpness]) => [[a, between(a, b), sharpness], [between(a, b), b, sharpness]])};
  };
  const edit = async request => {
    const {version, mesh, limits, operation: {kind, ops, dry_run: dry}} = JSON.parse(request);
    equal(version, 1); equal(kind, 'apply_stack'); asked.push(ops); heard.push(limits);
    if (slow) await new Promise(done => setTimeout(done, 5));
    let document = mesh;
    for (const [k, op] of ops.entries()) {
      if (op.op === 'subdivide') for (let n = 0; n < op.levels; n++) document = cut(document);
      else if (op.op === 'transform') deepEqual(op.translate, [0, 0, 0]);
      else {
        if (refuse(op, document)) throw new Error(`ops[${k}] — sculpt: refused`);
        document = {...document, positions: document.positions.map(p => { const far = Math.hypot(...p.map((v, k) => v - op.center[k])) / op.radius; return far < 1 ? p.map((v, k) => v + op.direction[k] * (1 - far * far)) : p; })};
      }
    }
    if (document.faces.length > (limits?.max_faces ?? Infinity)) throw new Error('Budget');
    return JSON.stringify({...(dry ? {} : {mesh: document}), journal: ops.map(({op}) => op), stats: {}});
  };
  return {edit, asked, heard};
}
// A tent of four faces that lean, on an open square.
const tent = {positions: [[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], [0, .5, 0]], faces: [[1, 0, 4], [2, 1, 4], [3, 2, 4], [0, 3, 4]].map(vertices => ({vertices}))};
const pull = (x, z, up = .2, radius = .8) => ({op: 'sculpt', brush: 'grab', center: [x, .3, z], radius, direction: [0, up, 0]});
const all = figure => figure.levels.map((_, k) => figure.document(k)), hashes = async figure => { const out = []; for (const k of figure.levels.keys()) out.push((await figure.cook(k)).map(({sha256}) => sha256)); return out; };

test('a stroke is made on every level or on none', async () => {
  // Refused on the finest level alone, after the others took it.
  const {edit} = editor({refuse: (op, {faces}) => op.center[0] > .4 && faces.length === 64}), figure = await createSculpt({mesh: tent}, {edit});
  deepEqual(figure.levels, [{cuts: 0, triangles: 4}, {cuts: 1, triangles: 16}, {cuts: 2, triangles: 64}]);
  const start = all(figure);
  await figure.stroke(pull(0, 0)); await figure.undo();
  const before = await hashes(figure);
  await rejects(figure.stroke(pull(.5, 0)), /ops\[0\] — sculpt: refused/);
  deepEqual(all(figure), start); deepEqual([figure.strokes, figure.undone, await hashes(figure)], [[], 1, before], 'and what was taken back can still be made again');
  await figure.stroke(pull(0, 0));
  for (const [k, {positions}] of all(figure).entries()) { ok(Math.max(...positions.map(p => p[1])) > .65, 'level ' + k); equal(positions.length, start[k].positions.length); }
  // What it would make is told, and kept nowhere.
  const made = all(figure), {document, journal} = await figure.preview(pull(-.5, 0), {level: 1});
  notDeepEqual(document.positions, made[1].positions); deepEqual([journal, all(figure)], [['sculpt'], made]);
});

test('a stroke that is taken back leaves the bytes of before, made again those of after, however far one goes', async () => {
  const {edit, asked} = editor(), figure = await createSculpt({mesh: tent}, {edit, levels: [0, 2], keep: 2}), strokes = [pull(0, 0), pull(.5, .2), pull(-.4, -.4, -.1), pull(.1, -.6), pull(-.6, .5)], known = [await hashes(figure)];
  for (const stroke of strokes) { await figure.stroke(stroke); known.push(await hashes(figure)); }
  equal(new Set(known.map(String)).size, 6);
  asked.length = 0;
  for (let n = 5; n > 0; n--) {
    deepEqual(await figure.undo(), strokes[n - 1]); deepEqual(await hashes(figure), known[n - 1]);
    // The last two are held; before them, what stays is made again from the source.
    equal(asked.length > 0, n < 4, 'after ' + n);
  }
  deepEqual([await figure.undo(), figure.undone, figure.strokes], [null, 5, []]);
  for (let n = 0; n < 5; n++) { deepEqual(await figure.redo(), strokes[n]); deepEqual(await hashes(figure), known[n + 1]); }
  equal(await figure.redo(), null);
  // Another stroke, and what was taken back is no more.
  await figure.undo(); await figure.stroke(pull(0, .7)); equal(figure.undone, 0); equal(await figure.redo(), null);
});

test('a figure stays at the levels and within the limits that it was opened with, whatever becomes of what said them', async () => {
  const {edit, heard} = editor({slow: true}), levels = [0, 1], limits = {max_vertices: 100, max_faces: 16}, first = await createSculpt({mesh: tent}, {edit: editor().edit, levels: [0, 1]}); await first.stroke(pull(0, 0));
  const journal = first.journal(), opening = createSculpt({mesh: tent}, {edit, levels, limits, journal, keep: 0});
  // While the editor is at work, and once it is done.
  levels[1] = 2; limits.max_faces = 1; journal.strokes[0].radius = 9; journal.strokes.push(pull(.5, 0));
  const figure = await opening, both = [{cuts: 0, triangles: 4}, {cuts: 1, triangles: 16}]; levels.push(3);
  deepEqual([figure.levels, figure.strokes, await hashes(figure)], [both, [pull(0, 0)], await hashes(first)]);
  // With nothing held of before, a stroke that is taken back has every level cut again.
  await figure.stroke(pull(.5, 0)); await figure.undo(); deepEqual([figure.levels, await hashes(figure)], [both, await hashes(first)]);
  ok(heard.length > 4 && heard.every(({max_faces}) => max_faces === 16));
});

test('a level that is neither cut nor stroked is held to the limits as any other', async () => {
  const {edit, asked} = editor(), open = max_faces => createSculpt({mesh: tent}, {edit, levels: [0], limits: {max_vertices: 100, max_faces}});
  await rejects(open(3), /Budget/); deepEqual((await open(4)).levels, [{cuts: 0, triangles: 4}]); equal(asked.length, 2);
});

test('a journal makes the same figure again, at any level, from the same source and no other', async () => {
  const {edit} = editor(), creases = [[0, 1]], figure = await createSculpt({mesh: tent, creases}, {edit, levels: [1]}), given = pull(.3, .3);
  await figure.stroke(given); await figure.stroke(pull(-.3, 0)); given.radius = 9; given.center[0] = 5;
  const journal = JSON.parse(JSON.stringify(figure.journal()));
  deepEqual([journal.version, journal.strokes], [1, [pull(.3, .3), pull(-.3, 0)]]);
  const again = await createSculpt({mesh: tent, creases}, {edit, levels: [1, 3], journal});
  deepEqual(await again.cook(0), await figure.cook(0)); deepEqual(again.levels.map(({triangles}) => triangles), [16, 256]);
  const sharp = again.document(1).sharp_edges;
  ok(sharp.length === 8 && sharp.every(([, , sharpness]) => sharpness === 255) && [0, 1].every(end => sharp.flat().includes(end)), 'what stays sharp is told to the editor');
  // What is given out is a copy.
  again.document(0).positions[0][1] = 9; again.strokes[0].radius = 9; again.journal().strokes.pop();
  deepEqual([await again.cook(0), again.journal()], [await figure.cook(0), journal]);
  const other = {...tent, positions: tent.positions.map(([x, y, z]) => [x, y + (y > 0 ? 1e-9 : 0), z])};
  await rejects(createSculpt({mesh: other, creases}, {edit, journal}), /of another source/);
  await rejects(createSculpt({mesh: tent}, {edit, journal}), /of another source/);
  await rejects(createSculpt({mesh: tent, creases}, {edit, journal: {...journal, version: 2}}), /version 1/);
  // More of them than one request of the editor holds.
  const many = {...journal, strokes: Array.from({length: 150}, (_, k) => pull(Math.sin(k), Math.cos(k), .01))}, long = await createSculpt({mesh: tent, creases}, {edit, levels: [1], journal: many}), step = await createSculpt({mesh: tent, creases}, {edit, levels: [1]});
  for (const stroke of many.strokes) await step.stroke(stroke);
  deepEqual(await long.cook(), await step.cook());
});

test('one thing at a time, and nothing that is not a stroke', async () => {
  const {edit} = editor({slow: true}), figure = await createSculpt({mesh: tent}, {edit, levels: [0]}), under = figure.stroke(pull(0, 0));
  await rejects(figure.stroke(pull(1, 0)), /under way/); await rejects(figure.undo(), /under way/); await under; equal(figure.strokes.length, 1);
  for (const wrong of [null, [], {}, {op: 'subdivide', levels: 1}, 'sculpt']) await rejects(figure.stroke(wrong), /a stroke is one/);
  equal(figure.strokes.length, 1); throws(() => figure.document(1), /no level 1/);
  for (const [options, why] of [[{}, /mesh editor/], [{edit, levels: []}, /levels rise/], [{edit, levels: [1, 1]}, /levels rise/], [{edit, levels: [.5]}, /levels rise/], [{edit, levels: [9]}, /levels rise/], [{edit, keep: -1}, /keep/], [{edit, journal: {version: 1, source: figure.journal().source, strokes: Array(1025).fill(pull(0, 0))}}, /too many/]])
    await rejects(createSculpt({mesh: tent}, options), why);
  // What it cooks is admitted by the catalogue of a scene.
  const [part] = await figure.cook(), catalog = await createAssetCatalog([{id: 'tent', ...part, license: 'CC0-1.0', provenance: 'sculpt.test.mjs'}]);
  equal(catalog.metadata('tent').triangles, 4);
});
