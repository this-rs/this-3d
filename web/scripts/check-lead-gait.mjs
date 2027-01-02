// From this-3d root: node web/scripts/check-lead-gait.mjs /tmp/quartier/lead.glb
// Pass --require-live after the file to disallow legacy leads without pose correctives.
// Pass --require-tissue for the motion-dependent Lead field as well.
// Exercise the weighted trainers and the corrective texture of the generated lead GLB.
// There is no renderer, texture decoding or image-space threshold here.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import {bindWalker,leadDocument} from '../presentation/people-lead.js';
import {createFlesh} from '../presentation/people-flesh.js';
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
  return new ({5126:Float32Array,5121:Uint8Array,5123:Uint16Array}[a.componentType])(bytes.buffer,p,a.count*n);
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
// Read exactly the view used by the renderer. Older leads have no field.
function checkFlesh(){
  const viewId=g.extras?.this?.live;
  const tissueId=g.extras?.this?.tissue;
  if(process.argv.includes('--require-tissue'))
    assert(Number.isInteger(tissueId)&&Number.isInteger(viewId),'Lead lacks tissue mechanics');
  const body=g.nodes.find(n=>n.name==='body');
  const parts=g.meshes[body.mesh].primitives;
  if(viewId===undefined){
    assert(!process.argv.includes('--require-live'),'Lead has no corrective field');
    assert(parts.every(p=>p.attributes._LIVE===undefined),'Links without a corrective field');
    return null;
  }
  function viewBytes(id){
    const v=g.bufferViews[id],start=bytes.byteOffset+end+8+(v.byteOffset??0);
    return bytes.buffer.slice(start,start+v.byteLength);
  }
  const live=viewBytes(viewId),tissue=Number.isInteger(tissueId)?viewBytes(tissueId):null;
  const field=createFlesh(live,skeleton.bones,tissue);
  const rigid=tissue?createFlesh(live,skeleton.bones):null;
  let peak=0;
  const texels=field.texture.image.data;
  const targets=[];
  for(const {attributes,material} of parts){
    const name=g.materials[material].name;
    // Rigid footwear is driven by the foot and toe bones only.
    if(name==='trainers')continue;
    const attr=g.accessors[attributes._LIVE];
    assert(attr && attr.type==='VEC4' && attr.componentType===5123 && !attr.normalized,
      'Missing or invalid _LIVE on '+name);
    assert.equal(attr.count,g.accessors[attributes.POSITION].count);
    const links=data(attributes._LIVE,4);
    let linked=0;
    for(let i=0;i<links.length;i+=4){
      if(links[i]===65535)continue;
      linked++;
      assert(Math.max(links[i],links[i+1],links[i+2])<field.count,'Invalid triangle on '+name);
      assert((links[i+3]&255)+(links[i+3]>>8)<=255,'Invalid shares on '+name);
    }
    assert(linked>0,'No active links on '+name);
    targets.push({name,links,linked,peak:0});
  }
  assert(targets.length>1,'Expected a body and clothing on this runner');
  function sample(time,actor){
    field.update(time,actor);
    rigid?.update();
    assert.equal(field.update(time,actor),false,'Held pose should reuse the texture');
    // Both texels per point: displacement in metres, then change of unit normal.
    // Comparing squared lengths also rejects NaNs and infinities.
    for(let k=0;k<field.count*8;k+=8){
      const offset=texels[k]**2+texels[k+1]**2+texels[k+2]**2;
      if(rigid){
        const reference=rigid.texture.image.data;
        const delta=(texels[k]-reference[k])**2+(texels[k+1]-reference[k+1])**2+
          (texels[k+2]-reference[k+2])**2;
        peak=Math.max(peak,delta);
      }
      const normal=texels[k+4]**2+texels[k+5]**2+texels[k+6]**2;
      assert(offset<.15**2 && normal<=4.00001,'Invalid corrective displacement or normal');
    }
    // Same barycentric interpolation as livingDelta, before skeletal skinning.
    for(const target of targets){
      const {links}=target;
      for(let i=0;i<links.length;i+=4){
        if(links[i]===65535)continue;
        const x=links[i]*8,y=links[i+1]*8,z=links[i+2]*8;
        const u=(links[i+3]&255)/255,v=(links[i+3]>>8)/255,w=1-u-v;
        let length2=0;
        for(let k=0;k<3;k++)length2+=(u*texels[x+k]+v*texels[y+k]+w*texels[z+k])**2;
        target.peak=Math.max(target.peak,length2);
      }
    }
  }
  function finish(speed){
    const statistics=targets.map(({name,linked,peak})=>({name,linked,max_mm:1000*Math.sqrt(peak)}));
    for(const part of statistics){
      if(speed>0)assert(part.max_mm>.01,'Inactive corrections on '+part.name);
    }
    // The walker's idle pose still bends its limbs. Restore the actual bind pose.
    for(const bone of skeleton.bones)bone.quaternion.identity();
    field.update(-1);
    if(rigid&&speed>0)assert(peak>1e-8&&peak<.05**2,'Missing or excessive tissue response');
    peak=0;
    assert(texels.every(x=>x===0),'Residual tissue correction at rest');
    for(const target of targets)target.peak=0;
    return statistics;
  }
  return {sample,finish,dispose(){field.dispose();rigid?.dispose();}};
}
const flesh=checkFlesh();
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
    flesh?.sample(elapsed,actor);
    for(const {hand,s,id,sole,points} of limbs){
      let lowest=Infinity;
      for(const k of points)lowest=Math.min(lowest,shoeY(k));
      (sole.fixed||speed===0?planted:swings).push(lowest);
      const target=new T.Vector3(s*.186,.85,0).applyMatrix4(matrices[id]);
      wrists.push(hand.getWorldPosition(new T.Vector3()).distanceTo(target));
    }
  }
  report.push({speed_m_s:speed,stance:stats(planted),swing:stats(swings),wristGap:stats(wrists),flesh:flesh?.finish(speed)});
}
console.log(JSON.stringify(report,null,2));
flesh?.dispose();
actor.dispose();
light.dispose();
skeleton.dispose();

for(const {stance} of report){
  assert(stance && Math.max(-stance.min_mm,stance.max_mm)<1,'Sole exceeds a millimetre in stance');
}
