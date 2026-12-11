import {Box3, BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, Sphere, Vector3} from 'three';

/**
 * Replace explicitly opted-in static, single-material direct children by
 * geometry/material/shadow/cell batches. Transform and visibility are assumed
 * static after batching, and the caller owns the replaced mesh references.
 */
export function instanceScenery(scene, objects, cellSize=24) {
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new RangeError('Expected positive cell size');
  const cells = new Map(), batches = [];
  for (const object of new Set(objects)) {
    if (object.parent !== scene || !object.isMesh || object.isInstancedMesh || object.isSkinnedMesh ||
        object.children.length || !object.visible || !object.material || Array.isArray(object.material) ||
        object.material.transparent ||
        object.morphTargetInfluences?.length || object.onBeforeRender !== Mesh.prototype.onBeforeRender ||
        object.onAfterRender !== Mesh.prototype.onAfterRender || object.raycast !== Mesh.prototype.raycast) continue;
    if (object.matrixAutoUpdate) object.updateMatrix();
    if (object.matrix.determinant() <= 0) continue; // Three.js instances cannot mirror a child.
    const {elements} = object.matrix;
    const key = [object.geometry.id, object.material.id, object.castShadow, object.receiveShadow,
      object.layers.mask, object.renderOrder, object.frustumCulled, Math.floor(elements[12]/cellSize),
      Math.floor(elements[14]/cellSize)].join('/');
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(object);
  }
  for (const group of cells.values()) {
    if (group.length < 2) continue;
    const first = group[0], batch = new InstancedMesh(first.geometry, first.material, group.length);
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.layers.mask = first.layers.mask;
    batch.renderOrder = first.renderOrder;
    batch.frustumCulled = first.frustumCulled;
    group.forEach((object, i) => {batch.setMatrixAt(i, object.matrix); scene.remove(object)});
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
    scene.add(batch);
    batches.push(batch);
  }
  return batches;
}

/** Split a row-major square terrain grid into independently culled patches. */
export function terrainMesh({vertices, uv, triangles, cells}, material, span=32) {
  if (!Number.isSafeInteger(cells) || cells < 1 || !Number.isSafeInteger(span) || span < 1 ||
      !(vertices instanceof Float32Array) || !(uv instanceof Float32Array) || !(triangles instanceof Uint32Array) ||
      vertices.length !== (cells+1)**2*3 || uv.length !== (cells+1)**2*2 || triangles.length !== cells*cells*6) {
    throw new RangeError('Expected a square row-major grid and six indices per cell');
  }
  const whole = new BufferGeometry();
  whole.setAttribute('position', new BufferAttribute(vertices, 3));
  whole.setAttribute('uv', new BufferAttribute(uv, 2));
  whole.setIndex(new BufferAttribute(triangles, 1));
  whole.computeVertexNormals();
  const root = new Group();
  for (let j=0; j<cells; j+=span) for (let i=0; i<cells; i+=span) {
    const rows=Math.min(span,cells-j), cols=Math.min(span,cells-i);
    const indices=new Uint32Array(rows*cols*6);
    const box=new Box3(), point=new Vector3();
    for(let z=0;z<rows;z++){
      const start=((j+z)*cells+i)*6;
      indices.set(triangles.subarray(start,start+cols*6),z*cols*6);
    }
    for (const idx of indices) box.expandByPoint(point.fromArray(vertices,idx*3));
    const geometry=new BufferGeometry();
    for (const [key,attribute] of Object.entries(whole.attributes)) geometry.setAttribute(key,attribute);
    geometry.setIndex(new BufferAttribute(indices,1));
    geometry.boundingBox=box;
    geometry.boundingSphere=box.getBoundingSphere(new Sphere());
    const patch=new Mesh(geometry,material);
    patch.receiveShadow=true;
    root.add(patch);
  }
  return root;
}
