import {BufferAttribute,MathUtils,Quaternion,Vector3} from 'three';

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

function breathingSurface(mesh,origin,scale){
  const g=mesh.geometry,{position,normal,skinIndex,skinWeight}=g.attributes;
  if(!position||!skinIndex||!skinWeight||Object.keys(g.morphAttributes).length)return;
  const trunk=mesh.skeleton.bones.map(b=>/^(Hips|Spine[0-3]?|LeftShoulder|RightShoulder)$/.test(b.name));
  const attr=name=>{
    const a=new BufferAttribute(new Float32Array(position.count*3),3);
    a.name=name;
    return a;
  };
  const names=['inspire-ribs','inspire-abdomen'];
  const points=names.map(attr),normals=normal&&names.map(attr);
  const n=new Vector3(),p=new Vector3(),d=new Vector3(),s=new Vector3();
  let active=false;
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i).sub(origin).divideScalar(scale);
    const {x,y,z}=p;
    if(y<-.05||y>.472)continue;
    let share=0;
    for(let k=0;k<4;k++)if(trunk[skinIndex.getComponent(i,k)])share+=skinWeight.getComponent(i,k);
    if(share<=0)continue; // Arms can occupy the same vertical band.
    for(let j=0;j<2;j++){
      const ribs=j===0;
      offset(d,x,y,z,ribs);
      if(!d.lengthSq())continue;
      active=true;
      points[j].setXYZ(i,d.x*scale*share,d.y*scale*share,d.z*scale*share);
      if(!normal)continue;
      // First-order inverse transpose of the local deformation, retaining
      // the original smooth normals and seam splits of the fitted garment.
      n.fromBufferAttribute(normal,i);
      const h=.0005;
      const dx=offset(s,x+h,y,z,ribs).sub(d).dot(n);
      const dy=offset(s,x,y+h,z,ribs).sub(d).dot(n);
      const dz=offset(s,x,y,z+h,ribs).sub(d).dot(n);
      s.set(dx,dy,dz).multiplyScalar(-share/h).add(n).normalize().sub(n);
      normals[j].setXYZ(i,s.x,s.y,s.z);
    }
  }
  if(!active)return;
  const {morphAttributes,morphTargetsRelative}=g;
  const {morphTargetInfluences,morphTargetDictionary}=mesh;
  g.morphAttributes={position:points};
  if(normals)g.morphAttributes.normal=normals;
  g.morphTargetsRelative=true;
  mesh.updateMorphTargets();
  return {weights:mesh.morphTargetInfluences,dispose(){
    Object.assign(mesh,{morphTargetInfluences,morphTargetDictionary});
    Object.assign(g,{morphAttributes,morphTargetsRelative});
  }};
}

// Shorter inhalation, longer passive expiration. Both surfaces use the
// absolute performance clock, including when a portrait is paused or sought.
function volume(seconds){
  // The lead rest clip has three clavicle cycles over twelve seconds.
  const t=seconds/4-Math.floor(seconds/4);
  return smoothstep(t<.41?t/.41:(1-t)/.59,0,1);
}

export function createPosture(root){
  const get=name=>root.getObjectByName(name);
  const hips=get('Hips'),centre=hips?.position.x,chest=get('Spine3'),surfaces=[],saved=[];
  const chain=['Spine','Spine1','Spine2','Spine3'].map(get);
  const shoulders=['Left','Right'].map((side,i)=>({
    side:i===0?1:-1,collar:get(side+'Shoulder'),arm:get(side+'Arm'),
    forearm:get(side+'ForeArm'),hand:get(side+'Hand'),
  })).filter(a=>a.collar&&a.arm&&a.forearm&&a.hand);
  const valid=hips&&chain.every(Boolean);
  if(valid){
    const scale=chain.reduce((sum,b)=>sum+b.position.y,0)/.413;
    root.traverse(mesh=>{
      if(!mesh.isSkinnedMesh||!mesh.skeleton||scale<=0)return;
      if(mesh.material.name!=='body'&&mesh.material.userData.this?.toile==null)return;
      const surface=breathingSurface(mesh,hips.position,scale);
      if(surface)surfaces.push(surface);
    });
    for(const bone of [chain[0],chest,...shoulders.flatMap(a=>[a.collar,a.arm,a.forearm,a.hand])])
      saved.push({bone,raw:new Quaternion()});
  }
  const axis=new Vector3(),target=new Vector3(),segment=new Vector3();
  const turn=new Quaternion(),trunk=new Quaternion(),frame=new Quaternion(),old=new Quaternion();
  let posed=false,disposed=false;
  function restore(){
    if(!posed)return;
    for(const {bone,raw} of saved)bone.quaternion.copy(raw);
    for(const {weights} of surfaces)weights[0]=weights[1]=0;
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
  function update(seconds,moving,breath=1){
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
  }
  return {restore,update,dispose(){
    if(disposed)return;
    restore();
    for(const s of surfaces)s.dispose();
    disposed=true;
  }};
}
