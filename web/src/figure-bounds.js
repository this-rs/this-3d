// How far a mesh reaches, at this moment, wherever its node, its bones and its shapes have it.
//
// Three leaves a mesh out of the picture, out of the shadows and out of what a pointer finds as soon as the sphere around it is
// out of sight, and that sphere is too small twice. It measures it once around a mesh that bones carry or that takes other
// shapes, in the pose in which it is first asked for, wherever the mesh has gone meanwhile. Here the sphere is worked out again
// for each frame, from the bones and not from the points: what several bones carry is between where each of them would have it,
// so what goes round the parts of each bone goes round it all. And it widens any sphere by the longest side of the matrix that
// carries it, where what is turned inside something longer one way than the other is stretched further than that.
import {AttachedBindMode, InstancedMesh, Matrix4, Mesh, SkinnedMesh, Sphere, Vector3} from 'three';

/** No less than how much a matrix stretches anything, and that much where its axes stay square to one another. */
export function stretch(m) {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10], ab = Math.abs(a * d + b * e + c * f), ac = Math.abs(a * g + b * h + c * i), bc = Math.abs(d * g + e * h + f * i);
  return Math.sqrt(Math.max(a * a + b * b + c * c + ab + ac, d * d + e * e + f * f + ab + bc, g * g + h * h + i * i + ac + bc));
}

/** By how much more a matrix stretches something than its longest side says: not at all where its sides are square to one another. */
function beyond({elements: m}) {
  const side = Math.sqrt(Math.max(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], m[4] * m[4] + m[5] * m[5] + m[6] * m[6], m[8] * m[8] + m[9] * m[9] + m[10] * m[10])), more = side ? stretch(m) / side : 1;
  // Sides that are square to one another are so by a rounding.
  return more > 1 + 1e-9 ? more : 1;
}

const measured = new WeakMap(), versionOf = attribute => (attribute.data ?? attribute).version, sources = ({attributes: {position, skinIndex, skinWeight}, morphAttributes}, carried) => [position, ...carried ? [skinIndex, skinWeight] : [], ...morphAttributes.position ?? []];
/**
 * The points of a geometry by who carries them: a bone, or nobody. For each the middle of its points, how far they go from there,
 * and how far each of the other shapes moves one of them. Read once for as many meshes as share the geometry.
 */
function partsOf(geometry, carried) {
  const from = sources(geometry, carried), known = measured.get(geometry);
  if (known && known.carried === carried && known.from.length === from.length && from.every((attribute, k) => attribute === known.from[k] && versionOf(attribute) === known.versions[k])) return known;
  const {attributes: {position, skinIndex, skinWeight}, morphAttributes, morphTargetsRelative} = geometry, targets = morphAttributes.position ?? [], rows = new Map(), p = new Vector3(), q = new Vector3();
  let loose = 0;
  const each = visit => {
    for (let k = 0; k < position.count; k++) {
      p.fromBufferAttribute(position, k);
      if (!carried) { visit(-1, k); continue; }
      let whole = 0;
      for (let c = 0; c < 4; c++) {
        const weight = skinWeight.getComponent(k, c); whole += weight;
        // What pulls away from a bone may be anywhere.
        if (weight < 0) loose = Infinity;
        if (weight !== 0) visit(skinIndex.getComponent(k, c), k);
      }
      loose = Math.max(loose, Math.abs(whole - 1));
    }
  };
  each(joint => {
    let row = rows.get(joint);
    if (!row) rows.set(joint, row = {low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity], radius: 0, shifts: targets.map(() => 0)});
    [p.x, p.y, p.z].forEach((v, axis) => { row.low[axis] = Math.min(row.low[axis], v); row.high[axis] = Math.max(row.high[axis], v); });
  });
  for (const row of rows.values()) row.middle = new Vector3(...row.low.map((v, axis) => (v + row.high[axis]) / 2));
  each((joint, k) => {
    const row = rows.get(joint);
    row.radius = Math.max(row.radius, p.distanceTo(row.middle));
    targets.forEach((target, t) => { q.fromBufferAttribute(target, k); if (!morphTargetsRelative) q.sub(p); row.shifts[t] = Math.max(row.shifts[t], q.length()); });
  });
  const parts = {carried, from, versions: from.map(versionOf), loose, joints: Int32Array.from(rows.keys()), balls: Float64Array.from([...rows.values()].flatMap(({middle, radius}) => [...middle, radius])), shifts: Float64Array.from([...rows.values()].flatMap(({shifts}) => shifts))};
  measured.set(geometry, parts);
  return parts;
}

let places = new Float64Array(4 * 64);
/** The sphere around all of a mesh, in its own frame, of where its bones and its shapes have it now. */
function around(mesh, sphere) {
  const carried = mesh.isSkinnedMesh === true, {joints, balls, shifts, loose} = partsOf(mesh.geometry, carried), {morphTargetInfluences: taken, skeleton, bindMatrix, bindMatrixInverse} = mesh, count = joints.length, each = shifts.length / count;
  if (!count) return sphere.makeEmpty();
  if (places.length < 4 * count) places = new Float64Array(4 * count);
  const bind = carried ? bindMatrix.elements : null, bound = carried ? stretch(bind) : 1;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let k = 0, at = 0; k < count; k++, at += 4) {
    let x = balls[at], y = balls[at + 1], z = balls[at + 2], far = balls[at + 3];
    for (let t = 0; t < each; t++) far += Math.abs(taken?.[t] ?? 0) * shifts[k * each + t];
    if (carried) {
      // From where it was bound to its bone, and from there to where that bone is.
      const inverse = skeleton.boneInverses[joints[k]].elements, now = skeleton.bones[joints[k]].matrixWorld.elements;
      for (let step = 0; step < 3; step++) {
        const m = step === 0 ? bind : step === 1 ? inverse : now, u = x, v = y, w = z;
        x = m[0] * u + m[4] * v + m[8] * w + m[12]; y = m[1] * u + m[5] * v + m[9] * w + m[13]; z = m[2] * u + m[6] * v + m[10] * w + m[14];
      }
      far *= bound * stretch(inverse) * stretch(now);
    }
    places[at] = x; places[at + 1] = y; places[at + 2] = z; places[at + 3] = far;
    if (x - far < x0) x0 = x - far; if (y - far < y0) y0 = y - far; if (z - far < z0) z0 = z - far;
    if (x + far > x1) x1 = x + far; if (y + far > y1) y1 = y + far; if (z + far > z1) z1 = z + far;
  }
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2;
  let reach = 0;
  for (let at = 0; at < 4 * count; at += 4) {
    const u = places[at] - x, v = places[at + 1] - y, w = places[at + 2] - z;
    reach = Math.max(reach, Math.sqrt(u * u + v * v + w * w) + places[at + 3]);
  }
  sphere.center.set(x, y, z); sphere.radius = reach;
  if (carried) { sphere.center.applyMatrix4(bindMatrixInverse); sphere.radius *= stretch(bindMatrixInverse.elements); }
  // Weights that do not add up to one, by a rounding, move a point by that much of its distance from the origin of the mesh.
  if (loose) sphere.radius += loose * (sphere.center.length() + sphere.radius);
  return sphere;
}

const held = new WeakMap();
const of = mesh => { let row = held.get(mesh); if (!row) held.set(mesh, row = {sphere: new Sphere(), wide: new Sphere(), box: null, stale: true}); return row; };
/** A sphere of a mesh's own frame, or one as much wider as it takes for Three to carry it to where the mesh is. */
function wide(mesh, sphere) {
  const more = beyond(mesh.matrixWorld);
  if (more === 1) return sphere;
  const {wide: other} = of(mesh); other.copy(sphere).radius *= more;
  return other;
}
/** Has a pointer look for a mesh within another sphere than that of its geometry, and in no box. */
function within(geometry, sphere, look) {
  const {boundingSphere, boundingBox} = geometry;
  Object.assign(geometry, {boundingSphere: sphere, boundingBox: null});
  try { look(); } finally { Object.assign(geometry, {boundingSphere, boundingBox}); }
}
/** The sphere around the points of a geometry. */
const ballOf = geometry => { if (geometry.boundingSphere === null) geometry.computeBoundingSphere(); return geometry.boundingSphere; };
const moved = mesh => { const row = of(mesh); row.stale = true; row.box = null; };

/** A mesh that bones carry, whose sphere is that of now. Three asks for it when the matrices of a frame are done. */
class Figure extends SkinnedMesh {
  // What its bones carry, they carry in the world: the way back to its own frame is as wide as any way there.
  get boundingSphere() { const row = of(this); if (row.stale) { around(this, row.sphere); row.stale = false; } return this.bindMode === AttachedBindMode ? row.sphere : wide(this, row.sphere); }
  // Three writes one that stays, when it makes a mesh and when it copies one.
  set boundingSphere(_) {}
  // That of every point, once it was asked for, and for as long as nothing moves.
  get boundingBox() { return of(this).box; }
  set boundingBox(box) { of(this).box = box; }
  computeBoundingSphere() { of(this).stale = true; }
  updateMatrixWorld(force) { super.updateMatrixWorld(force); moved(this); }
  updateWorldMatrix(parents, children) {
    super.updateWorldMatrix(parents, children);
    // Three leaves this to the next frame: a pointer would look for the mesh where its node was.
    if (this.bindMode === AttachedBindMode) this.bindMatrixInverse.copy(this.matrixWorld).invert();
    moved(this);
  }
  raycast(raycaster, intersects) { moved(this); super.raycast(raycaster, intersects); }
}
/** A mesh that takes other shapes, whose sphere is that of those that it takes now, however many and however far. */
class Shape extends Mesh {
  get boundingSphere() { return wide(this, around(this, of(this).sphere)); }
  set boundingSphere(_) {}
  raycast(raycaster, intersects) { within(this.geometry, this.boundingSphere, () => super.raycast(raycaster, intersects)); }
}
/** A mesh that nothing changes, wherever its node is. */
class Still extends Mesh {
  get boundingSphere() { return wide(this, ballOf(this.geometry)); }
  set boundingSphere(_) {}
  raycast(raycaster, intersects) {
    const sphere = this.boundingSphere;
    if (sphere === this.geometry.boundingSphere) super.raycast(raycaster, intersects); else within(this.geometry, sphere, () => super.raycast(raycaster, intersects));
  }
}
const place = new Matrix4(), one = new Sphere();
/** Many of a mesh, each where its own matrix has it. */
class Many extends InstancedMesh {
  get boundingSphere() { const {all} = of(this); return all ? wide(this, all) : null; }
  set boundingSphere(sphere) { of(this).all = sphere; }
  computeBoundingSphere() {
    const all = (of(this).all ??= new Sphere()).makeEmpty(), {center, radius} = ballOf(this.geometry);
    for (let k = 0; k < this.count; k++) { this.getMatrixAt(k, place); one.center.copy(center).applyMatrix4(place); one.radius = radius * stretch(place.elements); all.union(one); }
  }
  raycast(raycaster, intersects) {
    if (!of(this).all) this.computeBoundingSphere();
    // Each is looked for where the node and its own matrix have it together, which stretches it where the node is longer one way.
    const sides = [0, 4, 8].map(at => Math.hypot(...this.matrixWorld.elements.slice(at, at + 3))), uneven = Math.max(...sides) - Math.min(...sides) > 1e-9 * sides[0] || beyond(this.matrixWorld) > 1;
    let more = 1; for (let k = 0; uneven && k < this.count; k++) { this.getMatrixAt(k, place); more = Math.max(more, beyond(place.premultiply(this.matrixWorld))); }
    if (more === 1) { super.raycast(raycaster, intersects); return; }
    const sphere = ballOf(this.geometry).clone(); sphere.radius *= more; within(this.geometry, sphere, () => super.raycast(raycaster, intersects));
  }
}

/** The sphere around a mesh in its own frame, for Three to carry to where it is, whatever it is made of and whoever carries it, copied into `sphere`. */
export function sphereOf(mesh, sphere) {
  if (mesh.boundingSphere === null) mesh.computeBoundingSphere();
  sphere.copy(mesh.boundingSphere ?? ballOf(mesh.geometry));
  if (![Figure, Shape, Still, Many].some(ours => mesh instanceof ours)) sphere.radius *= beyond(mesh.matrixWorld);
  return sphere;
}

/** Who looks for a mesh as Three does for one that nothing changes. */
export const plainRay = mesh => mesh.raycast === Mesh.prototype.raycast || mesh.raycast === Still.prototype.raycast;

/**
 * Has every mesh under `root` be drawn, shaded and found where it is: one that bones carry or that takes other shapes where they
 * have it now, and not where it was when it was first drawn, and any other however its node is stretched. A catalogue does it for
 * the assets that it decodes, and a scene for what it makes; this is for what a host makes or loads by itself, once. A class of
 * the host's own is left as it is. Returns `root`.
 */
export function boundMeshes(root) {
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const [plain, ours] = mesh.isSkinnedMesh ? [SkinnedMesh, Figure] : mesh.isInstancedMesh ? [InstancedMesh, Many] : [Mesh, mesh.geometry.morphAttributes.position?.length ? Shape : Still];
    if (Object.getPrototypeOf(mesh) !== plain.prototype) return;
    const {boundingSphere} = mesh;
    delete mesh.boundingSphere; delete mesh.boundingBox;
    Object.setPrototypeOf(mesh, ours.prototype);
    if (ours === Many) of(mesh).all = boundingSphere;
  });
  return root;
}
