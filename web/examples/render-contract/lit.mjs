// The lit reference of the render contract. Two frames of the perspective
// reference scene, matte, under an ambient and a directional light; frames of
// a second scene under a point light, a spot and a light that casts shadows,
// and with one glossy, metallic or clear material after another; one small
// scene per effect kind; and an oracle for all of them. Colour is linear RGB
// throughout.
//
// The oracle shades nothing with either renderer. It asks Three's Raycaster
// only which triangle of a box or mesh a ray meets and where; it meets a
// sphere as a sphere, not as the polyhedron Three draws. The rest is the law
// of `law.mjs`, with n the face normal of a box, the exact normal of a sphere,
// and for an inline mesh without normals the area-weighted vertex normals
// interpolated across the triangle, computed here from the document's own
// positions and indices.
import {Raycaster, Vector2, Vector3} from 'three';
import {buildSceneV2} from '../../src/scene-v2.js';
import {SMOOTHEST, arriving, matter, vector} from './law.mjs';
import {frames, nodeOrder, WIDTH, HEIGHT, DEPTH_UNIT} from './reference.mjs';

export {WIDTH, HEIGHT, DEPTH_UNIT, nodeOrder};
/** Linear colour is stored in ten-thousandths. */
export const COLOUR_UNIT = 1e-4;
const LIGHTS = [
  {kind: 'ambient', intensity: .6},
  {kind: 'directional', direction: [-.4, -.7, -.6], intensity: 2.2, color: [1, .95, .85]}];
const MATERIALS = [
  {id: 'wall', baseColor: [.8, .8, .75], roughness: 1},
  {id: 'mesh', baseColor: [.9, .3, .2], roughness: 1},
  {id: 'ball', baseColor: [.2, .5, .9], roughness: 1}];

/** The axis frame and one where the mesh has turned, the ball moved and the camera left the axis. */
export function litFrames() {
  const all = frames();
  return [0, 2].map(index => {
    const scene = structuredClone(all[index].scene);
    scene.lights = structuredClone(LIGHTS);
    scene.materials = structuredClone(MATERIALS);
    for (const node of scene.nodes) node.material = node.id.slice(2);
    return {name: 'lit-' + index, scene};
  });
}

const GREY = {baseColor: [.55, .55, .55], roughness: 1};
/** One material after another, on a slab that is turned and a ball, under all the light there is without a shadow. */
export const MATTERS = {
  satin: {baseColor: [.7, .25, .15], roughness: .5}, gloss: {baseColor: [.15, .35, .7], roughness: .25}, dense: {baseColor: [.6, .6, .3], roughness: .4, ior: 2.2},
  iron: {baseColor: [.9, .7, .4], metallic: 1, roughness: .3}, tin: {baseColor: [.8, .82, .85], metallic: 1, roughness: .6}, slag: {baseColor: [.95, .6, .5], metallic: 1, roughness: 1},
  half: {baseColor: [.3, .7, .5], metallic: .5, roughness: .45}};
/** What light does on a grey scene, then what matter does under the same light. `spread` marks a frame with an edge of light. */
export function matterFrames() {
  const scene = (lights, material = GREY, more = {}) => ({version: '2',
    camera: {kind: 'perspective', fov: 42, near: .1, far: 60, position: [.4, .5, 5], target: [0, 0, 0]},
    lights, materials: [{id: 'wall', ...GREY, ...more}, {id: 'matter', ...material}],
    nodes: [
      {id: 'a-wall', material: 'wall', position: [0, 0, -1.6], primitive: {kind: 'box', width: 9, height: 6, depth: .2}, castsShadow: true, receivesShadow: true},
      {id: 'b-slab', material: 'matter', position: [-1.05, -.1, .1], rotation: [-18, 28, 8], primitive: {kind: 'box', width: 1.5, height: 1.7, depth: .3}, castsShadow: true, receivesShadow: true},
      {id: 'c-ball', material: 'matter', position: [1.05, .1, .2], primitive: {kind: 'sphere', radius: .85}, castsShadow: true, receivesShadow: true}]});
  const even = {kind: 'ambient', intensity: .35}, sun = {kind: 'directional', direction: [.35, -.5, -1], intensity: 1.5, color: [1, .95, .85]}, lamp = {kind: 'point', position: [.2, 1.9, 2.2], intensity: 5, color: [.8, .9, 1]};
  return [
    {name: 'point', scene: scene([even, {...lamp, intensity: 14, distance: 7}])},
    {name: 'spot', scene: scene([even, {kind: 'spot', position: [-.6, 1.2, 4], direction: [.1, -.25, -1], angle: 19, penumbra: .45, intensity: 70, color: [1, .9, .7]}])},
    {name: 'shadow', scene: scene([even, {...sun, direction: [.95, -.35, -1], intensity: 2.6, castsShadow: true, shadowExtent: 4}])},
    ...Object.entries(MATTERS).map(([name, material]) => ({name, scene: scene([even, sun, lamp], material)}))];
}
/** A pane and a ball of clear glass before the same wall, for which there is no short formula: only the two renderers are compared. */
export function glassFrame() {
  const [{scene}] = matterFrames().slice(-1);
  scene.materials[1] = {id: 'matter', baseColor: [.8, .95, 1], roughness: 0, transmission: 1, ior: 1.5, thickness: .3};
  scene.lights = [{kind: 'ambient', intensity: 1.2}, {kind: 'directional', direction: [.35, -.5, -1], intensity: 1.5}];
  // Something to be seen through the glass, moved by what bends.
  scene.nodes.push({id: 'd-bar', material: 'bar', position: [0, 0, -1.45], primitive: {kind: 'box', width: .35, height: 6, depth: .1}});
  scene.materials.push({id: 'bar', baseColor: [.8, .1, .05], roughness: 1});
  return {name: 'glass', scene};
}

/** Every other kind of primitive before the wall of the reference scene, and two nodes of many instances that overlap one another. */
export function kindsFrame() {
  const [{scene}] = litFrames();
  const colours = {'a-wall': [.8, .8, .75], 'b-posts': [.85, .4, .2], 'c-tin': [.3, .6, .4], 'd-pill': [.7, .3, .6], 'e-sign': [.8, .7, .2], 'f-arrow': [.2, .5, .9], 'g-beads': [.9, .9, .9], 'h-floor': [.45, .4, .4]};
  scene.materials = Object.entries(colours).map(([id, baseColor]) => ({id: id.slice(2), baseColor, roughness: 1}));
  scene.nodes = [scene.nodes[0],
    {id: 'b-posts', position: [-2.6, .9, -1.2], rotation: [0, 12, 0], primitive: {kind: 'box', width: .45, height: 2, depth: .45},
      instances: [0, 1, 2, 3, 4, 5].map(k => ({position: [.42 * k, .12 * k, k % 2 ? .5 : 0], rotation: [0, 25 * k, 6 * k - 12], scale: [1, .6 + .1 * k, 1]}))},
    {id: 'c-tin', position: [.55, .75, -.4], rotation: [20, 0, 15], primitive: {kind: 'cylinder', radius: .42, height: 1.1}},
    {id: 'd-pill', position: [1.65, .7, 0], rotation: [0, 0, -25], primitive: {kind: 'capsule', radius: .34, halfHeight: .4}},
    {id: 'e-sign', position: [2.3, 1.9, -1.2], rotation: [0, -20, 0], primitive: {kind: 'quad', width: 1.2, height: .8}},
    {id: 'f-arrow', position: [.6, 2.05, -.6], rotation: [0, 0, -70], primitive: {kind: 'arrow', length: 1.5, radius: .09}},
    {id: 'g-beads', position: [-1.1, .35, 1.4], primitive: {kind: 'sphere', radius: .3}, instances: [0, 1, 2, 3].map(k => ({position: [.5 * k, .1 * k, -.25 * k], scale: 1 + .15 * k}))},
    {id: 'h-floor', position: [0, -.1, 0], primitive: {kind: 'plane', width: 9, depth: 7}}];
  for (const node of scene.nodes) node.material = node.id.slice(2);
  return {name: 'kinds', scene};
}
/** One enabled effect of each kind over the same small lit scene, and the seconds at which it is looked at. */
export function effectCases() {
  const base = {version: '2',
    camera: {kind: 'perspective', fov: 45, near: .1, far: 60, position: [0, 1.6, 5], target: [0, .6, 0]},
    lights: structuredClone(LIGHTS),
    materials: [{id: 'floor', baseColor: [.5, .5, .5], roughness: 1}, {id: 'ball', baseColor: [.2, .5, .9], roughness: 1}],
    nodes: [
      {id: 'ball', material: 'ball', position: [0, .6, 0], primitive: {kind: 'sphere', radius: .6}},
      {id: 'floor', material: 'floor', primitive: {kind: 'plane', width: 12, depth: 12}}]};
  const effects = [
    {id: 'sparks', kind: 'particles', position: [0, 1.4, 0], emitter: 'sphere', radius: .5, rate: 400, lifetime: 2, seed: 7, speed: [0, .2], gravity: [0, 0, 0]},
    {id: 'scorch', kind: 'decals', size: [2.5, 2.5], position: [1.6, .01, 1.2], color: '#ff2200', pattern: 'splat'},
    {id: 'wake', kind: 'trails', attach: 'ball', width: 1.2, duration: 4, color: '#ffee00'},
    {id: 'mark', kind: 'billboards', icon: 'disc', size: 1.2, position: [-1.6, 1.4, .5], color: '#00ff66'},
    {id: 'sea', kind: 'water', size: [5, 3], position: [0, .05, 2.4], color: '#0066ff'},
    {id: 'fog', kind: 'volume', size: [3, 2, 2], position: [0, 1, 1.5], density: 2.5, color: '#ffffff'},
    {id: 'aura', kind: 'glow', attach: 'ball', color: '#ff00ff', intensity: 3}];
  return {base, seconds: 1.5, cases: effects.map(effect => ({kind: effect.kind, effect}))};
}

/** Sum of the cross products of the faces around each vertex, normalised: larger faces weigh more. */
function vertexNormals({positions, indices}) {
  const at = i => new Vector3(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
  const sums = Array.from({length: positions.length / 3}, () => new Vector3());
  for (let f = 0; f < indices.length; f += 3) {
    const [a, b, c] = [indices[f], indices[f + 1], indices[f + 2]];
    const face = at(b).sub(at(a)).cross(at(c).sub(at(a)));
    for (const vertex of [a, b, c]) sums[vertex].add(face);
  }
  return sums.map(sum => sum.normalize());
}
/** Barycentric weights of `p` in triangle (a, b, c). */
function weights(p, a, b, c) {
  const v0 = b.clone().sub(a), v1 = c.clone().sub(a), v2 = p.clone().sub(a);
  const d00 = v0.dot(v0), d01 = v0.dot(v1), d11 = v1.dot(v1), d20 = v2.dot(v0), d21 = v2.dot(v1), det = d00 * d11 - d01 * d01;
  const v = (d11 * d20 - d01 * d21) / det, w = (d00 * d21 - d01 * d20) / det;
  return [1 - v - w, v, w];
}
const SKY = [.005182, .009134, .020289], AWAY = 1e-6; // sRGB #101827, and how far a second ray starts from its surface
/**
 * What the contract says each pixel centre shows: node ID, camera-axis depth
 * and linear RGB. `flat` is false on the ball, whose surface the two renderers
 * do not represent alike; `lit` tells the pixels that see the light that casts
 * shadows; `seen` has the material, the normal and the direction to the eye.
 * With `mirror`, a metal also shows the scene around it, once for
 * each bounce, as the tracer does and WebGL does not. With `pixels`, a surface
 * is as much rougher as its normal turns from one pixel to the next, which both
 * add so that a highlight smaller than a pixel does not flicker: without it a
 * surface is what it would be under a lens. `mutate` breaks the oracle on purpose.
 */
export function litOracle(scene, width = WIDTH, height = HEIGHT, mutate = {}, {mirror = false, pixels = false} = {}) {
  const built = buildSceneV2(scene);
  try {
    const {camera} = built, order = nodeOrder(scene), materials = new Map(scene.materials.map(material => [material.id, material]));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    built.scene.updateMatrixWorld(true);
    const {dot, add, unit} = vector, forward = camera.getWorldDirection(new Vector3()).toArray(), caster = new Raycaster();
    const nodes = scene.nodes.map(node => {
      const object = built.objects.get(node.id), ball = node.primitive?.kind === 'sphere' ? {centre: node.position ?? [0, 0, 0], radius: node.primitive.radius ?? .5} : null;
      return {node, object, ball, material: materials.get(node.material), normals: node.mesh && !node.mesh.normals ? vertexNormals(node.mesh) : null};
    });
    /** The first surface along a ray, and its normal: a front face, beyond `near` along the camera axis for a primary ray. */
    const nearest = (origin, direction, {near = 0, far = Infinity, blockers = false} = {}) => {
      let best = null;
      for (const each of nodes) {
        if (blockers && !each.node.castsShadow) continue;
        if (each.ball) {
          const {centre, radius} = each.ball, offset = add(origin, centre, -1), b = dot(offset, direction), root = b * b - dot(offset, offset) + radius ** 2;
          const distance = -b - Math.sqrt(Math.max(0, root));
          if (root <= 0 || distance <= near || distance >= (best?.distance ?? far)) continue;
          const point = add(origin, direction, distance), looks = place => unit(add(place, centre, -1));
          best = {each, distance, point, normal: looks(point), face: looks(point), looks};
          continue;
        }
        caster.set(new Vector3(...origin), new Vector3(...direction));
        const hit = caster.intersectObject(each.object, true).find(({distance}) => distance > near);
        if (!hit || hit.distance >= (best?.distance ?? far)) continue;
        const world = normal => normal.transformDirection(hit.object.matrixWorld).toArray(), face = world(hit.face.normal.clone()), point = hit.point.toArray();
        // Across a triangle, and beyond its edges as within them.
        const looks = each.normals && (place => {
          const {positions} = each.node.mesh, {a, b, c} = hit.face, corner = i => new Vector3(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
          const [wa, wb, wc] = weights(hit.object.worldToLocal(new Vector3(...place)), corner(a), corner(b), corner(c));
          return world(new Vector3().addScaledVector(each.normals[a], wa).addScaledVector(each.normals[b], wb).addScaledVector(each.normals[c], wc).normalize());
        });
        best = {each, distance: hit.distance, point, normal: looks ? looks(point) : face, face, looks};
      }
      return best;
    };
    const decode = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    /** Radiance of a surface towards `eye`, and whether every light that casts shadows reaches it. */
    const shade = ({each, point, normal}, direction, bounces, turn = 0) => {
      const {roughness: smooth = .65} = each.material, material = {...each.material, roughness: turn ? Math.min(1, Math.max(smooth, SMOOTHEST) + turn) : smooth};
      if (mutate.albedoAsSrgb) material.baseColor = material.baseColor.map(decode);
      const eye = direction.map(value => -value), surface = matter(material, normal, eye, mutate), sum = [0, 0, 0];
      let lit = true;
      for (const light of scene.lights) {
        const beam = arriving(light, point, mutate);
        if (!beam) continue;
        if (!beam.direction) { for (let k = 0; k < 3; k++) sum[k] += surface.around[k] * beam.power[k]; continue; }
        const cosine = dot(normal, beam.direction);
        if (light.castsShadow && each.node.receivesShadow && (cosine <= 0 || nearest(add(point, normal, AWAY), beam.direction, {blockers: true}))) { lit = false; if (!mutate.noShadow) continue; }
        if (cosine <= 0) continue;
        const towards = surface.towards(beam.direction);
        for (let k = 0; k < 3; k++) sum[k] += towards[k] * cosine * beam.power[k];
      }
      const {metallic = 0, baseColor} = material;
      if (mirror && metallic > 0 && bounces > 0) {
        const next = unit(add(direction, normal, -2 * dot(direction, normal))), seen = nearest(add(point, normal, AWAY), next), share = metallic * (1 - smooth) ** 2;
        const shown = seen ? shade(seen, next, bounces - 1).sum : SKY;
        for (let k = 0; k < 3; k++) sum[k] += baseColor[k] * share * shown[k];
      }
      return {sum, lit};
    };
    const rays = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      caster.setFromCamera(new Vector2((x + .5) / width * 2 - 1, 1 - (y + .5) / height * 2), camera);
      const origin = caster.ray.origin.toArray(), direction = caster.ray.direction.toArray(), along = dot(direction, forward);
      const seen = nearest(origin, direction, {near: camera.near / along, far: camera.far / along});
      rays.push({seen, origin, direction, along});
    }
    // A graphics processor draws two by two pixels, counted from the bottom left, and compares within them: what the surface
    // that it draws here would be there, on the plane of its face. A flat face does not turn.
    const axes = [0, 1, 2].map(k => new Vector3().setFromMatrixColumn(camera.matrixWorld, k).toArray());
    const turned = (x, y) => {
      const {seen} = rays[y * width + x], beside = rays[y * width + (x ^ 1)], above = rays[(height - 1 - ((height - 1 - y) ^ 1)) * width + x];
      if (!seen.looks) return 0;
      return Math.max(0, ...[beside, above].flatMap(({origin, direction}) => {
        const far = dot(add(seen.point, origin, -1), seen.face) / dot(direction, seen.face), change = add(seen.looks(add(origin, direction, far)), seen.normal, -1);
        return axes.map(axis => Math.abs(dot(change, axis)));
      }));
    };
    const ids = [], depth = [], rgb = [], flat = [], lit = [], sight = [];
    for (const [index, {seen, direction, along}] of rays.entries()) {
      sight.push({direction, ...(seen ? {material: seen.each.material, normal: seen.normal, eye: direction.map(value => -value)} : {})});
      if (!seen) { ids.push(0); depth.push(0); rgb.push([0, 0, 0]); flat.push(false); lit.push(false); continue; }
      const shown = shade(seen, direction, 6, pixels ? turned(index % width, index / width | 0) : 0);
      ids.push(order.indexOf(seen.each.node.id) + 1);
      depth.push(seen.distance * along);
      rgb.push(shown.sum.map(value => mutate.noPi ? value * Math.PI : mutate.gamma ? value ** (1 / 2.2) : value));
      flat.push(!seen.each.ball);
      lit.push(shown.lit);
    }
    return {ids, depth, rgb, flat, lit, seen: sight};
  } finally { built.dispose(); }
}

/** Pixels whose eight neighbours carry the same ID: away from every silhouette. */
export function interior(ids, width, height) {
  return ids.map((id, index) => {
    const x = index % width, y = (index - x) / width;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || ids[ny * width + nx] !== id) return false;
    }
    return true;
  });
}
/** Pixels of an oracle away from every silhouette and every edge of a shadow. */
export const settled = ({ids, lit}, width, height) => {
  const inside = interior(ids, width, height), even = interior(lit.map(value => value ? 1 : 2), width, height);
  return ids.map((id, index) => id > 0 && inside[index] && even[index]);
};
export const srgbToLinear = byte => { const v = byte / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
export const linearToSrgb = value => { const v = Math.min(1, Math.max(0, value)); return 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055); };
