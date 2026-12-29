import {Euler,MathUtils,Quaternion,Vector3} from 'three';

// Held feelings in a People export have constant eye tracks. Borrow the
// rest performance (including its irregular double blink) while they play.
export function createGaze(root,rest){
  const lid={value:0},lids=[];
  root.traverse(obj=>{
    const index=obj.morphTargetDictionary?.['eye-blink'];
    if(index!==undefined)lids.push({index,weights:obj.morphTargetInfluences});
  });
  const head=root.getObjectByName('Head');
  const eyes=['eye_left','eye_right'].map(name=>root.getObjectByName(name)).filter(Boolean);
  const blink=rest.tracks.find(t=>t.name.endsWith('.morphTargetInfluences'))?.createInterpolant();
  const scan=rest.tracks.find(t=>t.name==='eye_left.quaternion')?.createInterpolant();
  const direction=new Vector3(),target=new Vector3(),turn=new Quaternion(),offset=new Euler(0,0,0,'YXZ');
  const original=eyes.map(eye=>({q:eye.quaternion.clone(),z:eye.position.z})),scanRotation=new Quaternion();
  // PropertyMixer skips writes when successive samples agree. Restore the
  // raw sample first so held clips and repeated timestamps cannot drift.
  function restore(){
    for(const entry of lids)if(entry.raw!==undefined)entry.weights[entry.index]=entry.raw;
    eyes.forEach((eye,i)=>{
      eye.quaternion.copy(original[i].q);
      eye.position.z=original[i].z;
    });
  }
  function update(camera,seconds,held,walking,focus){
    if(!head||!eyes.length)return;
    const time=seconds%rest.duration,base=blink?.evaluate(time),look=scan?.evaluate(time);
    // In a portrait, acknowledge a nearby observer within a narrow cone.
    // In motion the fixation stays down the path, independent of the camera.
    head.worldToLocal(camera.getWorldPosition(target));
    direction.subVectors(target,eyes[0].position);
    const attention=walking?0:MathUtils.smoothstep(direction.z/Math.max(1.e-6,direction.length()),.84,.97)*
      (1-MathUtils.smoothstep(direction.length(),1.4,3.8));
    // Fixate briefly on either eye of a close observer. Aim for a
    // point in space with both eyes, leaving the authored scan and
    // blink intact. Work in clip time so a pause or seek is repeatable.
    if(attention>0){
      const phase=time/rest.duration;
      const hold=(start,end)=>MathUtils.smoothstep(phase,start,start+.014)-
        MathUtils.smoothstep(phase,end,end+.014);
      const left=hold(.095,.253)+hold(.736,.832),right=hold(.337,.557);
      target.x+=.016*attention*(right-left);
      target.y+=.005*attention*(left+right-2*hold(.602,.68));
    }
    let lower=0;
    eyes.forEach((eye,i)=>{
      original[i].q.copy(eye.quaternion);
      if(focus!==undefined){
        // The live rig already contains the scan. A fixed stare damps
        // the wandering gaze while keeping binocular tracking.
        eye.quaternion.slerp(turn.identity(),.78*focus*attention);
      }else if(look)eye.quaternion.multiply(turn.identity().slerp(scanRotation.fromArray(look),held));
      direction.subVectors(target,eye.position).normalize();
      const yaw=Math.atan2(direction.x,direction.z);
      const pitch=-Math.asin(MathUtils.clamp(direction.y,-1,1));
      offset.set(pitch*attention*.72,yaw*attention*.84-eye.position.x*(1-attention)/3.4,0);
      eye.quaternion.premultiply(turn.setFromEuler(offset));
      lower+=eye.quaternion.x/eyes.length;
    });
    for(const entry of lids){
      const {weights,index}=entry;
      entry.raw=weights[index];
      const closure=MathUtils.clamp(entry.raw+(focus===undefined?held*(base?.[index]??0):0),0,1);
      // The held smile already raises the lower lid. A second resting
      // closure here would make the pupil disappear behind the lashes.
      const posed=MathUtils.smoothstep(entry.raw,.04,.22)*held;
      const follow=MathUtils.clamp(.145-.123*posed+1.15*lower,.012,.28);
      lid.value=weights[index]=closure+(1-closure)*follow;
    }
    // A linear morph travels along a chord of the eyeball. Allow for the
    // raised cornea under the closing lid, especially on an oblique gaze.
    // Peak intrusion is earlier than a full blink. A smile can already
    // press the centre of the upper lid into the cornea at 30% closure.
    const inset=.00123*MathUtils.smoothstep(lid.value,.13,.43)
      +.00087*MathUtils.smoothstep(lid.value,.36,.83);
    for(const eye of eyes)eye.position.z-=inset;
  }
  return {lid,restore,update};
}
