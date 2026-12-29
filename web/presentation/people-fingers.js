// The GLB already has flexion in its bone offsets. Angles below are
// additional rotations in that frame. No translations or phalanx scaling.
import {MathUtils,Matrix4,Quaternion,SkinnedMesh,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const q=()=>new Quaternion();
const flex=value=>Number.isFinite(value)?clamp(value,0,1):0;

export function hasFingerPose(action){
  return !!(flex(action.fingers)||flex(action.pinch)||action.digits&&Object.values(action.digits).some(flex));
}

// Sample the exported skin rather than assuming a ratio between bone
// length and fingertip thickness. Fit only when first asked to pinch or
// hold a tool. Never bake the previous frame's soft-tissue offsets.
function handSurface(root,hand){
  let body;
  root.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')body=o;});
  if(!body)return;
  const {skinIndex}=body.geometry.attributes,points=new Map();
  for(let i=0;i<skinIndex.count;i++){
    const bone=body.skeleton.bones[skinIndex.getX(i)];
    if(!bone.name.startsWith(hand.name))continue;
    if(!points.has(bone))points.set(bone,[]);
    points.get(bone).push(i);
  }
  root.updateWorldMatrix(true,true);
  const local=new Matrix4();
  return {
    of:bone=>points.get(bone)??[],
    frame(reference){local.copy(reference.matrixWorld).invert().multiply(body.matrixWorld);},
    sample(i,p){return SkinnedMesh.prototype.getVertexPosition.call(body,i,p).applyMatrix4(local);},
  };
}

// A convex pad support test along the thumb-index closing direction.
// At every bisection step, the lower bound is an actual separating plane.
function padGap(a,b){
  const n=v(0,1,-.4).normalize(),delta=v();
  let best=-Infinity;
  for(let i=0;i<20;i++){
    let lo=Infinity,hi=-Infinity,p,q;
    for(const point of a)if(point.dot(n)<lo){lo=point.dot(n);p=point;}
    for(const point of b)if(point.dot(n)>hi){hi=point.dot(n);q=point;}
    best=Math.max(best,lo-hi);
    // Closest point on the chord between successive Minkowski supports.
    if(!i){delta.subVectors(p,q);n.copy(delta).normalize();continue;}
    const direction=v().subVectors(p,q).sub(delta);
    const t=clamp(-delta.dot(direction)/Math.max(direction.lengthSq(),1e-16),0,1);
    if(t<1e-6)break;
    delta.addScaledVector(direction,t);
    n.copy(delta).normalize();
  }
  return best;
}

function calibratePinch(root,hand,thumb,index,sign){
  const skin=handSurface(root,hand);
  if(!skin)return;
  const a=skin.of(thumb.bones[2]),b=skin.of(index.bones[2]);
  if(!a.length||!b.length)return;
  skin.frame(hand);
  const bones=thumb.bones.concat(index.bones);
  const saved=bones.map(b=>b.quaternion.clone());
  const pads=b.map(()=>v());
  function turn(digit){
    digit.bones.forEach((b,i)=>b.quaternion.copy(digit.opposition[i]));
    digit.bones[0].updateMatrixWorld(true);
  }
  turn(thumb);
  const fixed=a.map(i=>skin.sample(i,v()));
  function set(amount){
    const hinge=v(-sign*.15*amount,0,1).normalize();
    index.opposition[0].setFromAxisAngle(hinge,-sign*(.09+.19*amount));
    index.opposition[1].setFromAxisAngle(hinge,-sign*(.86+.09*amount));
    index.opposition[2].setFromAxisAngle(hinge,-sign*.53);
  }
  let lo=0,hi=1;
  for(let i=0;i<10;i++){
    const amount=(lo+hi)*.5;
    set(amount);
    turn(index);
    b.forEach((id,j)=>skin.sample(id,pads[j]));
    if(padGap(fixed,pads)>.00055)lo=amount;else hi=amount;
  }
  set(lo);
  bones.forEach((b,i)=>b.quaternion.copy(saved[i]));
  hand.updateMatrixWorld(true);
}

// Phase offsets mimic the cascade of the ulnar digits. DIP flexion
// follows the PIP through the extensor mechanism. Thumb opposition uses
// the oblique axes of its CMC, MCP and IP, reflected for the other side.
const limits={
  Index:[.81,1.25,.77,.067,0],
  Middle:[.865,1.12,.76,.041,.045],
  Ring:[.94,1.11,.60,.018,.103],
  Pinky:[.87,1.13,.61,0,.165],
  Thumb:[.48,.57,1.06,0,0],
};
export function createFingers(root,hand,transverse,sign){
  const thumbAxes=[v(-.135,-sign*.637,-sign*.759),v(.291,-sign*.827,sign*.48),v(.97,sign*.4,sign*.17)];
  const across=transverse.clone().lerp(v(0,0,1),.73).normalize();
  const digits=[];
  for(const [name,[mcp,pip,dip,delay,cup]] of Object.entries(limits)){
    const bones=[1,2,3].map(i=>hand.getObjectByName(hand.name+name+i));
    if(!bones.every(Boolean))continue;
    const thumb=name==='Thumb',axis=across.clone();
    axis.y-=cup;
    axis.normalize();
    const target=[mcp,pip,dip].map((angle,i)=>q().setFromAxisAngle(
      thumb?thumbAxes[i].normalize():axis,thumb?angle:-sign*angle));
    let opposition;
    if(thumb)opposition=[.43,.57,.97].map((angle,i)=>q().setFromAxisAngle(
      i===2?v(.7,sign*.5,sign*.35).normalize():thumbAxes[i],angle));
    if(name==='Index')opposition=[.2,.91,.53].map(angle=>q().setFromAxisAngle(axis,-sign*angle));
    digits.push({key:name.toLowerCase(),bones,target,opposition,delay,thumb});
  }
  const thumb=digits.find(d=>d.thumb),index=digits.find(d=>d.key==='index');
  const middle=digits.find(d=>d.key==='middle');
  const rotation=q(),abduction=q(),lateral=v(1);
  let fitted=false;
  return action=>{
    const requested=thumb&&index?flex(action.pinch):0;
    const closure=flex(action.fingers);
    const finger=d=>d?flex(action.digits?.[d.key]??closure):0;
    // Open a path outside the index before opposing a previously closed
    // thumb. Directly blending the endpoints cuts through the index.
    const transition=.47*Math.max(finger(index),finger(thumb));
    const pinch=smoothstep(requested,transition,1);
    const release=transition?1-smoothstep(requested,0,transition):1;
    const lead=finger(index)*release;
    const long=Math.min(finger(middle),1-.3*smoothstep(requested,0,.4));
    if(pinch&&!fitted){
      calibratePinch(root,hand,thumb,index,sign);
      fitted=true;
    }
    for(const d of digits){
      const amount=d===middle?long:finger(d)*(d.opposition?release:1);
      const start=d.thumb ? .58*lead : d.delay;
      const mcp=smoothstep(amount,start,1);
      const pip=smoothstep(amount,start+.045,1);
      const dip=.58*pip+.42*smoothstep(amount,start+.12,1);
      for(let j=0;j<3;j++){
        rotation.identity().slerp(d.target[j],j===0?mcp:j===1?pip:dip);
        // Keep the thumb clear while the index sweeps past the thenar pad.
        if(d.thumb&&!j){
          const open=smoothstep(lead,.31,.66)*(1-smoothstep(lead,.71,1));
          const spread=Math.max(.65*smoothstep(lead,.26,.76)-.22*smoothstep(lead,.86,1),
            .48*smoothstep(long,.54,.88));
          rotation.premultiply(abduction.setFromAxisAngle(thumbAxes[0],.11*open));
          rotation.premultiply(abduction.setFromAxisAngle(lateral,-spread));
        }
        if(pinch&&d.opposition)rotation.slerp(d.opposition[j],pinch);
        d.bones[j].quaternion.multiply(rotation);
      }
    }
  };
}

// Fit palm offset and the five angular synergies to the 26–32 mm tapered
// handle. A fixed-size prop should not get smaller on a shorter actor.
export function fitHandle(root,hand,socket,inward,chains){
  const skin=handSurface(root,hand);
  if(!skin)return;
  const point=v(),palm=skin.of(hand);
  if(!palm.length)return;
  function gap(ids){
    let min=Infinity;
    for(const i of ids){
      const {x,y,z}=skin.sample(i,point);
      const radius=.013+.003*(y+.0875)/.159;
      min=Math.min(min,Math.max(Math.hypot(x,z)-radius,Math.abs(y+.008)-.0795));
    }
    return min;
  }
  // The caller restores the incoming animation after this calibration.
  const fingers=chains.flat();
  for(const joint of fingers)joint.bone.quaternion.copy(joint.turn);
  hand.updateMatrixWorld(true);
  skin.frame(socket);
  socket.position.addScaledVector(inward,clamp(.00079-gap(palm),-.005,.005));
  socket.updateMatrixWorld(true);
  skin.frame(socket);
  for(const chain of chains){
    const ids=chain.flatMap(j=>skin.of(j.bone));
    if(!ids.length)continue;
    function apply(change){
      for(const j of chain)j.bone.quaternion.setFromAxisAngle(j.axis,j.angle+change*j.rate);
      chain[0].bone.updateMatrixWorld(true);
    }
    let lo=-.18,hi=.18;
    for(let i=0;i<10;i++){
      const delta=.5*(lo+hi);
      apply(delta);
      if(gap(ids)>.00073)lo=delta;else hi=delta;
    }
    apply(lo);
    for(const j of chain)j.turn.copy(j.bone.quaternion);
  }
}
