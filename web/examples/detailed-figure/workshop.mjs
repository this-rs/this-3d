// The workshop of the figure, in a Worker: the editor and the cook work here, out of the way of what is drawn, and the page is
// only ever handed finished assets.
import {cookStaticMeshGlb} from '../../authoring/mesh-asset.js';
import {createSculpt} from '../../authoring/sculpt.js';
import {evenSource} from './cook.mjs';
import {start} from './figure.mjs';
import {digest, edit, held, serve} from './serve.mjs';

let even;
const source = () => even ??= evenSource(edit);
const figures = new Map(), of = name => { const figure = figures.get(name); if (!figure) throw new Error('no figure ' + name); return figure; };
const acts = {
  /** The figure as it was before any of this, cooked. */
  async start() {
    const mesh = start(), bytes = cookStaticMeshGlb(mesh);
    return {triangles: mesh.faces.length, parts: [{bytes, sha256: await digest(bytes)}]};
  },
  /** Opens the figure at some levels, with the strokes of a journal if there is one, and forgets the one that had its name. */
  async open({name, levels, journal}) {
    const figure = await createSculpt(await source(), {edit, levels, journal});
    figures.set(name, figure);
    return {source: (await source()).mesh.faces.length, levels: figure.levels};
  },
  async stroke({name, strokes}) { for (const stroke of strokes) await of(name).stroke(stroke); return {made: of(name).strokes.length}; },
  undo: async ({name}) => ({undone: await of(name).undo()}),
  redo: async ({name}) => ({redone: await of(name).redo()}),
  journal: ({name}) => ({journal: of(name).journal()}),
  cook: async ({name, level}) => ({triangles: of(name).levels[level].triangles, parts: await of(name).cook(level)}),
  /** The points and the triangles of a level as the editor has them, for who wants to draw it without the cook. */
  bare({name, level}) {
    const {positions, faces} = of(name).document(level);
    return {positions: Float32Array.from(positions.flat()), indices: Uint32Array.from(faces.flatMap(({vertices}) => vertices))};
  },
  close({name}) { return {closed: figures.delete(name)}; },
  memory: () => ({wasm: held()}),
};
serve(acts);
