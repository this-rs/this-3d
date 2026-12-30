// The GLB already has flexion in its bone offsets. Angles below are
// additional rotations in that frame. No translations or phalanx scaling.
import {MathUtils,Matrix4,Quaternion,SkinnedMesh,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const q=()=>new Quaternion();
const flex=value=>Number.isFinite(value)?clamp(value,0,1):0;

export function hasFingerPose(action){
  return !!(flex(action.squeeze)||flex(action.fingers)||flex(action.pinch)||action.digits&&Object.values(action.digits).some(flex));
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

// The relaxed closure lets the tips hover. A load-bearing fist folds the
// PIP and DIP farther around the palm, gathering the fingers before the
// thumb crosses them. Offsets from the cascade are radians about the
// reflected hand axes. The oblique thumb has its own opposition path.
// Distribute flexion towards the IP joints. Rotating the metacarpal
// heads too far first traps the proximal skin in the interdigital webs.
const loose={
  index:[-.04,0,0],middle:[-.395,.18,.08],
  ring:[-.52,.21,.23],pinky:[-.38,.15,.15],
};
// The last two columns add MCP excursion and adduction only in the
// power grip. Share the extra bend with the PIP so the tips stay clear.
const power={
  index:[-.04,.17,.23,.05,.033],middle:[-.465,.445,.40,.12,0],
  ring:[-.50,.42,.46,.08,-.02],pinky:[-.42,.31,.25,.11,-.09],
};
function flexTarget(digit,sign,profile,bias=0){
  const turn=q();
  const adjust=(axis,a)=>turn.setFromAxisAngle(axis,a);
  const x=v(1),y=v(0,-sign),z=v(0,0,-sign);
  const target=digit.target.map(t=>t.clone());
  if(digit.thumb){
    if(profile===loose)return target;
    target[0].premultiply(adjust(x,-.48)).premultiply(adjust(z,.02-bias));
    target[1].premultiply(adjust(x,.29));
    target[2].premultiply(adjust(y,.10)).premultiply(adjust(x,.17));
  }else{
    const [base,proximal,distal,inc,aim]=profile[digit.key];
    target[0].premultiply(adjust(z,base));
    if(digit.key==='index')target[0].premultiply(adjust(y,-.10));
    if(profile===power){
      target[0].premultiply(adjust(z,inc)).premultiply(adjust(x,aim));
      target[1].premultiply(adjust(z,-.52*inc));
    }
    target[1].premultiply(adjust(z,proximal+bias));
    target[2].premultiply(adjust(z,distal+.66*bias));
  }
  return target;
}

// At first use, fit the pads to the individual deformed hand in bind
// coordinates. A local palm patch avoids bridging the hollow of the palm
// with its convex hull. Then close the thumb onto the already fitted index.
function fitFist(root,hand,digits,sign){
  const skin=handSurface(root,hand);
  for(const d of digits)d.fist=flexTarget(d,sign,power);
  if(!skin)return;
  skin.frame(hand);
  const bones=digits.flatMap(d=>d.bones);
  const saved=bones.map(b=>b.quaternion.clone());
  const sample=i=>skin.sample(i,v());
  const apply=d=>{
    d.bones.forEach((b,j)=>b.quaternion.copy(d.fist[j]));
    d.bones[0].updateMatrixWorld(true);
  };
  for(const d of digits)apply(d);
  const palm=skin.of(hand).map(sample);
  for(const d of digits){
    const ids=skin.of(d.bones[2]);
    if(!ids.length)continue;
    const points=ids.map(sample);
    function patch(scale){
      let centre,best=Infinity;
      for(const a of points)for(const b of palm){
        const dist=a.distanceToSquared(b);
        if(dist<best){best=dist;centre=b;}
      }
      const radius=scale*d.bones[1].position.length();
      return palm.filter(p=>p.distanceToSquared(centre)<radius*radius);
    }
    let against;
    if(d.thumb){
      const index=digits.find(u=>u.key==='index');
      if(!index)continue;
      against=index.bones.flatMap(b=>skin.of(b)).map(sample);
    }else{
      if(!palm.length)continue;
      against=patch(.245);
    }
    const scope=d.thumb ? .165 : .072;
    function evaluate(delta){
      d.fist=flexTarget(d,sign,power,delta);
      apply(d);
      ids.forEach((id,j)=>skin.sample(id,points[j]));
    }
    function close(){
      let lo=-scope,hi=scope;
      for(let i=0;i<8;i++){
        const delta=.5*(lo+hi);
        evaluate(delta);
        if(padGap(points,against)>(d.thumb ? .00053 : .00041))lo=delta;else hi=delta;
      }
      return hi===scope&&!d.thumb?null:lo;
    }
    let lo=against.length>=4?close():null;
    // A deeply curled pad can select the slope beside its target and
    // miss the palm entirely. If no contact brackets the upper limit,
    // reacquire a broader support from the open side of the approach.
    if(!d.thumb&&lo===null)for(const radius of [.32,.40]){
      evaluate(-scope);
      against=patch(radius);
      if(against.length>=4)lo=close();
      if(lo!==null)break;
    }
    d.fist=flexTarget(d,sign,power,lo??0);
    apply(d);
  }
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
    const digit={key:name.toLowerCase(),bones,target,opposition,delay,thumb};
    digit.loose=flexTarget(digit,sign,loose);
    digits.push(digit);
  }
  const thumb=digits.find(d=>d.thumb),index=digits.find(d=>d.key==='index');
  const middle=digits.find(d=>d.key==='middle');
  const rotation=q(),abduction=q(),lateral=v(1);
  let fitted=false,loaded=false;
  return action=>{
    const squeeze=flex(action.squeeze);
    if(squeeze&&!loaded){
      fitFist(root,hand,digits,sign);
      loaded=true;
    }
    const requested=thumb&&index?flex(action.pinch)*(1-smoothstep(squeeze,0,.32)):0;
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
      // An independently curled middle finger has to clear the web of
      // the extended index. Abduct a few degrees and let the IP joints
      // supply most of the curl while its metacarpal neighbour is still.
      const separate=d===middle?smoothstep(long-lead,.04,.55)*smoothstep(long,.25,.5):0;
      // A curling index next to an extended middle finger borrows
      // excursion from the MCP, sharing it between both IP joints.
      const isolated=d===index?smoothstep(lead-long,.35,.82)*(1-smoothstep(squeeze,0,.25)):0;
      const mcp=(1-.64*separate)*smoothstep(amount,start,d.key==='pinky' ? .82 : 1)-.18*isolated;
      const pip=smoothstep(amount,start+.045,1)+.07*isolated;
      const dip=.58*pip+.42*smoothstep(amount,start+.12,1)+.025*isolated;
      let spread=0;
      for(let j=0;j<3;j++){
        rotation.identity().slerp(d.loose[j],j===0?mcp:j===1?pip:dip);
        // Keep the thumb clear while the index sweeps past the thenar pad.
        if(d.thumb&&!j){
          const open=smoothstep(lead,.31,.66)*(1-smoothstep(lead,.71,1));
          spread=Math.max(.65*smoothstep(lead,.26,.76)-.22*smoothstep(lead,.86,1),
            .48*smoothstep(long,.54,.88));
          rotation.premultiply(abduction.setFromAxisAngle(thumbAxes[0],.11*open));
          rotation.premultiply(abduction.setFromAxisAngle(lateral,-spread));
        }
        if(separate&&!j)rotation.premultiply(abduction.setFromAxisAngle(lateral,.07*separate));
        if(pinch&&d.opposition)rotation.slerp(d.opposition[j],pinch);
        if(squeeze){
          const stage=d.thumb ? .57 : d.delay;
          const amount=smoothstep(squeeze,stage+.035*j,d.thumb?1:.90);
          rotation.slerp(d.fist[j],amount);
          if(d.thumb&&!j){
            const open=smoothstep(squeeze,.2,.53)*(1-smoothstep(squeeze,.57,.97));
            // The relaxed grip may already have cleared the index.
            // Add only the missing excursion of this same thumb axis.
            const extra=Math.max(0,.46*open-spread);
            rotation.premultiply(abduction.setFromAxisAngle(lateral,-extra));
          }
        }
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
