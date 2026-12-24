// A figure that moves, taken apart so that its surface is edited, and put together again. The mesh editor takes and gives back
// documents where each point carries the weights of its bones, as groups of their names, and the displacements of its shapes; what
// moves the figure, its nodes, its bones at rest and its clips, is not in them and goes from one file to the next as it is. Bytes
// in, bytes out: no page, no network, and no codec.
import {POSITION_MORPH_PROFILE, inspectLocalGlb, isAssetId} from '../src/asset-catalog.js';
import {detached} from '../src/detached.js';
import {readClip, readRig} from '../presentation/pose-rig.js';
import {ELEMENTS, gatherGlb, numbersOf, plain, readGlb, writeGlb} from './glb-file.js';

const fail = message => { throw new TypeError('Figure asset: ' + message); };
const FLOAT = 5126, BYTE = 5121, SHORT = 5123, INT = 5125, POINTS = 34962, INDICES = 34963;
/** What a vertex may be told of a skeleton by a GLB of the catalogue. */
export const MOST_BONES = 4;
/** How many parts, each of one material, a mesh of the catalogue may have. */
const MOST_PARTS = 128;
// Two corners that face within a degree of one another are of one smooth surface.
const SMOOTH = Math.cos(Math.PI / 180);
const three = (list, i) => [list[3 * i], list[3 * i + 1], list[3 * i + 2]], zero = v => v + 0;
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const long = Math.hypot(...v); return long > 0 ? v.map(x => x / long) : null; };

/** Joins what goes together: `join(a, b)`, then `root(a)` is one number for all that was joined to it. */
function groupsOf(count) {
  const above = Int32Array.from({length: count}, (_, k) => k);
  const root = k => { while (above[k] !== k) { above[k] = above[above[k]]; k = above[k]; } return k; };
  return {root, join(a, b) { a = root(a); b = root(b); if (a !== b) above[Math.max(a, b)] = Math.min(a, b); }};
}

/** Names for the nodes of a document, one each: their own where no other has it. */
function namesOf(nodes) {
  const times = new Map();
  for (const {name} of nodes) times.set(name, (times.get(name) ?? 0) + 1);
  const own = nodes.map(({name}) => typeof name === 'string' && name.length > 0 && times.get(name) === 1 ? name : null), taken = new Set(own);
  return own.map((name, index) => { if (name !== null) return name; let made = 'node:' + index; while (taken.has(made)) made += "'"; taken.add(made); return made; });
}

/** Everything that one primitive says of its vertices, as numbers. */
function readPart(json, views, primitive, names, left) {
  const accessor = index => json.accessors[index], numbers = index => numbersOf(accessor(index), views[accessor(index).bufferView], fail), {attributes} = primitive, held = {};
  for (const [name, index] of Object.entries(attributes)) {
    const set = /^(JOINTS|WEIGHTS)_\d+$/.exec(name);
    if (set) (held[set[1]] ??= []).push([name, numbers(index)]);
    else if (['POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0'].includes(name)) held[name] = {values: numbers(index), size: ELEMENTS[accessor(index).type]};
    else if (!left.has(name)) fail(`${name} does not follow an edit: leave it out with {leave: ['${name}']}`);
  }
  const {count} = accessor(attributes.POSITION), sets = (held.JOINTS ?? []).map(([name, joints]) => [joints, held.WEIGHTS?.find(([other]) => other === name.replace('JOINTS', 'WEIGHTS'))?.[1] ?? fail(name + ' without its weights')]);
  let corners = Array.from({length: count}, (_, k) => k);
  if (primitive.indices !== undefined) {
    const {bufferView, byteOffset = 0, componentType, count: length} = accessor(primitive.indices), {data} = views[bufferView], view = new DataView(data.buffer, data.byteOffset + byteOffset), size = {[BYTE]: 1, [SHORT]: 2, [INT]: 4}[componentType];
    corners = Array.from({length}, (_, k) => size === 1 ? view.getUint8(k) : size === 2 ? view.getUint16(2 * k, true) : view.getUint32(4 * k, true));
  }
  return {
    count, corners, positions: held.POSITION.values, normals: held.NORMAL?.values, uvs: left.has('TEXCOORD_0') ? undefined : held.TEXCOORD_0?.values,
    colors: left.has('COLOR_0') ? undefined : held.COLOR_0, shapes: new Map(names.map((name, k) => [name, numbers(primitive.targets[k].POSITION)])),
    /** The bones of a vertex, each once, in the order of its file, and what each weighs. */
    bones(vertex) {
      const found = new Map();
      for (const [joints, weights] of sets) for (let k = 4 * vertex; k < 4 * vertex + 4; k++) {
        if (weights[k] < 0) fail('a bone that weighs less than nothing');
        if (weights[k] > 0) found.set(joints[k], (found.get(joints[k]) ?? 0) + weights[k]);
      }
      return found;
    },
  };
}

/**
 * The parts of a body as one surface. Vertices that a file has twice, for a seam of its texture, a sharp edge or another material,
 * are one point if they stand at one place and are moved alike, and if their faces go on from one to the other: an edge has two
 * faces at the most, the two that look most alike where there are more.
 */
function weld(parts, bones) {
  const places = new Map(), at = [], faces = [], named = [...new Set(parts.flatMap(({shapes}) => [...shapes.keys()]))];
  let flat = 0;
  for (const [slot, part] of parts.entries()) {
    const placed = Array.from({length: part.count}, (_, vertex) => {
      const position = three(part.positions, vertex).map(zero), weights = part.bones(vertex);
      const moved = named.map(name => part.shapes.has(name) ? three(part.shapes.get(name), vertex).map(zero) : [0, 0, 0]);
      const key = [position, [...weights].sort(([a], [b]) => a - b), moved].join('/');
      if (!places.has(key)) { places.set(key, at.length); at.push({position, weights, moved}); }
      return places.get(key);
    });
    for (let k = 0; k < part.corners.length; k += 3) {
      const vertices = part.corners.slice(k, k + 3), here = vertices.map(vertex => placed[vertex]), [a, b, c] = here.map(place => at[place].position), way = cross(minus(b, a), minus(c, a));
      // A triangle without a surface shows nothing, and the editor has none.
      if (new Set(here).size < 3 || !way.some(Boolean)) { flat++; continue; }
      faces.push({slot, vertices, places: here, way: unit(way)});
    }
  }
  const {root, join} = groupsOf(3 * faces.length), edges = new Map(), sharp = [], normal = (face, k) => { const {normals} = parts[face.slot]; return normals ? three(normals, face.vertices[k]) : null; };
  for (const [f, face] of faces.entries()) for (let k = 0; k < 3; k++) {
    const [a, b] = [face.places[k], face.places[(k + 1) % 3]], key = Math.min(a, b) * at.length + Math.max(a, b);
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push({f, k, forth: a < b});
  }
  const alike = (one, other) => {
    const [f, g] = [faces[one.f], faces[other.f]], [i, j] = [one.k, other.k], ends = [[i, (j + 1) % 3], [(i + 1) % 3, j]];
    const same = f.slot === g.slot && ends.every(([p, q]) => f.vertices[p] === g.vertices[q]);
    return (same ? 8 : 0) + ends.reduce((sum, [p, q]) => { const [n, m] = [normal(f, p), normal(g, q)]; return sum + (n && m ? dot(n, m) : 0); }, 0) + dot(f.way, g.way);
  };
  for (const sides of edges.values()) {
    const pairs = [];
    for (const one of sides) for (const other of sides) if (one.forth && !other.forth) pairs.push([one, other]);
    if (pairs.length > 1) pairs.sort((x, y) => alike(...y) - alike(...x));
    const taken = new Set();
    for (const [one, other] of pairs) {
      if (taken.has(one) || taken.has(other)) continue;
      taken.add(one).add(other);
      const [f, g] = [faces[one.f], faces[other.f]], ends = [[one.k, (other.k + 1) % 3], [(one.k + 1) % 3, other.k]];
      for (const [p, q] of ends) join(3 * one.f + p, 3 * other.f + q);
      if (ends.some(([p, q]) => { const [n, m] = [normal(f, p), normal(g, q)]; return n && m && dot(n, m) < SMOOTH; })) sharp.push([3 * one.f + one.k, 3 * one.f + (one.k + 1) % 3]);
    }
  }
  const points = [], numbered = new Map(), colors = parts.some(part => part.colors) ? [] : undefined;
  const point = (face, f, k) => {
    const fan = root(3 * f + k);
    if (!numbered.has(fan)) { numbered.set(fan, points.length); points.push(at[face.places[k]]); }
    return numbered.get(fan);
  };
  const made = faces.map((face, f) => {
    const part = parts[face.slot], vertices = [0, 1, 2].map(k => point(face, f, k));
    if (part.colors) for (const [k, vertex] of face.vertices.entries()) {
      const {values, size} = part.colors, color = [0, 1, 2, 3].map(c => c < size ? values[size * vertex + c] : 1), known = colors[vertices[k]];
      if (known && known.some((v, c) => v !== color[c])) fail("COLOR_0 changes across an edge, and a point of the editor has one colour: give each colour a material, or leave them out with {leave: ['COLOR_0']}");
      colors[vertices[k]] = color;
    }
    return {vertices, ...(part.uvs && {uv: face.vertices.map(vertex => [part.uvs[2 * vertex], part.uvs[2 * vertex + 1]])}), material: face.slot};
  });
  if (colors) for (let k = 0; k < points.length; k++) colors[k] ??= [1, 1, 1, 1];
  const used = [...new Set(points.flatMap(({weights}) => [...weights.keys()]))].sort((a, b) => a - b);
  return {
    flat, normals: faces.map(face => [0, 1, 2].map(k => normal(face, k))), influences: points.map(({weights}) => weights),
    mesh: {
      positions: points.map(({position}) => position), faces: made, ...(colors && {colors}),
      ...(used.length && {groups: Object.fromEntries(used.map(joint => [bones[joint], points.map(({weights}) => weights.get(joint) ?? 0)]))}),
      ...(named.length && {shapes: Object.fromEntries(named.map((name, k) => [name, points.map(({moved}) => moved[k])]))}),
    },
    creases: sharp.map(([p, q]) => [p, q].map(corner => numbered.get(root(corner)))),
  };
}

const number = x => Number.isFinite(x) && Number.isFinite(Math.fround(x)), tuple = (value, size) => Array.isArray(value) && value.length === size && value.every(number);
/** The document of a body, whether the editor gave it or it was made by hand: triangles, and the edges that stay sharp. */
function admit(given, name) {
  const {mesh = given, creases} = plain(given) ? given : fail(`${name}: not a mesh document`), {positions, faces, colors, groups = {}, shapes = {}} = plain(mesh) ? mesh : fail(`${name}: not a mesh document`), edges = creases ?? mesh.sharp_edges ?? [];
  const list = (values, size) => Array.isArray(values) && values.length === positions.length && values.every(value => size === 0 ? number(value) : tuple(value, size)), point = v => Number.isInteger(v) && v >= 0 && v < positions.length;
  if (!Array.isArray(positions) || positions.length < 3 || !list(positions, 3)) fail(`${name}: positions are three finite numbers a point`);
  if (!Array.isArray(faces) || !faces.length) fail(`${name}: no face is left`);
  for (const face of faces) {
    if (!plain(face)) fail(`${name}: a face that is none`);
    const {vertices, uv, material = 0} = face;
    if (!Array.isArray(vertices) || vertices.length !== 3) fail(`${name}: a face that is no triangle: run {op: "triangulate"} first`);
    if (!vertices.every(point) || new Set(vertices).size !== 3) fail(`${name}: a face of points that are not there, or that are one`);
    if (uv !== undefined && !(Array.isArray(uv) && uv.length === 3 && uv.every(pair => tuple(pair, 2)))) fail(`${name}: texture coordinates are two numbers a corner`);
    if (!Number.isInteger(material) || material < 0) fail(`${name}: a part is told by its number`);
  }
  if (colors !== undefined && !list(colors, 4)) fail(`${name}: colours are four numbers a point`);
  if (!plain(groups) || !Object.values(groups).every(group => list(group, 0))) fail(`${name}: a group is one weight a point`);
  if (!plain(shapes) || !Object.values(shapes).every(shape => list(shape, 3))) fail(`${name}: a shape is three numbers a point`);
  if (!Array.isArray(edges) || !edges.every(edge => Array.isArray(edge) && point(edge[0]) && point(edge[1]))) fail(`${name}: an edge that stays sharp is two points`);
  return {positions, faces, colors, groups, shapes, creases: edges.map(([a, b]) => [a, b])};
}

/**
 * Which bones each point goes with: the four that weigh the most, which then weigh one together. A point that has what it had is
 * told as it was. `leftOut` is the most that a point lost to the others, as a share of all.
 */
function bind(groups, bones, count, before) {
  const known = Object.entries(groups).map(([name, weights]) => { const joint = bones.indexOf(name); return joint < 0 ? fail('no bone is called ' + name) : [joint, weights]; }).sort(([a], [b]) => a - b);
  const joints = new Uint8Array(4 * count), weights = new Float32Array(4 * count);
  let leftOut = 0;
  for (let point = 0; point < count; point++) {
    const held = before?.[point];
    let found = [];
    for (const [joint, of] of known) { if (of[point] < 0) fail('a bone that weighs less than nothing'); if (of[point] > 0) found.push([joint, of[point]]); }
    if (!found.length) fail(`point ${point} goes with no bone`);
    const all = found.reduce((sum, [, w]) => sum + w, 0);
    if (held && held.size <= MOST_BONES && held.size === found.length && found.every(([joint, w]) => held.get(joint) === w)) found = [...held];
    else found.sort(([i, v], [j, w]) => w - v || i - j);
    found = found.slice(0, MOST_BONES);
    const sum = found.reduce((total, [, w]) => total + w, 0), whole = Math.abs(sum - 1) <= 1e-6 ? 1 : sum;
    leftOut = Math.max(leftOut, (all - sum) / all);
    found.forEach(([joint, w], k) => { joints[4 * point + k] = joint; weights[4 * point + k] = w / whole; });
  }
  return {joints, weights, leftOut};
}

/** What turns the unit `from` into the unit `to`, done to `v`, by the shortest way. */
function turned(v, from, to) {
  const c = dot(from, to), axis = cross(from, to);
  if (c < -.9999) return v.map((x, k) => 2 * dot(v, to) * to[k] - x);
  const by = cross(axis, v), again = cross(axis, by);
  return v.map((x, k) => x + by[k] + again[k] / (1 + c));
}
/** How each corner of each face is lit: smooth all over but across the creases, larger faces weighing more. */
function smooth({positions, faces, creases}) {
  const {root, join} = groupsOf(3 * faces.length), key = (a, b) => Math.min(a, b) * positions.length + Math.max(a, b), sharp = new Set(creases.map(([a, b]) => key(a, b))), first = new Map(), sums = new Float64Array(9 * faces.length);
  faces.forEach(({vertices}, f) => {
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3, edge = key(vertices[k], vertices[j]), other = first.get(edge);
      if (other === undefined) first.set(edge, [3 * f + k, 3 * f + j, vertices[k]]);
      else if (other === null || other[2] === vertices[k]) fail('an edge of more than two faces, or of two that do not go on');
      else { if (!sharp.has(edge)) { join(other[0], 3 * f + j); join(other[1], 3 * f + k); } first.set(edge, null); }
    }
  });
  faces.forEach(({vertices}, f) => {
    const [a, b, c] = vertices.map(v => positions[v]), way = cross(minus(b, a), minus(c, a));
    for (let k = 0; k < 3; k++) { const at = 3 * root(3 * f + k); for (let x = 0; x < 3; x++) sums[at + x] += way[x]; }
  });
  return faces.map((_, f) => [0, 1, 2].map(k => unit(three(sums, root(3 * f + k))) ?? fail('faces that cancel one another around a point')));
}
/**
 * The same, or that of the file where the surface is as it was: what an author made of a corner turns with it when it is moved, and
 * is kept to the bit when it is not.
 */
function lit(document, before) {
  const now = smooth(document), old = before?.mesh, edges = list => JSON.stringify(list.map(([a, b]) => Math.min(a, b) + '-' + Math.max(a, b)).sort());
  const known = old && old.positions.length === document.positions.length && old.faces.length === document.faces.length && document.faces.every(({vertices}, f) => vertices.every((v, k) => v === old.faces[f].vertices[k])) && edges(before.creases) === edges(document.creases);
  if (!known) return now;
  const then = smooth({...document, positions: old.positions});
  return now.map((corners, f) => corners.map((way, k) => { const own = before.normals[f][k], was = then[f][k]; return own === null ? way : way.every((x, a) => x === was[a]) ? own : unit(turned(own, was, way)) ?? way; }));
}

/** The numbers that a document of points and faces needs in the file, added to its `views` and `accessors`. */
function writer(views, accessors) {
  return (values, type, componentType, target, bounds) => {
    const size = type === 'MAT4' ? 16 : ELEMENTS[type], data = new Uint8Array(values.buffer, values.byteOffset, values.byteLength), limits = {};
    if (bounds) for (const [name, pick] of [['min', Math.min], ['max', Math.max]]) limits[name] = Array.from({length: size}, (_, k) => { let best = values[k]; for (let i = k; i < values.length; i += size) best = pick(best, values[i]); return best; });
    views.push({data, target});
    accessors.push({bufferView: views.length - 1, componentType, count: values.length / size, type, ...limits});
    return accessors.length - 1;
  };
}

/** Puts documents in the place of bodies, and writes what the file is then. */
function put(json, views, accessors, bodies, given) {
  const [allViews, allAccessors] = [[...views], [...accessors]], add = writer(allViews, allAccessors), meshes = json.meshes.map(mesh => ({...mesh, primitives: [...mesh.primitives]})), report = {triangles: 0, vertices: 0, weightLeftOut: 0};
  for (const [name, document] of Object.entries(given)) {
    const body = bodies.get(name) ?? fail('no body is called ' + name), {parts, bones, before} = body, admitted = admit(document, name), {positions, faces, colors, groups, shapes} = admitted;
    const normals = lit(admitted, before), bound = bones && bind(groups, bones, positions.length, before?.mesh.positions.length === positions.length ? before.influences : null), slots = parts.map(() => []);
    if (!bones && Object.keys(groups).length) fail(`${name} has no skeleton: its points go with no bone`);
    for (const shape of Object.keys(shapes)) if (!parts.some(part => part.names.includes(shape))) fail(`${name}: no shape is called ${shape}`);
    faces.forEach((face, f) => (slots[face.material ?? 0] ?? fail(`${name}: no part has the number ${face.material}`)).push(f));
    // A shape that a mesh of this body does not have moves none of its points, and so none of those that others share with it.
    const still = new Map();
    for (const [slot, {names}] of parts.entries()) for (const shape of Object.keys(shapes)) if (!names.includes(shape)) for (const f of slots[slot]) for (const v of faces[f].vertices) (still.get(shape) ?? still.set(shape, new Set()).get(shape)).add(v);
    for (const [slot, {mesh, primitive, names, bare}] of parts.entries()) {
      if (!slots[slot].length) fail(`${name}: no face is left of its part ${slot}`);
      const known = new Map(), vertices = [], indices = [], textured = faces[slots[slot][0]].uv !== undefined;
      for (const f of slots[slot]) {
        const {vertices: corners, uv} = faces[f];
        if ((uv !== undefined) !== textured) fail(`${name}: texture coordinates are for all of a part or for none`);
        const [a, b, c] = corners.map(v => positions[v].map(Math.fround));
        if (!cross(minus(b, a), minus(c, a)).some(Boolean)) fail(`${name}: a triangle that is too thin for a file`);
        corners.forEach((v, k) => {
          const normal = bare ? null : normals[f][k].map(Math.fround), tex = uv?.[k].map(Math.fround), key = [v, tex, normal].join('/');
          if (!known.has(key)) { known.set(key, vertices.length); vertices.push({v, tex, normal}); }
          indices.push(known.get(key));
        });
      }
      const floats = (size, of) => { const out = new Float32Array(size * vertices.length); vertices.forEach((vertex, k) => { const values = of(vertex); for (let c = 0; c < size; c++) out[size * k + c] = values[c] + 0; }); return out; };
      const attributes = {POSITION: add(floats(3, ({v}) => positions[v]), 'VEC3', FLOAT, POINTS, true)};
      if (!bare) attributes.NORMAL = add(floats(3, ({normal}) => normal), 'VEC3', FLOAT, POINTS);
      if (textured) attributes.TEXCOORD_0 = add(floats(2, ({tex}) => tex), 'VEC2', FLOAT, POINTS);
      if (colors && (before ? parts[slot].colored : true)) attributes.COLOR_0 = add(floats(4, ({v}) => colors[v]), 'VEC4', FLOAT, POINTS);
      if (bound) {
        const joints = new Uint8Array(4 * vertices.length);
        vertices.forEach(({v}, k) => joints.set(bound.joints.subarray(4 * v, 4 * v + 4), 4 * k));
        attributes.JOINTS_0 = add(joints, 'VEC4', BYTE, POINTS); attributes.WEIGHTS_0 = add(floats(4, ({v}) => bound.weights.subarray(4 * v, 4 * v + 4)), 'VEC4', FLOAT, POINTS);
        report.weightLeftOut = Math.max(report.weightLeftOut, bound.leftOut);
      }
      const {attributes: _, targets: __, indices: ___, mode: ____, ...rest} = meshes[mesh].primitives[primitive], at = add(vertices.length > 65535 ? Uint32Array.from(indices) : Uint16Array.from(indices), 'SCALAR', vertices.length > 65535 ? INT : SHORT, INDICES);
      meshes[mesh].primitives[primitive] = {attributes, indices: at, mode: 4, ...rest, ...(names.length && {targets: names.map(shape => ({POSITION: add(floats(3, ({v}) => shapes[shape] && !still.get(shape)?.has(v) ? shapes[shape][v] : [0, 0, 0]), 'VEC3', FLOAT, POINTS, true)}))})};
      report.triangles += slots[slot].length; report.vertices += vertices.length;
    }
  }
  const {document, binary} = gatherGlb({...json, meshes}, allViews, allAccessors, fail), bytes = writeGlb(document, binary);
  // What the catalogue would refuse is refused here, before it is handed to anyone.
  inspectLocalGlb(bytes, {}, POSITION_MORPH_PROFILE);
  return {bytes, report};
}

/** What moves a figure, and its surface as documents that are given back by `with`. */
function figureOf(json, views, bodies) {
  const names = namesOf(json.nodes);
  return {
    /** Each surface that the editor takes as one: all that one skeleton moves together, and each mesh that goes with a node alone. */
    bodies: [...bodies].map(([name, {bones, parts, before}]) => ({name, ...structuredClone({mesh: before.mesh, creases: before.creases, bones: bones ?? [], shapes: [...new Set(parts.flatMap(({names}) => names))], parts: parts.map(({material}) => material), flat: before.flat})})),
    joints: [...new Set((json.skins ?? []).flatMap(({joints}) => joints))].map(joint => names[joint]),
    clips: (json.animations ?? []).map(({name}) => name),
    /**
     * The same figure with other surfaces: `{name of a body: document}`, as the editor gives them back. Everything else is as it
     * was, byte for byte: nodes, bones at rest, clips, materials and pictures. `report.weightLeftOut` is the most that a point
     * lost by going with no more than four bones.
     */
    with: given => put(json, views, json.accessors, bodies, plain(given) ? given : fail('expected documents by the names of their bodies')),
  };
}

/**
 * Takes a figure of the catalogue's profile apart. What does not follow an edit is refused by name, and left out if `leave` has it:
 * tangents, a second set of texture coordinates, or colours that change across an edge.
 */
export function openFigure(bytes, {leave = []} = {}) {
  if (!Array.isArray(leave) || leave.some(name => typeof name !== 'string')) fail('leave is a list of attributes');
  inspectLocalGlb(bytes, {}, POSITION_MORPH_PROFILE);
  const {json, binary} = readGlb(bytes, fail), left = new Set(leave), called = namesOf(json.nodes), bodies = new Map(), worn = new Map();
  const views = json.bufferViews.map(({byteOffset = 0, byteLength, byteStride: stride, target}) => ({data: binary.subarray(byteOffset, byteOffset + byteLength), stride, target}));
  for (const [index, {mesh, skin}] of json.nodes.entries()) {
    if (mesh === undefined) continue;
    const key = skin === undefined ? 'mesh ' + mesh : 'skin ' + skin;
    if (worn.has(mesh) && worn.get(mesh) !== key) fail('a mesh that two skeletons move, or one here and none there');
    if (worn.has(mesh)) continue;
    worn.set(mesh, key);
    const body = [...bodies.values()].find(other => other.key === key) ?? bodies.set(called[index], {key, bones: skin === undefined ? null : json.skins[skin].joints.map(joint => called[joint]), parts: []}).get(called[index]);
    json.meshes[mesh].primitives.forEach((primitive, k) => body.parts.push({mesh, primitive: k, material: primitive.material ?? null, names: primitive.targets ? json.meshes[mesh].extras.targetNames : []}));
  }
  for (const body of bodies.values()) {
    const read = body.parts.map(({mesh, primitive, names}) => readPart(json, views, json.meshes[mesh].primitives[primitive], names, left));
    body.parts.forEach((part, k) => { part.bare = !read[k].normals; part.colored = read[k].colors !== undefined; });
    body.before = weld(read, body.bones ?? []);
  }
  return figureOf(json, views, bodies);
}

const flatten = list => Float32Array.from(list.flat());
/** The matrix of a rest pose, by columns, and what undoes a chain of them. */
const matrixOf = ({rotation: [x, y, z, w] = [0, 0, 0, 1], position = [0, 0, 0], scale = [1, 1, 1]} = {}) => {
  const n = 2 / (x * x + y * y + z * z + w * w), turn = [[1 - n * (y * y + z * z), n * (x * y + z * w), n * (x * z - y * w)], [n * (x * y - z * w), 1 - n * (x * x + z * z), n * (y * z + x * w)], [n * (x * z + y * w), n * (y * z - x * w), 1 - n * (x * x + y * y)]];
  return [...turn.map((axis, k) => axis.map(v => v * scale[k])), position];
};
const times = (a, b) => b.map((column, c) => [0, 1, 2].map(k => a[0][k] * column[0] + a[1][k] * column[1] + a[2][k] * column[2] + (c === 3 ? a[3][k] : 0)));
function undone([x, y, z, p]) {
  const rows = [cross(y, z), cross(z, x), cross(x, y)], size = dot(x, rows[0]);
  if (!(Math.abs(size) > 1e-18)) fail('a bone that has no size');
  const inverse = [0, 1, 2].map(c => rows.map(row => row[c] / size));
  return [...inverse, [0, 1, 2].map(k => -(inverse[0][k] * p[0] + inverse[1][k] * p[1] + inverse[2][k] * p[2]))];
}

/**
 * A figure from a surface, a rig and clips, in the words of the pose graph: `rig` is `{bones: [{name, parent?, rest}]}`, parents
 * first; each clip is `{length, loop, keys: [{tick, pose, morphs}]}`, whose last pose is held until its length. The points of
 * `mesh` go with the bones that its `groups` name, and stand where they are when these rest; its `shapes` are the morph targets.
 * `materials` has those of glTF, one for each number that a face may have.
 */
export function cookFigureGlb(body, options = {}) {
  const {mesh, creases = []} = plain(body) ? body : fail('expected {mesh, creases}'), {rig, clips = {}, ticksPerSecond = 60, materials: given = [], name = 'figure'} = plain(options) ? options : fail('expected options');
  const known = readRig(rig, 'rig'), {bones} = rig, shapes = plain(mesh?.shapes) ? Object.keys(mesh.shapes) : [];
  // As many parts as its faces tell of. What is wrong with these is said when they are read.
  const slots = (Array.isArray(mesh?.faces) ? mesh.faces : []).reduce((most, face) => Number.isInteger(face?.material) ? Math.max(most, face.material) : most, 0) + 1;
  if (slots > MOST_PARTS) fail(`a figure has ${MOST_PARTS} parts at the most`);
  if (typeof name !== 'string' || !name || known.has(name)) fail('the figure has a name that none of its bones has');
  if (!plain(clips)) fail('clips go by their names');
  const materials = detached(given, 'materials');
  if (!Array.isArray(materials) || !materials.every(material => material === undefined || plain(material))) fail('materials are those of glTF, in a list');
  if (!shapes.every(isAssetId)) fail('a shape has a name of lower-case letters, digits, dots and dashes');
  if (!Number.isInteger(ticksPerSecond) || ticksPerSecond < 1 || ticksPerSecond > 1000) fail('ticks per second');
  const rank = new Map(bones.map((bone, k) => [bone.name, k])), worlds = [], views = [], accessors = [], add = writer(views, accessors);
  const nodes = bones.map(({name: called, parent, rest}, k) => {
    const local = matrixOf(known.get(called).rest); worlds.push(parent === undefined ? local : times(worlds[rank.get(parent)], local));
    const children = bones.flatMap((bone, j) => bone.parent === called ? [j] : []);
    return {name: called, ...(rest?.position && {translation: [...rest.position]}), ...(rest?.rotation && {rotation: [...rest.rotation]}), ...(rest?.scale && {scale: [...rest.scale]}), ...(children.length && {children})};
  });
  const roots = bones.flatMap(({parent}, k) => parent === undefined ? [k] : []), skinned = nodes.length;
  nodes.push({name, mesh: 0, skin: 0});
  const animations = Object.entries(clips).map(([called, clip]) => {
    const {length, keys} = readClip(clip, 'clips.' + called, known);
    // A clip of a file ends with its last key.
    if (keys.at(-1).tick < length) keys.push({...keys.at(-1), tick: length});
    const input = add(Float32Array.from(keys, ({tick}) => tick / ticksPerSecond), 'SCALAR', FLOAT, undefined, true), channels = [], samplers = [];
    const track = (node, path, type, values) => { channels.push({sampler: samplers.length, target: {node, path}}); samplers.push({input, output: add(values, type, FLOAT), interpolation: 'LINEAR'}); };
    for (const [bone, {rotation, position, scale}] of Object.entries(keys[0].pose)) {
      const node = rank.get(bone);
      for (const [path, type, field, first] of [['rotation', 'VEC4', 'rotation', rotation], ['translation', 'VEC3', 'position', position], ['scale', 'VEC3', 'scale', scale]]) if (first) track(node, path, type, flatten(keys.map(({pose}) => pose[bone][field])));
    }
    const weighed = Object.keys(keys[0].morphs);
    for (const shape of weighed) if (!shapes.includes(shape)) fail(`${called} weighs ${shape}, which is no shape`);
    if (weighed.length) track(skinned, 'weights', 'SCALAR', flatten(keys.map(({morphs}) => shapes.map(shape => morphs[shape] ?? 0))));
    return {name: called, channels, samplers};
  });
  const bind = add(flatten(worlds.flatMap(world => undone(world).map((column, c) => [...column, c === 3 ? 1 : 0]))), 'MAT4', FLOAT);
  const json = {
    asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [...roots, skinned]}], nodes,
    meshes: [{primitives: Array.from({length: slots}, (_, material) => ({attributes: {}, material})), ...(shapes.length && {weights: shapes.map(() => 0), extras: {targetNames: shapes}})}],
    materials: Array.from({length: slots}, (_, slot) => materials[slot] ?? {name: 'slot-' + slot, pbrMetallicRoughness: {metallicFactor: 0, roughnessFactor: 1}}),
    skins: [{joints: bones.map((_, k) => k), skeleton: roots[0], inverseBindMatrices: bind}], ...(animations.length && {animations}),
  };
  const parts = json.meshes[0].primitives.map((_, primitive) => ({mesh: 0, primitive, names: shapes}));
  return put(json, views, accessors, new Map([[name, {parts, bones: bones.map(bone => bone.name), before: null}]]), {[name]: {mesh, creases}});
}
