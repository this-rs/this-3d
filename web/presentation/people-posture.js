import {bindElbows} from './people-elbow.js';
import {BufferAttribute,MathUtils,Quaternion,Vector3} from 'three';
import {ribcage} from './people-ribcage.js';
import {sleeveFit} from './people-sleeves.js';
import {createShoulder,bindShoulders} from './people-shoulder.js';

const {smoothstep,clamp}=MathUtils;

// People exports skin and clothing in the same metre-space bind pose.
// Use one continuous displacement field across the two layers. Rib lift
// and widening are centred above the diaphragm, abdominal excursion below.
function offset(out,x,y,z,ribs){
  const level=ribs ? .302 : .126,range=ribs ? .169 : .176;
  const band=1-smoothstep(Math.abs(y-level),0,range);
  const front=smoothstep(z,-.057,.091),side=clamp(x/.134,-1,1);
  return out.set((ribs ? .0032 : .0018)*side,(ribs ? .0037 : -.0011)*front,
    (ribs ? .009 : .0075)*front-(ribs ? .0016 : .0006)).multiplyScalar(band);
}

function fitSurface(mesh,g,origin,scale,width,shoulders,measured){
  const {position,normal,skinIndex,skinWeight}=g.attributes;
  if(!position||!skinIndex||!skinWeight||Object.keys(g.morphAttributes).length)return;
  const trunk=mesh.skeleton.bones.map(b=>/^(Hips|Spine[0-3]?|LeftShoulder|RightShoulder)$/.test(b.name));
  const attr=name=>{
    const a=new BufferAttribute(new Float32Array(position.count*3),3);
    a.name=name;
    return a;
  };
  const names=['inspire-ribs','inspire-abdomen'];
  const cloth=mesh.material.name!=='body';
  if(!g.boundingBox)g.computeBoundingBox();
  // The actual deltoid is part of the authored body. Only a fitted
  // armhole needs extra clearance when the anterior fold rises.
  const armhole=cloth&&g.boundingBox.max.y>=origin.y+.22*scale&&
    shoulders.some(({arm})=>mesh.skeleton.bones.includes(arm));
  if(armhole)names.push('left-shoulder','right-shoulder');
  const points=names.map(attr),normals=normal&&names.map(attr);
  const depth=Math.sqrt(scale*width);
  const field=measured?(out,x,y,z,ribs)=>{
    measured(out,x*width,y*scale,z*depth,ribs);
    return out.set(out.x/width,out.y/scale,out.z/depth);
  }:offset;
  const n=new Vector3(),p=new Vector3(),d=new Vector3(),s=new Vector3();
  let active=false;
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i).sub(origin);
    p.set(p.x/width,p.y/scale,p.z/depth);
    const {x,y,z}=p;
    if(y<-.05||y>.472)continue;
    let share=0;
    for(let k=0;k<4;k++)if(trunk[skinIndex.getComponent(i,k)])share+=skinWeight.getComponent(i,k);
    if(share<=0)continue;
    if(armhole){
      // A fitted armhole needs a few millimetres of ease as the
      // pectoral fold rises. Fade before the neckline and the waist.
      const ease=smoothstep(Math.abs(x),.04,.086)*smoothstep(z,.003,.048)*
        (1-smoothstep(Math.abs(y-.37),.026,.105));
      const point=points[x>0?2:3];
      point.setZ(i,point.getZ(i)+.0029*ease*depth);
    }
    for(let j=0;j<2;j++){
      const ribs=j===0;
      field(d,x,y,z,ribs);
      if(!d.lengthSq())continue;
      active=true;
      points[j].setXYZ(i,d.x*width*share,d.y*scale*share,d.z*depth*share);
      if(!normal)continue;
      // First-order inverse transpose of the local deformation, retaining
      // the original smooth normals and seam splits of the fitted garment.
      n.fromBufferAttribute(normal,i);
      n.set(n.x*width,n.y*scale,n.z*depth);
      const h=.0005;
      const dx=field(s,x+h,y,z,ribs).sub(d).dot(n);
      const dy=field(s,x,y+h,z,ribs).sub(d).dot(n);
      const dz=field(s,x,y,z+h,ribs).sub(d).dot(n);
      s.set(dx/width,dy/scale,dz/depth).multiplyScalar(-share/h);
      n.fromBufferAttribute(normal,i);
      s.add(n).normalize().sub(n);
      normals[j].setXYZ(i,s.x,s.y,s.z);
    }
  }
  if(!active)return;
  g.morphAttributes={position:points};
  if(normals)g.morphAttributes.normal=normals;
  g.morphTargetsRelative=true;
  return true;
}

// Shorter inhalation, longer passive expiration. Both surfaces use the
// absolute performance clock, including when a portrait is paused or sought.
function volume(seconds){
  // The lead rest clip has three clavicle cycles over twelve seconds.
  const t=seconds/4-Math.floor(seconds/4);
  return smoothstep(t<.41?t/.41:(1-t)/.59,0,1);
}

export function createPosture(root,{native=false,redistribute=true}={}){
  const get=name=>root.getObjectByName(name);
  const hips=get('Hips'),centre=hips?.position.x,chest=get('Spine3'),surfaces=[],saved=[];
  const chain=['Spine','Spine1','Spine2','Spine3'].map(get);
  const shoulders=['Left','Right'].map((side,i)=>({
    side:i===0?1:-1,collar:get(side+'Shoulder'),arm:get(side+'Arm'),
    forearm:get(side+'ForeArm'),hand:get(side+'Hand'),
  })).filter(a=>a.collar&&a.arm&&a.forearm&&a.hand);
  const arms=shoulders.map(createShoulder),layers=[];
  const valid=hips&&chain.every(Boolean);
  let unbind,releaseElbows;
  if(valid){
    const scale=chain.reduce((sum,b)=>sum+b.position.y,0)/.413;
    const width=shoulders.length?
      shoulders.reduce((w,s)=>w+Math.abs(s.arm.position.x+s.collar.position.x),0)/(.149*shoulders.length):scale;
    root.traverse(mesh=>{
      if(!mesh.isSkinnedMesh||!mesh.skeleton||scale<=0)return;
      if(mesh.material.name!=='body'&&mesh.material.userData.this?.toile==null)return;
      layers.push(mesh);
    });
    const {mask,coverage}=sleeveFit(layers,shoulders);
    const measured=native&&ribcage(layers,hips.position,chain);
    unbind=bindShoulders(layers,shoulders,(mesh,geometry)=>{
      mask(mesh,geometry);
      fitSurface(mesh,geometry,hips.position,scale,width||scale,shoulders,measured);
    },{native,redistribute,coverage});
    if(redistribute)releaseElbows=bindElbows(layers,shoulders);
    for(const mesh of layers){
      if(mesh.geometry.morphAttributes.position?.[0]?.name!=='inspire-ribs')continue;
      const {morphTargetInfluences,morphTargetDictionary}=mesh;
      mesh.updateMorphTargets();
      surfaces.push({mesh,weights:mesh.morphTargetInfluences,morphTargetInfluences,morphTargetDictionary});
    }
    for(const bone of [chain[0],chest,...shoulders.flatMap(a=>[a.collar,a.arm,a.forearm,a.hand])])
      saved.push({bone,raw:new Quaternion()});
  }
  const axis=new Vector3(),target=new Vector3(),segment=new Vector3();
  const turn=new Quaternion(),trunk=new Quaternion(),frame=new Quaternion(),old=new Quaternion();
  let posed=false,disposed=false;
  function restore(){
    if(!posed)return;
    for(const {bone,raw} of saved)bone.quaternion.copy(raw);
    for(const {weights} of surfaces)weights.fill(0);
    posed=false;
  }
  // Apply a rotation in the upright frame, passing its inverse to the
  // next joint. This leaves the hand orientation (and fingers) untouched.
  function swing(bone,child,rotation){
    old.copy(frame).multiply(bone.quaternion);
    frame.premultiply(rotation).multiply(bone.quaternion);
    bone.quaternion.multiply(turn.copy(old).invert().multiply(frame));
    child.quaternion.premultiply(turn.copy(frame).invert().multiply(old));
  }
  function settle(bone,child,x,z,rest){
    axis.copy(child.position).applyQuaternion(bone.quaternion).applyQuaternion(frame).normalize();
    const weight=.78*rest*smoothstep(-axis.y,.60,.92);
    target.set(x,-1,z).normalize();
    turn.setFromUnitVectors(axis,target);
    swing(bone,child,turn.slerp(old.identity(),1-weight));
  }
  function update(seconds,moving,breath=1,reach=0,side){
    if(!valid||disposed)return;
    restore();
    for(const {bone,raw} of saved)raw.copy(bone.quaternion);
    posed=true;
    // The walker exposes a continuous gait/immersion weight at starts and stops.
    const rest=1-clamp(Number(moving??false),0,1),amplitude=clamp(breath,0,2);
    const ribs=amplitude*volume(seconds),belly=amplitude*volume(seconds+.17);
    for(const {weights} of surfaces){weights[0]=ribs;weights[1]=belly;}
    trunk.copy(hips.quaternion);
    axis.set(0,0,0);
    for(const b of chain){
      if(b!==chain[0])axis.add(segment.copy(b.position).applyQuaternion(trunk));
      trunk.multiply(b.quaternion);
    }
    if(rest>0){
      // Stack the thorax above the pelvis without shifting the planted
      // feet or changing the orientation driving the gaze.
      target.set(0,1,-.002).normalize();
      turn.setFromUnitVectors(axis.normalize(),target).slerp(old.identity(),1-.75*rest);
      frame.copy(hips.quaternion).invert().multiply(turn).multiply(hips.quaternion);
      chain[0].quaternion.premultiply(frame);
      chest.quaternion.multiply(frame.copy(trunk).invert().multiply(turn.invert()).multiply(trunk));
    }
    for(const {side,collar,arm,forearm,hand} of shoulders){
      frame.copy(trunk);
      const lift=.028*ribs*side;
      turn.setFromAxisAngle(axis.set(0,0,1),lift);
      if(rest>0)turn.multiply(old.setFromAxisAngle(axis.set(0,1,0),-side*.105*rest));
      swing(collar,arm,turn);
      if(rest>0){
        // The supporting leg inclines from the displaced pelvis toward
        // the planted foot. Allow the relaxed thumb to clear that thigh.
        const lean=clamp(side*(centre-hips.position.x),0,.05);
        settle(arm,forearm,(.136+lean)*side,-.017,rest);
        settle(forearm,hand,(.133+lean)*side,.252,rest);
        turn.setFromAxisAngle(axis.set(0,0,1),side*.083);
        hand.quaternion.slerp(frame.invert().multiply(turn),.94*rest);
      }
    }
    for(let i=0;i<arms.length;i++){
      if(rest<1)arms[i].stride(1-rest);
      const opposite=shoulders[i].side>0?'right':'left';
      if(reach>0&&side!==opposite)arms[i].raise(clamp(reach,0,1));
    }
    for(const {side,arm,forearm} of shoulders){
      axis.copy(forearm.position).normalize().applyQuaternion(arm.quaternion);
      const ease=smoothstep(1+axis.y,.008,.67);
      for(const {weights} of surfaces)if(weights.length===4)weights[side>0?2:3]=ease;
    }
  }
  return {restore,update,dispose(){
    if(disposed)return;
    restore();
    releaseElbows?.();
    unbind?.();
    for(const {mesh,morphTargetInfluences,morphTargetDictionary} of surfaces)
      Object.assign(mesh,{morphTargetInfluences,morphTargetDictionary});
    disposed=true;
  }};
}
