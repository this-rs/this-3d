// The lit reference of the render contract: two frames of the perspective
// reference scene under an ambient and a directional light, with matte
// materials and no effect; a closed-form oracle for its colour; and one small
// scene per effect kind. Colour is linear RGB throughout.
//
// The oracle shades nothing with either renderer. It asks Three's Raycaster
// only which triangle a pixel centre sees and where, then applies the contract
// by hand:
//   radiance = baseColor × (ambient + Σ directional × max(0, n · −direction)) / π
// with n the face normal of a box, the exact normal of a sphere (intersected
// as a sphere, not as the polyhedron Three draws), and for an inline mesh
// without normals the area-weighted vertex normals interpolated across the
// triangle, computed here from the document's own positions and indices.
import {Raycaster, Vector2, Vector3} from 'three';
import {buildSceneV2} from '../../src/scene-v2.js';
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

const colour = value => value === undefined ? [1, 1, 1] : value;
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
/**
 * What the contract says each pixel centre shows: node ID, camera-axis depth
 * and linear RGB. `flat` is false on the ball, whose surface the two renderers
 * do not represent alike. `mutate` breaks the oracle on purpose.
 */
export function litOracle(scene, width = WIDTH, height = HEIGHT, mutate = {}) {
  const built = buildSceneV2(scene);
  try {
    const {camera} = built, order = nodeOrder(scene), materials = new Map(scene.materials.map(material => [material.id, material]));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    built.scene.updateMatrixWorld(true);
    const forward = camera.getWorldDirection(new Vector3()), caster = new Raycaster(), roots = [...built.objects.values()];
    const spheres = new Map(scene.nodes.filter(node => node.primitive?.kind === 'sphere')
      .map(node => [node.id, {centre: new Vector3(...(node.position ?? [0, 0, 0])), radius: node.primitive.radius ?? .5}]));
    const meshes = new Map(scene.nodes.filter(node => node.mesh && !node.mesh.normals).map(node => [node.id, {mesh: node.mesh, normals: vertexNormals(node.mesh)}]));
    const ids = [], depth = [], rgb = [], flat = [];
    const normal = new Vector3(), point = new Vector3();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      caster.setFromCamera(new Vector2((x + .5) / width * 2 - 1, 1 - (y + .5) / height * 2), camera);
      const {origin, direction} = caster.ray;
      let seen = null;
      for (const hit of caster.intersectObjects(roots, true)) {
        const along = hit.distance * direction.dot(forward);
        if (along < camera.near || along > camera.far) continue;
        let object = hit.object;
        while (object && !built.objects.has(object.name)) object = object.parent;
        seen = {id: object.name, along, hit};
        break;
      }
      if (!seen) { ids.push(0); depth.push(0); rgb.push([0, 0, 0]); flat.push(false); continue; }
      const sphere = spheres.get(seen.id);
      if (sphere) {
        // Exact sphere: nearest root of |origin + t direction − centre| = radius.
        const offset = origin.clone().sub(sphere.centre), b = offset.dot(direction), c = offset.lengthSq() - sphere.radius ** 2;
        const root = b * b - c;
        if (root < 0) { ids.push(order.indexOf(seen.id) + 1); depth.push(seen.along); rgb.push(null); flat.push(false); continue; }
        const t = -b - Math.sqrt(root);
        point.copy(direction).multiplyScalar(t).add(origin);
        normal.copy(point).sub(sphere.centre).normalize();
        seen.along = t * direction.dot(forward);
      } else if (meshes.has(seen.id)) {
        const {mesh, normals} = meshes.get(seen.id), {a, b, c} = seen.hit.face;
        const corner = i => new Vector3(mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]);
        const local = seen.hit.object.worldToLocal(seen.hit.point.clone());
        const [wa, wb, wc] = weights(local, corner(a), corner(b), corner(c));
        normal.set(0, 0, 0).addScaledVector(normals[a], wa).addScaledVector(normals[b], wb).addScaledVector(normals[c], wc)
          .normalize().transformDirection(seen.hit.object.matrixWorld);
      } else normal.copy(seen.hit.face.normal).transformDirection(seen.hit.object.matrixWorld);
      const albedo = materials.get(scene.nodes.find(node => node.id === seen.id).material).baseColor;
      const sum = [0, 0, 0];
      for (const light of scene.lights) {
        const tint = colour(light.color), power = light.intensity ?? 1;
        let cosine = 1;
        if (light.kind === 'directional') {
          const towards = new Vector3(...light.direction).normalize().multiplyScalar(mutate.lightReversed ? 1 : -1);
          cosine = Math.max(0, normal.dot(towards));
        }
        for (let k = 0; k < 3; k++) sum[k] += tint[k] * power * cosine;
      }
      const decode = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
      rgb.push(sum.map((irradiance, k) => {
        const base = mutate.albedoAsSrgb ? decode(albedo[k]) : albedo[k];
        const value = base * irradiance / (mutate.noPi ? 1 : Math.PI);
        return mutate.gamma ? value ** (1 / 2.2) : value;
      }));
      ids.push(order.indexOf(seen.id) + 1);
      depth.push(seen.along);
      flat.push(!sphere);
    }
    return {ids, depth, rgb, flat};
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
export const srgbToLinear = byte => { const v = byte / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
export const linearToSrgb = value => { const v = Math.min(1, Math.max(0, value)); return 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055); };
