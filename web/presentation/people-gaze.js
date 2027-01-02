import {cornealContact} from './people-lid.js';
import {Euler,MathUtils,Quaternion,Vector3} from 'three';

const {smoothstep,clamp}=MathUtils;

// Address each fixation directly by elapsed time. The actor can pause,
// seek and loop the source performance without restarting this sequence.
function sample(slot,channel){
  const n=Math.sin(slot*53.71+channel*27.33)*43758.5453;
  return n-Math.floor(n);
}

// Offsets in metres at the observer's face. Mostly eye contact, sometimes
// a look at the mouth or a glance just past one side of the face.
function fixation(point,slot){
  if(slot<0)return point.setScalar(0);
  const choice=sample(slot,3),side=sample(slot,2)-.5;
  if(choice<.56)return point.set((choice<.28?-1:1)*(.033+.012*side),.012*sample(slot,4),0);
  if(choice<.78)return point.set(.026*side,-.053-.022*sample(slot,4),0);
  if(choice<.9)return point.setScalar(0);
  return point.set(Math.sign(side)*.105,-.034+.064*sample(slot,4),0);
}

const interval=.94;
function onset(slot){
  return slot*interval+.16+.51*sample(slot,1);
}

// The eyes lead. Small changes of contact seldom recruit the neck as
// much as looking down or away. Keep the opening portrait at its authored angle.
function headAngles(angles,slot){
  if(slot<=0)return angles.setScalar(0);
  fixation(angles,slot);
  const {x,y}=angles;
  const gain=.43+.32*sample(slot,6);
  return angles.set(-y*gain,x*gain,x*(sample(slot,7)-.5)*.49);
}

function saccade(point,next,slot,elapsed){
  fixation(point,slot-1);
  if(elapsed<=0)return;
  fixation(next,slot);
  const distance=point.distanceTo(next);
  // A larger jump takes longer and can land short. A small secondary
  // saccade corrects it after a quiet interval, without spring motion.
  const duration=.038+.26*distance;
  const correction=.14*smoothstep(distance,.025,.095);
  const settle=.13+.069*sample(slot,5);
  if(elapsed>=settle+.033)point.copy(next);
  else point.lerp(next,(1-correction)*smoothstep(elapsed,0,duration)
    +correction*smoothstep(elapsed,settle,settle+.033));
}

// Held feelings in a People export have constant eye tracks. Borrow the
// rest performance (including its irregular double blink) while they play.
export function createGaze(root,rest){
  const lid={value:0},lids=[];
  root.traverse(obj=>{
    const index=obj.morphTargetDictionary?.['eye-blink'];
    if(index!==undefined)lids.push({index,weights:obj.morphTargetInfluences});
  });
  const head=root.getObjectByName('Head');
  const neck=head?.parent?.name==='Neck'?head.parent:null;
  const joints=neck?[neck,head].map(bone=>({bone,raw:bone.quaternion.clone()})):[];
  const eyes=['eye_left','eye_right'].map(name=>root.getObjectByName(name)).filter(Boolean);
  const contact=cornealContact(root,eyes);
  const track=rest.tracks.find(t=>t.name.endsWith('.morphTargetInfluences'));
  const blink=track?.createInterpolant();
  const scans=eyes.map(eye=>rest.tracks.find(t=>t.name===eye.name+'.quaternion')?.createInterpolant());
  const direction=new Vector3(),target=new Vector3(),turn=new Quaternion(),offset=new Euler(0,0,0,'YXZ');
  const centre=new Vector3(),point=new Vector3(),next=new Vector3();
  const original=eyes.map(eye=>({q:eye.quaternion.clone(),z:eye.position.z})),scanRotation=new Quaternion();
  // Only a live gait change needs a crossfade. A seek or a new pose on
  // a paused frame takes its requested weight immediately. Interpolate
  // the additive gesture, never the walker's current bone rotations.
  let previous,from,goal,weight,startFade;
  function restWeight(seconds,walking){
    const target=walking?0:1,dt=seconds-previous;
    if(previous===undefined||dt<0||dt>=.25||(dt===0&&goal!==target)){
      from=goal=target;
      startFade=seconds;
    }else if(target!==goal){
      from=weight;
      goal=target;
      startFade=previous;
    }
    previous=seconds;
    const t=smoothstep(seconds,startFade,startFade+(walking ? .19 : .24));
    weight=MathUtils.lerp(from,goal,t);
    return weight;
  }
  function followFixation(seconds,slot,resting){
    if(!joints.length)return;
    for(const {bone,raw} of joints)raw.copy(bone.quaternion);
    if(!resting)return;
    // A turn may finish after the slot boundary. Select the most recent
    // onset and finish by the next one, even for closely spaced glances.
    if(seconds<onset(slot))slot--;
    if(slot<=0)return;
    const start=onset(slot),delay=.095+.046*sample(slot,8);
    const end=Math.min(onset(slot+1),start+.42+.22*sample(slot,9));
    headAngles(point,slot-1).lerp(headAngles(next,slot),smoothstep(seconds,start+delay,end));
    for(const {bone} of joints){
      const share=resting*(bone===neck ? .34 : .66);
      offset.set(point.x*share,point.y*share,point.z*share);
      bone.quaternion.multiply(turn.setFromEuler(offset));
    }
  }
  // Reserve space around the authored closures, including across a loop.
  const closures=[];
  if(track&&lids.length){
    const stride=track.getValueSize();
    track.times.forEach((time,i)=>{
      if(track.values[i*stride+lids[0].index]>.04)closures.push(time);
    });
  }
  function briefBlink(slot,start,elapsed){
    if(slot%3!==2||sample(slot,4)>.65||elapsed<-.056||elapsed>.18)return 0;
    const time=start%rest.duration;
    if(closures.some(t=>Math.abs(t-time)<1.05||Math.abs(t-time)>rest.duration-1.05))return 0;
    // Brief partial blink on a change of attention. The lid drops faster
    // than it opens. Keep full, deliberate blinks from the performance.
    const depth=.52+.43*sample(slot,2);
    return depth*(smoothstep(elapsed,-.056,.014)-smoothstep(elapsed,.029,.12+.06*sample(slot,5)));
  }
  // PropertyMixer skips writes when successive samples agree. Restore the
  // raw sample first so held clips and repeated timestamps cannot drift.
  function restore(){
    for(const {bone,raw} of joints)bone.quaternion.copy(raw);
    for(const entry of lids)if(entry.raw!==undefined)entry.weights[entry.index]=entry.raw;
    eyes.forEach((eye,i)=>{
      eye.quaternion.copy(original[i].q);
      eye.position.z=original[i].z;
    });
  }
  function update(camera,seconds,held,walking,focus){
    if(!head||!eyes.length)return;
    const time=seconds%rest.duration,base=blink?.evaluate(time);
    const slot=Math.floor(seconds/interval),start=onset(slot);
    const elapsed=seconds-start;
    const extra=briefBlink(slot,start,elapsed);
    // In a portrait, acknowledge a nearby observer within comfortable ocular reach.
    // In motion the fixation stays down the path, independent of the camera.
    const resting=restWeight(seconds,walking);
    followFixation(seconds,slot,resting);
    head.worldToLocal(camera.getWorldPosition(target));
    centre.copy(eyes[0].position).lerp(eyes[eyes.length-1].position,.5);
    direction.subVectors(target,centre);
    const distance=direction.length();
    const attention=resting*smoothstep(direction.z/Math.max(1.e-6,distance),.705,.988)*
      (1-smoothstep(distance,1.4,3.8));
    saccade(point,next,slot,elapsed);
    // Keep a comfortable convergence distance in very tight close-ups.
    // Away from the observer, retain a small independent search at rest.
    if(attention>0){
      direction.setLength(Math.max(.52,distance));
      target.addVectors(centre,direction).add(point);
    }
    const search=(resting-attention)/1.45;
    let lower=0;
    eyes.forEach((eye,i)=>{
      original[i].q.copy(eye.quaternion);
      const look=(scans[i]??scans[0])?.evaluate(time);
      if(focus!==undefined){
        // The live rig already contains the scan. A fixed stare damps
        // the wandering gaze while keeping binocular tracking.
        eye.quaternion.slerp(turn.identity(),.78*focus*attention);
      }else if(look)eye.quaternion.multiply(turn.identity().slerp(scanRotation.fromArray(look),held));
      direction.subVectors(target,eye.position).normalize();
      const yaw=Math.atan2(direction.x,direction.z);
      const pitch=-Math.asin(clamp(direction.y,-1,1));
      offset.set(pitch*attention*.72-point.y*search,
        yaw*attention*.84-eye.position.x*(1-attention)/3.4+point.x*search,0);
      eye.quaternion.premultiply(turn.setFromEuler(offset));
      // Vertical component of the optical axis, independent of quaternion
      // sign. The shared upper lid follows the mean pitch of both eyes.
      lower-=direction.set(0,0,1).applyQuaternion(eye.quaternion).y/eyes.length;
    });
    for(const entry of lids){
      const {weights,index}=entry;
      entry.raw=weights[index];
      const closure=clamp(entry.raw+(focus===undefined?held*(base?.[index]??0):0),0,1);
      // The held smile already raises the lower lid. A second resting
      // closure here would make the pupil disappear behind the lashes.
      const posed=smoothstep(entry.raw,.04,.22)*held;
      const follow=clamp(.116-.094*posed+.74*lower,.012,.28);
      lid.value=weights[index]=1-(1-closure)*(1-extra)*(1-follow);
    }
    // A linear morph travels along a chord of the eyeball. Allow for the
    // raised cornea under the closing lid, especially on an oblique gaze.
    // Peak intrusion is earlier than a full blink. A smile can already
    // press the centre of the upper lid into the cornea at 30% closure.
    const inset=.00123*smoothstep(lid.value,.13,.43)
      +.00087*smoothstep(lid.value,.36,.83);
    for(const eye of eyes)eye.position.z-=inset;
    contact.update();
  }
  return {lid,restore,update,uniforms:contact.uniforms};
}
