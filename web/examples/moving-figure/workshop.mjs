// The workshop of a figure that moves, in a Worker: its file is taken apart here, its surface is cut and stroked by the editor, and
// the page is handed files again. What moves it never leaves its file.
import {evenSource} from '../detailed-figure/cook.mjs';
import {digest, edit, held, serve} from '../detailed-figure/serve.mjs';
import {createSculpt} from '../../authoring/sculpt.js';
import {applyStackRequest} from '../../authoring/mesh-asset.js';
import {articulate, reopen} from './figure.mjs';

let first;
/** The file that all of it starts from. */
const source = () => first ??= evenSource(edit).then(articulate);
const figures = new Map(), of = name => figures.get(name) ?? (() => { throw new Error('no figure ' + name); })();
const flat = (list, size) => Float32Array.from({length: size * list.length}, (_, k) => list[Math.floor(k / size)][k % size]);
const read = answer => JSON.parse(typeof answer === 'string' ? answer : new TextDecoder().decode(answer));
/**
 * A surface in one piece, for who draws it without the cook: a point once, whatever its texture or its material, and the four
 * bones that weigh the most at it, told anew from what the editor says of all of them.
 */
function onePiece({positions, faces, groups, shapes}, bones) {
  const joints = new Uint16Array(4 * positions.length), weights = new Float32Array(4 * positions.length), rows = Object.entries(groups).map(([name, list]) => [bones.indexOf(name), list]).sort(([a], [b]) => a - b);
  positions.forEach((_, i) => {
    const all = rows.map(([joint, list]) => [joint, list[i]]).filter(([, weight]) => weight > 0).sort(([a, v], [b, w]) => w - v || a - b).slice(0, 4), sum = all.reduce((total, [, weight]) => total + weight, 0);
    all.forEach(([joint, weight], k) => { joints[4 * i + k] = joint; weights[4 * i + k] = Math.abs(sum - 1) <= 1e-6 ? weight : weight / sum; });
  });
  return {positions: flat(positions, 3), indices: Uint32Array.from(faces.flatMap(({vertices}) => vertices)), joints, weights, shapes: Object.fromEntries(Object.entries(shapes).map(([name, list]) => [name, flat(list, 3)]))};
}
serve({
  /** The figure as it is before any stroke, as a file. */
  async start() { const bytes = (await source()).slice(); return {triangles: reopen(bytes).body.mesh.faces.length, parts: [{bytes, sha256: await digest(bytes)}]}; },
  /** Opens it at some levels, with the strokes of a journal if there is one, and forgets the one that had its name. */
  async open({name, levels, journal}) {
    const {body, cook} = reopen(await source()), sculpt = await createSculpt(body, {edit, levels, journal, cook});
    figures.set(name, {sculpt, body, cook});
    return {source: body.mesh.faces.length, levels: sculpt.levels, bones: body.bones};
  },
  async stroke({name, strokes}) { for (const stroke of strokes) await of(name).sculpt.stroke(stroke); return {made: of(name).sculpt.strokes.length}; },
  undo: async ({name}) => ({undone: await of(name).sculpt.undo()}),
  redo: async ({name}) => ({redone: await of(name).sculpt.redo()}),
  journal: ({name}) => ({journal: of(name).sculpt.journal()}),
  cook: async ({name, level}) => ({triangles: of(name).sculpt.levels[level].triangles, parts: await of(name).sculpt.cook(level)}),
  /** A level made coarser, to so many triangles at the most: each point goes with the bones of the nearest place that there was. */
  async coarser({name, level, triangles}) {
    const {sculpt, cook} = of(name), {mesh, journal} = read(await edit(applyStackRequest([{op: 'decimate', triangles}, {op: 'transfer'}], {mesh: sculpt.document(level)}))), bytes = cook(mesh);
    return {triangles: mesh.faces.length, journal, parts: [{bytes, sha256: await digest(bytes)}]};
  },
  bare: ({name, level}) => onePiece(of(name).sculpt.document(level), of(name).body.bones),
  /** What its two parts are when each is cut and stroked as if the other were not there, as a file; and the whole of them, treated so, in one piece. */
  async apart({name, stroke}) {
    const {body, cook} = of(name), {mesh: {faces, ...mesh}, creases} = body, ops = [{op: 'subdivide', scheme: 'loop', levels: 1}, stroke];
    const made = async faces => read(await edit(applyStackRequest(ops, {mesh: {...mesh, faces, sharp_edges: creases.map(([a, b]) => [a, b, 255])}}))).mesh;
    const [one, other] = [await made(faces.filter(({material = 0}) => !material)), await made(faces.filter(({material = 0}) => material))], count = one.positions.length, both = lists => lists[0].concat(lists[1]), named = field => Object.fromEntries(Object.keys(one[field]).map(key => [key, both([one[field][key], other[field][key]])]));
    const document = {positions: both([one.positions, other.positions]), faces: both([one.faces, other.faces.map(face => ({...face, vertices: face.vertices.map(v => v + count)}))]), groups: named('groups'), shapes: named('shapes')};
    const bytes = cook(document); return {parts: [{bytes, sha256: await digest(bytes)}], whole: onePiece(await made(faces), body.bones)};
  },
  close({name}) { return {closed: figures.delete(name)}; },
  memory: () => ({wasm: held()}),
});
