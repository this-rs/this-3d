// A document written where `rays-shader.js` reads it: its solids and the tree over them, what its materials say, its lamps,
// and the triangles of its meshes. All of it is read from what Three has of the document at that moment, so that what a host
// moves, paints or lights otherwise is so for a ray too. crates/optics/src/gpu.rs writes the same from the document alone.
import {ClampToEdgeWrapping, DataArrayTexture, Matrix4, NearestFilter, RGBAFormat, UnsignedByteType, Vector3} from 'three';
import {TEXTURE_SIZE, proceduralPixels} from './procedural-texture.js';
import {writeLayers} from './rays-layers.js';
import {sheet, tree} from './rays-sheet.js';
import {meshesOf} from './scene-assets.js';
import {TEXTURE_SLOTS} from './scene-material.js';

const KINDS = {sphere: 0, box: 1, plane: 2, quad: 2, cylinder: 3, capsule: 4, arrow: 5}, SHEET = 2, CAPSULE = 4, ARROW = 5, MESH = 6, HEAD = 2.6, NECK = .34;
const CASTS = 1, RECEIVES = 2, BOTH = 4, UPRIGHT = 8, GLASS = 16, HOLED = 32;
const FADES = 1, HOLES = 2, PAINTED = 4, ACROSS = 8, CHARTED = 16;
/** Texels of a triangle, of a solid, of a matter and of a lamp. */
const PIECE = 9, SOLID = 7, MATTER = 8, LAMP = 4;
const fail = message => { throw new TypeError('rays: ' + message); };

/** The triangles of a geometry in the frame where it is one high: where its tree starts, its middle, half its size, and how much it holds. */
function pieces(out, geometry) {
  const {position, normal, uv, color} = geometry.attributes, index = geometry.index?.array, count = (index ? index.length : position.count) / 3 | 0;
  if (!normal) fail('a mesh has no normals');
  const get = (attribute, i, c) => attribute.getComponent(i, c), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.count; i++) for (let c = 0; c < 3; c++) { const v = get(position, i, c); low[c] = Math.min(low[c], v); high[c] = Math.max(high[c], v); }
  const middle = low.map((v, c) => (v + high[c]) / 2), half = low.map((v, c) => Math.max(1e-3, (high[c] - v) / 2)), corner = k => index ? index[k] : k, unit = i => [0, 1, 2].map(c => (get(position, i, c) - middle[c]) / half[c]);
  const kept = [], lows = [], highs = [];
  let volume = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [0, 1, 2].map(k => unit(corner(3 * t + k))), e = b.map((v, k) => v - a[k]), f = c.map((v, k) => v - a[k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    if (!(n[0] * n[0] + n[1] * n[1] + n[2] * n[2] > 0)) continue;
    volume += (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
    kept.push(t);
    for (let k = 0; k < 3; k++) { lows.push(Math.min(a[k], b[k], c[k])); highs.push(Math.max(a[k], b[k], c[k])); }
  }
  const root = tree(out, Float32Array.from(lows), Float32Array.from(highs), 4, items => {
    const first = out.take(PIECE * items.length);
    items.forEach((item, k) => {
      const corners = [0, 1, 2].map(e => corner(3 * kept[item] + e)), wraps = corners.flatMap(i => uv ? [get(uv, i, 0), get(uv, i, 1)] : [0, 0]), at = first + PIECE * k;
      corners.forEach((i, e) => {
        out.put(at + e, ...unit(i), wraps[e]);
        // A normal is a covector: it goes to that frame by the scale that the points come back by.
        out.put(at + 3 + e, ...half.map((wide, c) => get(normal, i, c) * wide), wraps[3 + e]);
        out.put(at + 6 + e, ...[0, 1, 2].map(c => color ? get(color, i, c) : 1), 0);
      });
    });
    return first;
  });
  return {root, middle, half, volume};
}

/** Whether a ray can meet a mesh of an asset: it stays as it is, and it wears a material of the document, or one that has no picture. */
const met = (mesh, said) => !mesh.isSkinnedMesh && !Object.keys(mesh.geometry.morphAttributes).length && mesh.geometry.attributes.normal && mesh.material.isMeshStandardMaterial &&
  (said || !Object.values(mesh.material).some(value => value?.isTexture));

/** Half the size of a primitive, by its defaults: its frame is one high each way. */
function own({kind, radius, width = 1, height = 1, depth = 1, halfHeight = .5, length = 1}) {
  const r = radius ?? .5;
  if (kind === 'sphere') return [r, r, r];
  if (kind === 'box') return [width / 2, height / 2, depth / 2];
  if (kind === 'plane') return [width / 2, 1, depth / 2];
  if (kind === 'quad') return [width / 2, 1, height / 2];
  if (kind === 'cylinder') return [r, height / 2, r];
  if (kind === 'capsule') return [r, halfHeight + r, r];
  const wide = (radius ?? length * .035) * HEAD;
  return [wide, length / 2, wide];
}
/** How much a solid one high holds: the smallest of those that hold a point is the one it is in. */
const holds = (shape, cap) => shape === CAPSULE ? 2 * Math.PI * (1 - cap / 3) : [4 * Math.PI / 3, 8, 0, 2 * Math.PI, 0, Math.PI * ((1 + NECK) / (HEAD * HEAD) + (1 - NECK) / 3)][shape];

const light = (color, power = 1) => [color.r * power, color.g * power, color.b * power], place = new Vector3(), toward = new Vector3();
/** The lamps that light a scene of Three's, four texels each: its kind and its shadow, where it is, its light, where it looks. */
function lampsOf(scene, gathers) {
  const lamps = [], where = object => new Vector3().setFromMatrixPosition(object.matrixWorld);
  scene.traverseVisible(o => {
    if (!o.isLight) return;
    const power = o.color && light(o.color, o.intensity), none = [0, 0, 0, 0];
    if (o.isAmbientLight) lamps.push([none, none, [...power, 0], none]);
    else if (o.isHemisphereLight) lamps.push([[4, 0, 0, 0], none, [...power, 0], [...light(o.groundColor, o.intensity), 0]]);
    else if (o.isPointLight) lamps.push([[2, 0, 0, 0], [...where(o), o.distance], [...power, o.decay], none]);
    else if (o.isDirectionalLight || o.isSpotLight) {
      place.copy(where(o)); toward.copy(place).sub(where(o.target)).normalize();
      // Where it casts shadows, and how wide their edge is.
      if (o.isDirectionalLight) lamps.push([[1, o.castShadow ? 1 : 0, o.castShadow && gathers ? 1 : 0, 0], [...toward, 0], [...power, 0], o.castShadow && !gathers ? [o.shadow.camera.right, o.userData.soft ?? 0, 0, 0] : none]);
      else lamps.push([[3, 0, 0, Math.cos(o.angle * (1 - o.penumbra))], [...place, o.distance], [...power, o.decay], [...toward.negate(), Math.cos(o.angle)]]);
    } else fail(`a ${o.type} lights nothing that a ray meets`);
  });
  return lamps;
}

/**
 * `source` is an admitted document, `objects` the meshes that Three has of its nodes by their IDs, and `scene` where they and
 * their lamps are. Its places in the world are up to date. `gathers` is whether its clear bodies gather the light of the lamp
 * that casts shadows (`caustics.js`), and `effects` what they go through before a surface (`scene-effects.js`). `set` are the
 * uniforms of `rays-shader.js` that say all this, and `update()` writes it again if anything has changed, and tells what the
 * shader has to be compiled for.
 */
export function createRays(source, objects, scene, {gathers = false, effects = null} = {}) {
  const moving = sheet(), still = sheet(), documents = new Map((source.materials ?? []).map(m => [m.id, m])), definitions = new Map((source.textures ?? []).map(t => [t.id, t.procedural]));
  // The textures, a layer for each use of one.
  const layers = [], layer = new Map(), pattern = (m, slot) => {
    if (m?.[slot] === undefined) return -1;
    const usage = TEXTURE_SLOTS[slot][1], definition = definitions.get(m[slot]), key = usage + JSON.stringify(definition);
    if (!layer.has(key)) { layer.set(key, layers.length); layers.push(proceduralPixels(definition, usage)); }
    return layer.get(key);
  };
  const entry = (node, visual) => {
    const document = documents.get(node.material ?? node.mesh?.material), {geometry} = visual, kind = node.primitive && KINDS[node.primitive.kind];
    return {id: node.id, visual, kind, half: node.primitive && own(node.primitive), upright: node.primitive?.kind === 'quad', geometry, version: geometry.attributes.position.version,
      slots: ['baseColorTexture', 'emissiveTexture', 'roughnessTexture', 'metallicTexture', 'normalTexture'].map(slot => pattern(document, slot)), across: document?.mapping === 'triplanar', scale: document?.mappingScale ?? 1};
  };
  // An asset may be shown by other meshes later on.
  const [bodies, assets] = [false, true].map(asset => source.nodes.filter(node => (node.asset !== undefined) === asset)), drawn = () => assets.flatMap(node => meshesOf(objects.get(node.id)).map(mesh => [node, mesh]));
  const plain = bodies.filter(node => objects.get(node.id)?.isMesh).map(node => entry(node, objects.get(node.id)));
  let shows = [], nodes = [];
  const list = () => {
    const now = drawn();
    if (nodes.length && now.length === shows.length && now.every(([, mesh], k) => mesh === shows[k][1])) return;
    shows = now;
    nodes = [...plain, ...now.filter(([node, mesh]) => met(mesh, documents.has(node.material))).map(([node, mesh]) => entry(node, mesh))].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
  list();
  const patterns = layers.length ? new DataArrayTexture(new Uint8Array(4 * TEXTURE_SIZE ** 2 * layers.length), TEXTURE_SIZE, TEXTURE_SIZE, layers.length) : null;
  if (patterns) {
    layers.forEach((bytes, k) => patterns.image.data.set(bytes, bytes.length * k));
    Object.assign(patterns, {format: RGBAFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, needsUpdate: true});
  }
  const set = {raData: {value: moving.texture}, raMeshes: {value: still.texture}, raPatterns: {value: patterns}, raFrom: {value: [0, 0, 0, 0]}, raClear: {value: 0}, raMany: {value: [0, 0, 0]}, raShade: {value: -1}, raOver: {value: [0, 0, 0, 0]}, raPlaces: {value: [0, 1, 1]}, raMoment: {value: 0}};
  // What a material says, as the shader reads it.
  const matter = (m, {id, kind, slots: [base, emissive, rough, metal, relief], across, scale}) => {
    const glass = m.transmission ?? 0, cutoff = m.alphaTest, holed = cutoff > 0 && base >= 0, textured = [base, emissive, rough, metal, relief].some(k => k >= 0);
    if (glass > 0 && kind === SHEET) fail(`node ${id} lets light through and holds nothing: a clear body is closed`);
    const keeps = m.attenuationDistance < Infinity ? light(m.attenuationColor).map(v => Math.min(1e20, -Math.log(v) / m.attenuationDistance)) : [0, 0, 0];
    // Without a texture, a surface fainter than its cutoff is not there: it lets everything by.
    const gone = !holed && cutoff > 0 && m.opacity < cutoff, opacity = gone ? 0 : m.opacity, says = (m.transparent || gone ? FADES : 0) + (holed ? HOLES : 0) + (m.vertexColors ? PAINTED : 0) + (textured ? across ? ACROSS : CHARTED : 0);
    return {glass: glass > 0, textured, flags: (m.side ? BOTH : 0) + (glass > 0 ? GLASS : 0) + (holed ? HOLED : 0),
      rows: [[...light(m.color), m.metalness ?? 0], [...(m.emissive ? light(m.emissive, m.emissiveIntensity) : [0, 0, 0]), m.roughness ?? 1], [...keeps, m.ior ?? 1.5], [glass, opacity, cutoff, says], [base, emissive, rough, metal],
        [relief, m.normalScale?.x ?? 1, scale, 0], [m.clearcoat ?? 0, m.clearcoatRoughness ?? 0, m.sheenRoughness ?? 1, 0], [...(m.sheen > 0 ? light(m.sheenColor, m.sheen) : [0, 0, 0]), 0]]};
  };
  const whole = new Matrix4(), local = new Matrix4(), back = new Matrix4(), upright = new Matrix4().makeRotationX(Math.PI / 2), size = new Vector3(), shown = visual => { for (let o = visual; o; o = o.parent) if (!o.visible) return false; return true; };
  // A primitive is what the document says for as long as its points are where they were made.
  const known = ({kind, visual, geometry, version}) => kind !== undefined && visual.geometry === geometry && geometry.attributes.position.version === version;
  let last = null, cut = null, features = '', base = 0, turns = false;
  const meshes = new Map(), firsts = new Map(), shells = new Map(), kinds = effects?.kinds ?? new Set();
  /** What effects are at this moment comes after all the rest. */
  const crossed = () => {
    if (!kinds.size) return;
    moving.cut(base);
    ({over: set.raOver.value, places: set.raPlaces.value} = writeLayers(moving, effects, object => shells.get(object), turns)); set.raMoment.value = effects.moment;
    moving.send();
  };
  return {
    set,
    /** The meshes that rays meet: those of the nodes, and of the assets that they show. */
    get visuals() { return nodes.map(node => node.visual); },
    /** The number of the solid that a mesh is, that of its first instance. */
    first: visual => firsts.get(visual) ?? -1,
    /** The names of what is to be compiled for the scene, apart by spaces. */
    update() {
      list();
      // The shell that a rim is seen on is that of the node that it is around, or of all the meshes of its asset.
      const rims = (effects?.shells ?? []).filter(({handle}) => shown(handle)).map(({handle, host, geometry}) => [handle, nodes.find(node => node.visual === host) ?? {visual: {geometry}}]);
      const here = nodes.filter(node => shown(node.visual)), lamps = lampsOf(scene, gathers), matters = new Map(), told = [];
      for (const node of here) {
        const {visual} = node, {geometry, material} = visual, {position, normal, uv, color} = geometry.attributes;
        // Two nodes of one material wear the same patterns.
        if (!matters.has(material)) { const said = matter(material, node); matters.set(material, {...said, number: matters.size}); told.push(...said.rows.flat(), said.flags); }
        told.push(visual.id, material.id, visual.castShadow ? 1 : 0, visual.receiveShadow ? 1 : 0, visual.isInstancedMesh ? visual.count : 1, visual.instanceMatrix?.version ?? 0, geometry.id, position.version, normal?.version ?? 0, uv?.version ?? 0, color?.version ?? 0, geometry.index?.version ?? 0, ...visual.matrixWorld.elements);
      }
      told.push(...lamps.flat(2), ...rims.flatMap(([rim, {visual}]) => [rim.id, visual.geometry.id, ...rim.matrixWorld.elements]), kinds.size);
      if (last?.length === told.length && last.every((value, k) => value === told[k])) { crossed(); return features; }
      last = told;
      // The triangles are cut again only when those of one have moved.
      const shapes = [...new Set([...here, ...rims.map(([, node]) => node)].filter(node => !known(node)).map(node => node.visual.geometry))], key = shapes.map(({id, index, attributes}) => [id, index?.version, ...Object.values(attributes).map(a => a.version)].join()).join(';');
      if (key !== cut) {
        cut = key; still.clear(); meshes.clear();
        for (const geometry of shapes) meshes.set(geometry, pieces(still, geometry));
        still.send();
      }
      const solids = [];
      firsts.clear(); shells.clear();
      /** The shape of a node where `whole` puts it. */
      const solid = (node, {number = 0, says = 0, glass = false} = {}) => {
        const mesh = known(node) ? null : meshes.get(node.visual.geometry), half = mesh?.half ?? node.half, middle = mesh?.middle ?? [0, 0, 0], shape = mesh ? MESH : node.kind, cap = shape === CAPSULE ? half[0] / half[1] : 0, turned = !mesh && node.upright;
        local.makeTranslation(...middle);
        // A quad is drawn as a floor that was turned up.
        if (turned) local.multiply(upright);
        local.scale(size.fromArray(half));
        const e = whole.multiply(local).elements, long = [0, 1, 2].map(c => Math.hypot(e[4 * c], e[4 * c + 1], e[4 * c + 2]));
        solids.push({shape, says: says + (turned ? UPRIGHT : 0), cap, root: mesh?.root ?? 0, long, number, middle, half, glass, place: [...e], holds: long[0] * long[1] * long[2] * (mesh?.volume ?? holds(shape, cap))});
      };
      for (const node of here) {
        const {visual} = node, {number, flags, glass} = matters.get(visual.material), says = flags + (visual.castShadow ? CASTS : 0) + (visual.receiveShadow ? RECEIVES : 0);
        firsts.set(visual, solids.length);
        for (let k = 0; k < (visual.isInstancedMesh ? visual.count : 1); k++) {
          if (visual.isInstancedMesh) { visual.getMatrixAt(k, whole); whole.premultiply(visual.matrixWorld); } else whole.copy(visual.matrixWorld);
          solid(node, {number, says, glass});
        }
      }
      // Such a shell is a shape like the others, and no solid.
      const count = solids.length;
      for (const [rim, node] of rims) { shells.set(rim, {solid: solids.length}); whole.copy(rim.matrixWorld); solid(node); }
      moving.clear();
      const low = new Float32Array(3 * solids.length), high = new Float32Array(3 * solids.length), first = moving.take(SOLID * solids.length);
      solids.forEach(({shape, says, cap, root, long, number, middle, half, place: e}, k) => {
        const b = back.fromArray(e).invert().elements, row = first + SOLID * k;
        for (let r = 0; r < 3; r++) {
          moving.put(row + r, b[r], b[4 + r], b[8 + r], e[12 + r]);
          const wide = Math.abs(e[r]) + (shape === SHEET ? 0 : Math.abs(e[4 + r])) + Math.abs(e[8 + r]);
          low[3 * k + r] = e[12 + r] - wide; high[3 * k + r] = e[12 + r] + wide;
        }
        moving.put(row + 3, shape, says, cap, root); moving.put(row + 4, ...long, number); moving.put(row + 5, ...middle, 0); moving.put(row + 6, ...half, 0);
      });
      for (const shell of shells.values()) Object.assign(shell, {from: Array.from(low.subarray(3 * shell.solid, 3 * shell.solid + 3)), to: Array.from(high.subarray(3 * shell.solid, 3 * shell.solid + 3))});
      const clear = solids.map((solid, k) => k).filter(k => solids[k].glass).sort((a, b) => solids[a].holds - solids[b].holds || a - b), listed = moving.take(Math.ceil(clear.length / 4));
      for (let k = 0; k < clear.length; k += 4) moving.put(listed + k / 4, ...[0, 1, 2, 3].map(e => clear[k + e] ?? -1));
      const rows = list => { const at = moving.take(list.length); list.forEach((row, k) => moving.put(at + k, ...row)); return at; };
      const said = rows([...matters.values()].flatMap(m => m.rows)), lit = rows(lamps.flat());
      set.raFrom.value = [first, count ? tree(moving, low.subarray(0, 3 * count), high.subarray(0, 3 * count), 1, ([item]) => item) : 0, said, lit];
      set.raClear.value = listed; set.raMany.value = [count, clear.length, lamps.length];
      // The format has one lamp that casts shadows, at most.
      set.raShade.value = lamps.findIndex(([[, shades]]) => shades > 0);
      base = moving.length;
      // A metal and a clear body send rays another way.
      turns = clear.length > 0 || [...matters.values()].some(({rows: [[, , , metal]]}) => metal > 0);
      if (kinds.size) crossed(); else moving.send();
      const has = (name, any) => any ? [name] : [];
      return features = [...has('RA_MESHES', solids.some(s => s.shape === MESH)), ...has('RA_ARROWS', solids.some(s => s.shape === ARROW)), ...has('RA_PATTERNS', [...matters.values()].some(m => m.textured)), ...has('RA_CLEAR', clear.length), ...has('RA_LAYERS', kinds.size), ...has('RA_WATERS', kinds.has('water')), ...has('RA_MISTS', kinds.has('volume')), ...has('RA_SHELLS', kinds.has('glow')), ...has('RA_SQUARES', kinds.has('particles') || kinds.has('billboards')), ...has('RA_SOFT', lamps.some(([[kind], , , [, wide]]) => kind === 1 && wide > 0))].join(' ');
    },
    dispose() { moving.texture.dispose(); still.texture.dispose(); patterns?.dispose(); },
  };
}
