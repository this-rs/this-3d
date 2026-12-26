// The whole figure in one go, for who only wants its assets: made even, cut, stroked by its journal and cooked.
import {applyStackRequest, cookStaticMeshGlb, toStaticMesh} from '../../authoring/mesh-asset.js';
import {createSculpt} from '../../authoring/sculpt.js';
import {EVEN, LEVELS, STROKES, start} from './figure.mjs';

const read = answer => JSON.parse(typeof answer === 'string' ? answer : new TextDecoder().decode(answer));
/** What the figure is before it is stroked, as `createSculpt` takes it. */
export const evenSource = async edit => toStaticMesh(read(await edit(applyStackRequest([EVEN], {mesh: start()}))).mesh);
/** The figure it starts from, `start`, and the levels that are asked for, each `{triangles, parts: [{bytes, sha256}]}`. */
export async function cookFigure(edit, levels = Object.keys(LEVELS)) {
  const source = await evenSource(edit), made = {}, names = [...levels].sort((a, b) => LEVELS[a] - LEVELS[b]);
  // A journal is of its source: that of a figure that has no stroke yet tells which.
  const {source: digest} = (await createSculpt(source, {edit, levels: [0]})).journal();
  const figure = await createSculpt(source, {edit, levels: names.map(name => LEVELS[name]), journal: {version: 1, source: digest, strokes: STROKES}});
  for (const [k, name] of names.entries()) made[name] = {triangles: figure.levels[k].triangles, parts: await figure.cook(k)};
  return {start: cookStaticMeshGlb(start()), figure, ...made};
}
