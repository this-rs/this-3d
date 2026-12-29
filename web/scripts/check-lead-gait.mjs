// From this-3d root: node web/scripts/check-lead-gait.mjs /tmp/quartier/lead.glb
// Exercise the actual weighted trainer vertices of the generated lead GLB.
// There is no renderer, texture decoding or image-space threshold here.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import {bindWalker,leadDocument} from '../presentation/people-lead.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createDaylight} from '../src/daylight.js';
if(!process.argv[2])throw Error('Provide the People runner GLB as the first argument');
const bytes=readFileSync(process.argv[2]);
const g=leadDocument(bytes);
const end=20+bytes.readUInt32LE(12);
function data(i,n){
  const a=g.accessors[i],view=g.bufferViews[a.bufferView];
  const p=bytes.byteOffset+end+8+(view.byteOffset??0)+(a.byteOffset??0);
  assert(!view.byteStride);
  return new ({5126:Float32Array,5121:Uint8Array}[a.componentType])(bytes.buffer,p,a.count*n);
}
const shoe=g.meshes.flatMap(m=>m.primitives).find(p=>g.materials[p.material].name==='trainers').attributes;
const p=data(shoe.POSITION,3),j=data(shoe.JOINTS_0,4),w=data(shoe.WEIGHTS_0,4);
const root=new T.Group();
const bones=g.nodes.map(({name,translation})=>{
  const bone=new T.Bone();
  bone.name=name;
  bone.position.fromArray(translation??[0,0,0]);
  return bone;
});
g.nodes.forEach(({children},i)=>children?.forEach(k=>bones[i].add(bones[k])));
root.add(bones.find(b=>b.name==='Hips'));
root.updateMatrixWorld(true);
const skeleton=new T.Skeleton(g.skins[0].joints.map(i=>bones[i]));
const all=Array.from({length:p.length/3},(_,i)=>i);
const v=new T.Vector3(),a=new T.Vector3(),m=new T.Matrix4(),d=new T.Vector3();
const walk=bindWalker(root),sun=new T.Vector3(0,1,1).normalize(),light=createDaylight({sun});
const actor=createAvatar({height:()=>0,sun,light}),matrices=actor.mesh.material.uniforms.joints.value;
const shoeY=i=>{
  v.fromArray(p,i*3);
  a.setScalar(0);
  for(let k=i*4;k<i*4+4;k++)if(w[k])
    a.addScaledVector(d.copy(v).applyMatrix4(m.fromArray(skeleton.boneMatrices,j[k]*16)),w[k]/255);
  return a.y;
};
const stats=values=>values.length?{
  count:values.length,
  min_mm:1000*Math.min(...values),
  mean_abs_mm:1000*values.reduce((s,v)=>s+Math.abs(v),0)/values.length,
  max_mm:1000*Math.max(...values),
}:null;
const limbs=['Left','Right'].map((side,i)=>({
  hand:root.getObjectByName(side+'Hand'),s:i===0?1:-1,id:i===0?13:7,sole:actor.soles[1-i],
  points:all.filter(k=>Math.sign(p[3*k])===(i===0?1:-1)),
}));
const report=[];
for(const speed of [0,1.3,3.8,5.5]){
  const planted=[],swings=[],wrists=[];
  actor.reset();
  for(let i=0;i<110;i++){
    const elapsed=i/60,distance=speed*elapsed;
    actor.update({x:0,z:distance,yaw:Math.PI,swim:0,base:0,speed,elapsed,distance});
    walk(matrices,actor.soles);
    root.updateMatrixWorld(true);
    skeleton.update();
    for(const {hand,s,id,sole,points} of limbs){
      let lowest=Infinity;
      for(const k of points)lowest=Math.min(lowest,shoeY(k));
      (sole.fixed||speed===0?planted:swings).push(lowest);
      const target=new T.Vector3(s*.186,.85,0).applyMatrix4(matrices[id]);
      wrists.push(hand.getWorldPosition(new T.Vector3()).distanceTo(target));
    }
  }
  report.push({speed_m_s:speed,stance:stats(planted),swing:stats(swings),wristGap:stats(wrists)});
}
console.log(JSON.stringify(report,null,2));
actor.dispose();
light.dispose();
skeleton.dispose();

for(const {stance} of report){
  assert(stance && Math.max(-stance.min_mm,stance.max_mm)<1,'Sole exceeds a millimetre in stance');
}
