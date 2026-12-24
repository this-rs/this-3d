// How far a mesh reaches, at this moment, that bones carry or that takes other shapes.
//
// Three measures the sphere around such a mesh once, in the pose in which it is first asked for. From then on it leaves the
// mesh out of the picture, out of the shadows and out of what a pointer finds as soon as that place is out of sight, wherever
// the mesh has gone meanwhile. Here the sphere is worked out again for each frame, from the bones and not from the points: what
// several bones carry is between where each of them would have it, so what goes round the parts of each bone goes round it all.
import {AttachedBindMode, Mesh, SkinnedMesh, Sphere, Vector3} from 'three';

/** No less than how much a matrix stretches anything, and that much where its axes stay square to one another. */
function stretch(m) {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10], ab = Math.abs(a * d + b * e + c * f), ac = Math.abs(a * g + b * h + c * i), bc = Math.abs(d * g + e * h + f * i);
  return Math.sqrt(Math.max(a * a + b * b + c * c + ab + ac, d * d + e * e + f * f + ab + bc, g * g + h * h + i * i + ac + bc));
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
const of = mesh => { let row = held.get(mesh); if (!row) held.set(mesh, row = {sphere: new Sphere(), box: null, stale: true}); return row; };
const moved = mesh => { const row = of(mesh); row.stale = true; row.box = null; };

/** A mesh that bones carry, whose sphere is that of now. Three asks for it when the matrices of a frame are done. */
class Figure extends SkinnedMesh {
  get boundingSphere() { const row = of(this); if (row.stale) { around(this, row.sphere); row.stale = false; } return row.sphere; }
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
  get boundingSphere() { return around(this, of(this).sphere); }
  set boundingSphere(_) {}
  raycast(raycaster, intersects) {
    const {geometry} = this, {boundingSphere, boundingBox} = geometry;
    Object.assign(geometry, {boundingSphere: this.boundingSphere, boundingBox: null});
    try { super.raycast(raycaster, intersects); } finally { Object.assign(geometry, {boundingSphere, boundingBox}); }
  }
}

/** The sphere around a mesh in its own frame, whatever it is made of and whoever carries it, copied into `sphere`. */
export function sphereOf(mesh, sphere) {
  const own = mesh.boundingSphere === undefined ? mesh.geometry : mesh;
  if (own.boundingSphere === null) own.computeBoundingSphere();
  return sphere.copy(own.boundingSphere);
}

/**
 * Has every mesh under `root` that bones carry, or that takes other shapes, be drawn, shaded and found where it is, and not where
 * it was when it was first drawn. A catalogue does it for the assets that it decodes; this is for those that a host makes or
 * loads by itself, once. A class of the host's own is left as it is. Returns `root`.
 */
export function boundFigures(root) {
  root.traverse(mesh => {
    const plain = mesh.isSkinnedMesh ? SkinnedMesh : mesh.isMesh && mesh.geometry.morphAttributes.position?.length ? Mesh : null;
    if (!plain || Object.getPrototypeOf(mesh) !== plain.prototype) return;
    delete mesh.boundingSphere; delete mesh.boundingBox;
    Object.setPrototypeOf(mesh, (plain === SkinnedMesh ? Figure : Shape).prototype);
  });
  return root;
}
