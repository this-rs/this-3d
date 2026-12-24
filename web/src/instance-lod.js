import {Frustum, Matrix4, Sphere, Vector3} from 'three';

// Each doubling of the number of segments roughly quarters the silhouette error.
const diameter = [12, 48, 192];
const frustum = new Frustum(), view = new Matrix4(), row = new Matrix4(), bound = new Sphere();
const x = new Vector3(), y = new Vector3(), z = new Vector3();

// A scaled parent and a rotated child can shear the local frame. Bound the
// squared stretch by the largest absolute row sum of the Gram matrix.
function stretch(matrix) {
  matrix.extractBasis(x, y, z);
  const xy = Math.abs(x.dot(y)), yz = Math.abs(y.dot(z)), xz = Math.abs(x.dot(z));
  return Math.sqrt(Math.max(x.lengthSq() + xy + xz, y.lengthSq() + xy + yz, z.lengthSq() + xz + yz));
}

const projectionScale = (camera, width, height) => {
  const p = camera.projectionMatrix.elements;
  return Math.max(Math.abs(p[0]) * width, Math.abs(p[5]) * height);
};

/** One geometry per batch. Never reorder the instance matrices or change the draw count. */
export function updateLevels(batches, camera, width, height, shadow) {
  camera.updateWorldMatrix(true, false);
  frustum.setFromProjectionMatrix(camera.projectionMatrix);
  const pixels = projectionScale(camera, width, height);
  // An off-screen caster can still occupy many texels of the directional map.
  const texels = shadow ? projectionScale(shadow.camera, shadow.mapSize.x, shadow.mapSize.y) : 0;
  let changed = false;
  for (const batch of batches) {
    const {mesh, levels, radius, current} = batch;
    if (!mesh.count || !levels.includes(mesh.geometry)) continue;
    mesh.updateWorldMatrix(true, false);
    view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    let size = 0;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, row);
      row.premultiply(view);
      bound.center.setFromMatrixPosition(row);
      bound.radius = radius * stretch(row);
      if (mesh.castShadow) size = Math.max(size, bound.radius * texels);
      if (frustum.intersectsSphere(bound)) {
        const depth = camera.isPerspectiveCamera ? Math.max(camera.near, -bound.center.z - bound.radius) : 1;
        size = Math.max(size, bound.radius * pixels / depth);
      }
      if (size > diameter[levels.length - 2]) break;
    }
    // Drop detail only after shrinking a further 20% past the switching point.
    let next = 0;
    while (next < levels.length - 1 && size > diameter[next] * (current > next ? .8 : 1)) next++;
    batch.current = next;
    if (mesh.geometry === levels[next]) continue;
    mesh.geometry = levels[next];
    if (mesh.castShadow && shadow) shadow.needsUpdate = true;
    changed = true;
  }
  return changed;
}
