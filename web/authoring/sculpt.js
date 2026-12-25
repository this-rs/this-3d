// A figure that is edited by strokes, at several levels of detail at once: what it started from, the strokes in their order, and
// the way back. The editor is the Rust one (`editMesh` in a Worker, or the `mesh-edit` binary): this asks it, keeps its answers
// and shows nothing. A stroke is made on every level or on none.
import {applyStackRequest, cookStaticMeshGlb, cookStaticMeshGlbParts, toStaticMesh} from './mesh-asset.js';
import {ASSET_LIMITS} from '../src/asset-catalog.js';
import {detached} from '../src/detached.js';

const fail = message => { throw new TypeError('Sculpt: ' + message); };
/** What a request of the editor holds at most, and what a figure may have been through. */
const STACK = 64, STROKES = 1024;
const digits = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async bytes => digits(await crypto.subtle.digest('SHA-256', bytes));
const text = new TextEncoder(), read = answer => JSON.parse(typeof answer === 'string' ? answer : new TextDecoder().decode(answer));

/** A stroke of a journal: one brush, which moves points and neither makes nor removes any. */
function strokeOf(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.op !== 'sculpt') fail('a stroke is one {op: "sculpt", …}');
  return detached(value, 'stroke');
}

/** What the points of a document carry follows them, and is of no use to a brush. */
const bare = ({positions, faces, sharp_edges}) => ({positions, faces, ...(sharp_edges && {sharp_edges})});
/**
 * `source` is `{mesh, creases}`: triangles as the cooker takes them, and the edges that stay sharp however finely it is cut. That
 * of a figure that moves is a body of `openFigure`, and `cook` then says what a level is a file of: `document => bytes`, or a list
 * of them. The weights of its bones and its shapes follow its cuts, and its points when they are moved.
 * `edit(request)` runs one request of the editor, a string of JSON, and resolves to its answer, as text or as bytes; it is asked
 * one thing at a time. `levels` says how many times each level is cut in four, from the coarsest on. With the `journal` of
 * another figure of the same source, its strokes are made again. `keep` is how many strokes are undone from what is held:
 * beyond, all those that stay are made again.
 */
export async function createSculpt(source, {edit, levels = [0, 1, 2], journal, limits, keep = 8, cook} = {}) {
  if (typeof edit !== 'function') fail('edit asks the mesh editor');
  // What was asked for is what it was then, whatever the caller does with its own while the editor is at work.
  ({levels, limits, journal} = detached({levels, limits, journal}, 'options of a sculptor'));
  if (!Array.isArray(levels) || !levels.length || levels.length > 8 || !levels.every((n, k) => Number.isInteger(n) && n >= 0 && n <= 8 && (k === 0 || n > levels[k - 1]))) fail('levels rise from the coarsest, each a number of cuts');
  if (!Number.isInteger(keep) || keep < 0) fail('keep is a number of strokes');
  if (cook !== undefined && typeof cook !== 'function') fail('cook makes files of a document');
  const {mesh, creases = []} = detached(source, 'figure') ?? {};
  if (mesh === null || typeof mesh !== 'object' || !Array.isArray(creases) || !creases.every(Array.isArray)) fail('a figure is {mesh, creases}');
  const root = {...mesh, sharp_edges: creases.map(([a, b]) => [a, b, 255])}, first = await digest(text.encode(JSON.stringify(root)));
  if (journal !== undefined) {
    if (journal?.version !== 1 || !Array.isArray(journal.strokes)) fail('not a journal of version 1');
    if (journal.source !== first) fail('this journal is of another source');
  }
  const again = (journal?.strokes ?? []).map(strokeOf);
  if (again.length > STROKES) fail('too many strokes');

  let busy = false, documents = [], past = [], future = [];
  const run = async (ops, mesh, dryRun = false) => read(await edit(applyStackRequest(ops, {mesh, limits, dryRun})));
  /** One level from the source on: cut, then stroked. */
  async function level(cuts, strokes) {
    const ops = [...cuts ? [{op: 'subdivide', scheme: 'loop', levels: cuts}] : [], ...strokes];
    let mesh = root;
    for (let at = 0; at < ops.length; at += STACK) ({mesh} = await run(ops.slice(at, at + STACK), mesh));
    // One that is neither cut nor stroked is no less held to the limits, and to being a surface.
    if (!ops.length) await run([{op: 'transform', translate: [0, 0, 0]}], root, true);
    return mesh;
  }
  const whole = async strokes => { const all = []; for (const cuts of levels) all.push(await level(cuts, strokes)); return all; };
  const alone = async work => {
    if (busy) fail('a stroke is under way');
    busy = true;
    try { return await work(); } finally { busy = false; }
  };
  const at = index => documents[index] ?? fail('no level ' + index);
  documents = await whole(again);
  past = again.map(stroke => ({stroke}));

  async function make(stroke) {
    if (past.length === STROKES) fail('too many strokes');
    const next = [];
    // The faces are those of before: only their corners went elsewhere.
    for (const document of documents) next.push({...document, positions: (await run([stroke], bare(document))).mesh.positions});
    past.push({stroke, before: documents.map(({positions}) => positions)});
    if (past.length > keep) delete past[past.length - 1 - keep].before;
    documents = next;
  }
  return {
    /** How many times each level is cut, and the triangles that it has. */
    get levels() { return documents.map(({faces}, k) => ({cuts: levels[k], triangles: faces.length})); },
    get strokes() { return past.map(({stroke}) => structuredClone(stroke)); },
    /** How many strokes can be made again after an `undo`. */
    get undone() { return future.length; },
    /** What a stroke would make of one level, the coarsest unless another is asked for, which nothing keeps: `{document, journal}`, what the editor says of it included. */
    preview: (stroke, {level: index = 0} = {}) => alone(async () => { const {mesh: document, journal: said} = await run([strokeOf(stroke)], at(index)); return {document, journal: said}; }),
    /** Makes a stroke on every level. Refused on one of them, it is made on none. */
    stroke: value => alone(async () => { await make(strokeOf(value)); future = []; }),
    /** Takes the last stroke back, and returns it; `null` when there is none. */
    undo: () => alone(async () => {
      if (!past.length) return null;
      const {stroke, before} = past.at(-1);
      documents = before ? documents.map((document, k) => ({...document, positions: before[k]})) : await whole(past.slice(0, -1).map(({stroke}) => stroke));
      past.pop(); future.push(stroke);
      return structuredClone(stroke);
    }),
    /** Makes the stroke that was taken back last. */
    redo: () => alone(async () => {
      if (!future.length) return null;
      await make(future.at(-1));
      return structuredClone(future.pop());
    }),
    /** All that it takes to have this figure again from its source. */
    journal: () => ({version: 1, source: first, strokes: past.map(({stroke}) => structuredClone(stroke))}),
    /** A level as the editor has it. */
    document: (index = 0) => structuredClone(at(index)),
    /**
     * A level cooked: `[{bytes, sha256}]`, one GLB where one can hold it, or parts in the order of its faces. The same strokes
     * give the same bytes.
     */
    async cook(index = 0) {
      let parts;
      if (cook) parts = [await cook(structuredClone(at(index)))].flat();
      else { const {mesh, creases} = toStaticMesh(at(index)); parts = mesh.faces.length <= ASSET_LIMITS.triangles ? [cookStaticMeshGlb(mesh, {creases})] : cookStaticMeshGlbParts(mesh, {creases}); }
      if (!parts.length || !parts.every(bytes => bytes instanceof Uint8Array)) fail('cook gives bytes');
      return Promise.all(parts.map(async bytes => ({bytes, sha256: await digest(bytes)})));
    },
  };
}
