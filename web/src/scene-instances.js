import {Euler,InstancedMesh,Matrix4,Quaternion,Vector3} from 'three';

const DEG=Math.PI/180;
const position=new Vector3(),scale=new Vector3(),quaternion=new Quaternion(),euler=new Euler(),matrix=new Matrix4();

/**
 * Declarative `instances` of a SceneV2 node as one InstancedMesh. Rows are
 * relative to the node, so world = node transform x instance. The rows are
 * known up front, so this fills the matrices directly; `instanceScenery` in
 * three.js batches already-built static meshes and is not needed here.
 */
export function createInstancedMesh(geometry,material,rows){
  const mesh=new InstancedMesh(geometry,material,rows.length);
  rows.forEach((row,i)=>{
    position.fromArray(row.position??[0,0,0]);
    euler.set(...(row.rotation??[0,0,0]).map(a=>a*DEG),'XYZ');
    quaternion.setFromEuler(euler);
    if(Array.isArray(row.scale))scale.fromArray(row.scale);else scale.setScalar(row.scale??1);
    mesh.setMatrixAt(i,matrix.compose(position,quaternion,scale));
  });
  mesh.instanceMatrix.needsUpdate=true;
  if(rows.length)mesh.computeBoundingSphere();
  return mesh;
}
