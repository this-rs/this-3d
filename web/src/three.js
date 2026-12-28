import {createDaylight} from './daylight.js';
export {createDaylight,daylightGLSL} from './daylight.js';
export {createFoliageLight} from './foliage-light.js';
export {createObserverLod} from './observer-lod.js';
import {Box3, BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, Raycaster, Sphere, Vector2, Vector3, Vector4, WebGLCoordinateSystem} from 'three';
import {insidePickScene,pickRegistryState,transferPickBatch} from './scene-pick-registry.js';
import {boundMeshes,plainRay} from './figure-bounds.js';
export {createScenePickRegistry} from './scene-pick-registry.js';
export {boundMeshes};

/**
 * Replace explicitly opted-in static, single-material direct children by
 * geometry/material/shadow/cell batches. Transform and visibility are assumed
 * static after batching, and the caller owns the replaced mesh references.
 * With a registry, attached registered meshes keep their IDs in the batch.
 */
export function instanceScenery(scene, objects, cellSize=24, {pickRegistry}={}) {
  const registry=pickRegistryState(pickRegistry);
  if(pickRegistry!==undefined&&(!registry||!insidePickScene(registry.anchor,scene)))
    throw new TypeError('Scenery must be attached to its pick registry scene');
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new RangeError('Expected positive cell size');
  const cells = new Map(), batches = [];
  for (const object of new Set(objects)) {
    if (object.parent !== scene || !object.isMesh || object.isInstancedMesh || object.isSkinnedMesh ||
        object.children.length || !object.visible || !object.material || Array.isArray(object.material) ||
        object.material.transparent ||
        object.morphTargetInfluences?.length || object.onBeforeRender !== Mesh.prototype.onBeforeRender ||
        object.onAfterRender !== Mesh.prototype.onAfterRender || !plainRay(object)) continue;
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
    const first = group[0], batch = boundMeshes(new InstancedMesh(first.geometry, first.material, group.length));
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.layers.mask = first.layers.mask;
    batch.renderOrder = first.renderOrder;
    batch.frustumCulled = first.frustumCulled;
    group.forEach((object, i) => {batch.setMatrixAt(i, object.matrix); scene.remove(object)});
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
    scene.add(batch);
    transferPickBatch(registry,batch,group);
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
  if(material===undefined)material=createDaylight().material;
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

const checkCamera=camera=>{
  if(!camera?.isPerspectiveCamera&&!camera?.isOrthographicCamera)
    throw new TypeError('Expected a perspective or orthographic camera');
};
const checkWebGLCamera=camera=>{
  checkCamera(camera);
  if(camera.coordinateSystem!==WebGLCoordinateSystem||camera.reversedDepth)
    throw new TypeError('Expected a standard non-reversed WebGL camera');
};
const validRect=rect=>[rect?.left,rect?.top,rect?.width,rect?.height].every(Number.isFinite)&&
  rect.width>0&&rect.height>0&&Number.isFinite(rect.left+rect.width)&&Number.isFinite(rect.top+rect.height);
function pointerNdc({clientX,clientY,rect}){
  if(!validRect(rect)||![clientX,clientY].every(Number.isFinite))
    throw new RangeError('Expected finite pointer and viewport dimensions');
  const x=(clientX-rect.left)/rect.width,y=(clientY-rect.top)/rect.height;
  return x<0||x>1||y<0||y>1?null:new Vector2(2*x-1,1-2*y);
}
function clientRaycaster(camera,ndc){
  camera.updateWorldMatrix(true,false);
  const ray=new Raycaster();
  ray.layers.mask=camera.layers.mask;
  ray.setFromCamera(ndc,camera);
  return ray;
}

/** Project a world point into a full axis-aligned CSS viewport without testing occlusion. */
export function projectScenePoint(camera,point,rect){
  checkWebGLCamera(camera);
  if(!validRect(rect))throw new RangeError('Expected finite viewport dimensions');
  if(!Array.isArray(point)||point.length!==3||![point[0],point[1],point[2]].every(Number.isFinite))
    throw new RangeError('Expected a finite world point');
  camera.updateWorldMatrix(true,false);
  const clip=new Vector4(point[0],point[1],point[2],1)
    .applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  if(!Number.isFinite(clip.w)||clip.w<=0)return null;
  const ndc=[clip.x/clip.w,clip.y/clip.w,clip.z/clip.w];
  // Roundoff at a mathematical clip plane must not map outside the CSS rect.
  if(ndc.some(v=>!Number.isFinite(v)||Math.abs(v)>1+1e-12))return null;
  const [x,y,ndcDepth]=ndc.map(v=>Math.max(-1,Math.min(1,v)));
  return {clientX:rect.left+((x+1)/2)*rect.width,clientY:rect.top+((1-y)/2)*rect.height,ndcDepth};
}

/** Construct the picking ray for a CSS pointer without intersecting the scene. */
export function rayFromClientPoint(camera,pointer){
  checkWebGLCamera(camera);
  const ndc=pointerNdc(pointer);
  if(!ndc)return null;
  const {origin,direction}=clientRaycaster(camera,ndc).ray;
  const o=origin.toArray(),d=direction.toArray();
  return [...o,...d].every(Number.isFinite)&&direction.lengthSq()>0?{origin:o,direction:d}:null;
}

/**
 * Map a CSS-pixel pointer to the visible geometry of a registered scene node.
 * The registration map belongs to the host (e.g. buildSceneV2(...).objects).
 * A ScenePickRegistry additionally follows batch transfers and attached roots.
 * This is render-side picking, not a physics query or an input handler.
 */
export function pickSceneObject(camera,objects,pointer){
  checkCamera(camera);
  const ndc=pointerNdc(pointer);
  if(!ndc)return null;

  const registry=pickRegistryState(objects),ids=new Map();
  if(registry){
    for(const [root,{id}] of registry.roots)ids.set(root,id);
  }else for(const [id,root] of objects){
    if(typeof id!=='string'||!id||!root?.isObject3D||ids.has(root))
      throw new TypeError('Expected unique scene objects keyed by nonempty IDs');
    ids.set(root,id);
  }
  const roots=new Set(ids.keys());
  if(registry)for(const batch of registry.batches.keys())roots.add(batch);
  if(registry)for(const root of roots)if(!insidePickScene(registry.anchor,root))roots.delete(root);
  const meshes=[];
  for(const root of roots){
    let covered=false,hidden=false;
    for(let p=root.parent;p;p=p.parent){
      if(!p.visible){hidden=true;break;}
      if(roots.has(p))covered=true;
    }
    if(covered||hidden)continue;
    root.updateWorldMatrix(true,true);
    root.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
  }
  const ray=clientRaycaster(camera,ndc),projected=new Vector3();
  for(const hit of ray.intersectObjects(meshes,false)){
    const o=hit.object;
    const material=Array.isArray(o.material)?o.material[hit.face?.materialIndex]:o.material;
    if(!material?.visible||(material.transparent&&material.opacity===0))continue;
    // Projection depth, not radial distance, matches the camera clip planes.
    const z=projected.copy(hit.point).project(camera).z;
    if(!Number.isFinite(z)||z < -1-1e-7||z > 1+1e-7)continue;
    let id=registry?.batches.get(o)?.get(hit.instanceId)?.id;
    if(id===undefined)for(let ancestor=o;ancestor;ancestor=ancestor.parent){
      id=ids.get(ancestor);
      if(id!==undefined||registry&&ancestor===registry.anchor)break;
    }
    if(id!==undefined)return {id,distance:hit.distance,point:hit.point.toArray(),
      ...(hit.instanceId===undefined?{}:{instanceId:hit.instanceId})};
  }
  return null;
}
