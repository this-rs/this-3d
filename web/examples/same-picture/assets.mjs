// Bodies that a document has by reference: cooked once, approved by the digest of their bytes, and shown by each node that asks
// for one, by a page and by the Rust tracer. What an editor would have made of a ball: ears drawn out, a hollow pressed in.
import {createHash} from 'node:crypto';
import {cookStaticMeshGlb} from '../../authoring/mesh-asset.js';
import {room, traced} from './scenes.mjs';

const tidy = value => Math.round(value * 1e5) / 1e5;
/** A closed body of `n` by `m` sides, its poles shared by all the sides around them. `more` says of a side and of a corner what they have besides. */
function bust({n = 20, m = 14, side = () => ({}), paint} = {}) {
  const bumps = [[[.5, .78, .1], .3, 26], [[-.5, .78, .1], .3, 26], [[0, -.1, 1], .16, 30], [[.32, .28, .9], -.13, 34], [[-.32, .28, .9], -.13, 34], [[0, -.9, -.2], .12, 8]].map(([[x, y, z], high, sharp]) => { const long = Math.hypot(x, y, z); return [[x / long, y / long, z / long], high, sharp]; });
  const places = [], point = (j, i) => {
    const up = Math.PI * j / m, turn = 2 * Math.PI * i / n, way = [Math.sin(up) * Math.sin(turn), Math.cos(up), Math.sin(up) * Math.cos(turn)];
    const far = bumps.reduce((sum, [toward, high, sharp]) => sum + high * Math.exp(sharp * (toward.reduce((dot, v, c) => dot + v * way[c], 0) - 1)), .46);
    places.push([up / Math.PI, turn / (2 * Math.PI)]);
    return way.map(v => tidy(v * far));
  };
  const positions = [point(0, 0)], faces = [], ring = (j, i) => 1 + (j - 1) * n + i % n, last = 1 + (m - 1) * n;
  for (let j = 1; j < m; j++) for (let i = 0; i < n; i++) positions.push(point(j, i));
  positions.push(point(m, 0));
  for (let i = 0; i < n; i++) {
    faces.push([0, ring(1, i), ring(1, i + 1)]);
    for (let j = 1; j < m - 1; j++) faces.push([ring(j, i), ring(j + 1, i), ring(j + 1, i + 1)], [ring(j, i), ring(j + 1, i + 1), ring(j, i + 1)]);
    faces.push([ring(m - 1, i), last, ring(m - 1, i + 1)]);
  }
  return {positions, faces: faces.map((vertices, k) => ({vertices, ...side(k / faces.length)})), ...(paint ? {colors: places.map(([down, round]) => paint(down, round))} : {})};
}
/** A box with a picture of its own on each face, whose edges are kept sharp. */
function crate() {
  const positions = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [k & 1 ? .4 : -.4, k & 2 ? .5 : -.5, k & 4 ? .3 : -.3]), faces = [], edges = new Map();
  for (const [a, b, c, d] of [[4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2], [6, 7, 3, 2], [0, 1, 5, 4]]) {
    const uv = [[.04, .04], [.96, .04], [.96, .96], [.04, .96]];
    faces.push({vertices: [a, b, c], uv: [uv[0], uv[1], uv[2]]}, {vertices: [a, c, d], uv: [uv[0], uv[2], uv[3]]});
    for (const [from, to] of [[a, b], [b, c], [c, d], [d, a]]) edges.set(Math.min(from, to) + '-' + Math.max(from, to), [from, to]);
  }
  return [{positions, faces}, {creases: [...edges.values()]}];
}

/** The catalogue: what each asset is, its digest and its bytes, as text. */
export function assets() {
  // Two slots, which wear the same and meet without a seam, and a colour for each corner.
  const painted = bust({side: at => ({material: at < .45 ? 0 : 7}), paint: (down, round) => [tidy(.25 + .7 * down), tidy(.5 + .4 * Math.sin(2 * Math.PI * round)), tidy(.9 - .7 * down), 1]});
  return Object.entries({bust: [bust()], painted: [painted], crate: crate()}).map(([id, [mesh, options]]) => {
    const glb = cookStaticMeshGlb(mesh, options);
    return {id, sha256: createHash('sha256').update(glb).digest('hex'), glb: Buffer.from(glb).toString('base64')};
  });
}

/** A document that shows two of them, and the same with their points in it: whichever way a page draws one, it draws the other. */
export function inlined() {
  const at = (id, body, position, more) => ({id, ...body, position, castsShadow: true, receivesShadow: true, ...more});
  const scene = (crate_, bust_) => room([at('b-clear', crate_, [-.7, 0, .4], {material: 'ice', rotation: [20, 35, 10]}), at('c-metal', bust_, [.8, -.1, .2], {material: 'metal', rotation: [0, -30, 0]}), at('d-behind', bust_, [-.2, .2, -1], {material: 'red'})],
    [{id: 'ice', baseColor: [1, 1, 1], roughness: 0, transmission: 1, thickness: 1, ior: 1.4, attenuationColor: [.4, .8, .75], attenuationDistance: .7}, {id: 'metal', baseColor: [.95, .8, .55], metallic: 1, roughness: .3}]);
  const rows = assets(), mesh = id => {
    const glb = Buffer.from(rows.find(row => row.id === id).glb, 'base64'), long = glb.readUInt32LE(12), {accessors, bufferViews, meshes: [{primitives: [{attributes, indices}]}]} = JSON.parse(glb.subarray(20, 20 + long));
    const read = (k, size, get) => { const {bufferView, count} = accessors[k], from = 28 + long + bufferViews[bufferView].byteOffset; return Array.from({length: count * (size === 2 ? 1 : 3)}, (_, i) => get.call(glb, from + size * i)); };
    return {mesh: {positions: read(attributes.POSITION, 4, glb.readFloatLE), normals: read(attributes.NORMAL, 4, glb.readFloatLE), indices: read(indices, 2, glb.readUInt16LE)}};
  };
  return [scene({asset: 'crate'}, {asset: 'bust'}), scene(mesh('crate'), mesh('bust'))];
}

/** What shows them: as they come and in the materials of a document, each time where another node has it; in a mirror and through glass; as clear bodies; with a rim. */
export function shown() {
  const at = (id, asset, position, more = {}) => ({id, asset, position, ...more}), glass = {baseColor: [1, 1, 1], roughness: 0, transmission: 1, thickness: 1, ior: 1.4, attenuationColor: [.4, .8, .75], attenuationDistance: .7};
  const metal = {id: 'metal', baseColor: [.95, .8, .55], metallic: 1, roughness: .15}, marks = {id: 'marks', kind: 'procedural', procedural: {type: 'bricks', scale: 4, mortar: .12, colorA: '#b04020', colorB: '#d8d0c0'}}, grain = {id: 'grain', kind: 'procedural', procedural: {type: 'noise', scale: 3, seed: 4, colorA: '#f0e0c0', colorB: '#305060'}};
  const [plain, own, red] = [at('b-plain', 'bust', [-1.15, -.1, .1], {rotation: [0, 20, 0]}), at('c-own', 'painted', [0, -.1, .3], {rotation: [0, -15, 0]}), at('d-red', 'bust', [1.15, .05, .1], {material: 'red', rotation: [0, -30, 10], scale: [.8, 1.25, 1]})];
  const several = room([plain, own, red], []);
  const worn = room([at('b-crate', 'crate', [-1.15, 0, .2], {material: 'bricks', rotation: [15, 35, 0]}), at('c-laid', 'bust', [0, -.1, .3], {material: 'laid'}), at('d-wet', 'painted', [1.15, -.1, .1], {material: 'wet', rotation: [0, 40, 0]}), at('e-bare', 'painted', [.55, .75, -.9], {material: 'blue', scale: .6})],
    [{id: 'bricks', roughness: .7, baseColorTexture: 'marks'}, {id: 'laid', roughness: .8, baseColorTexture: 'grain', mapping: 'triplanar', mappingScale: .8}, {id: 'wet', roughness: .25, vertexColors: true, clearcoat: .6}], {}, [marks, grain]);
  const seen = room([at('b-metal', 'bust', [-.75, .05, 0], {material: 'metal', scale: 1.4}), at('c-own', 'painted', [.9, -.2, 1], {rotation: [0, -120, 0], scale: .7}), {id: 'd-mirror', material: 'metal', position: [.8, .5, -1.2], rotation: [0, -25, 0], primitive: {kind: 'quad', width: 2.2, height: 1.8}}], [metal]);
  const clear = room([at('b-gem', 'bust', [-.7, 0, .3], {material: 'ice', scale: 1.2}), at('c-two', 'painted', [.8, 0, .4], {material: 'ice', rotation: [0, 30, 0]}), at('d-behind', 'bust', [.1, .1, -1.1], {material: 'red'})], [{id: 'ice', ...glass}]);
  const child = room([{id: 'b-post', material: 'blue', position: [-.3, -.4, 0], rotation: [0, 25, 12], primitive: {kind: 'box', width: .8, height: .6, depth: .8}}, at('c-on', 'painted', [0, .8, 0], {parent: 'b-post'}), {id: 'd-hat', parent: 'c-on', material: 'red', position: [0, .75, 0], primitive: {kind: 'cylinder', radius: .25, height: .15}}, at('e-hidden', 'bust', [0, 0, 1], {visible: false})], []);
  return [{name: 'asset-several', scene: several}, traced('asset-seen', seen), {name: 'asset-worn', scene: worn}, traced('asset-clear', clear), {name: 'asset-parented', scene: child},
    // Beads float before a veil as thin as a leaf, and others behind it.
    {name: 'asset-rims', samples: 1, time: 2.7, scene: {...room([plain, own, at('d-veil', 'crate', [.1, .6, -1], {material: 'veil', scale: [2.4, 1.6, .01]})], [{id: 'veil', baseColor: [.2, .9, .5], opacity: .5, roughness: 1}]), effects: [{id: 'one', kind: 'glow', attach: 'b-plain', color: '#40a0ff', intensity: 1.4, power: 1.5, scale: 1.12}, {id: 'two', kind: 'glow', attach: 'c-own', color: '#ffb040', intensity: 1, power: 1, scale: 1.15},
      ...[['far', -1.5, '#4080ff'], ['near', -.7, '#ff6020']].map(([id, z, color]) => ({id, kind: 'particles', position: [.15, .75, z], seed: 5, emitter: 'box', extent: [1, .5, .1], rate: 7, lifetime: 2, speed: [0, .05], sizeOverLife: [.2, .25], alphaOverLife: [.9, .9], colorOverLife: [color, '#ffe080']}))]}}];
}
