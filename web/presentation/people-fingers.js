// The GLB already has flexion in its bone offsets. Angles below are
// additional rotations in that frame. No translations or phalanx scaling.
import {recruitHand} from './people-tendons.js';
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
// Against Ultraleap's tracked Fist.asset pose the long digits bent
// too far at the PIP/DIP and too little at the base. Transfer part of
// the arc to the MCP, then solve the remaining motion against the actual
// skin. A tracked pose is a reference, not a universal joint limit.
// https://github.com/ultraleap/UnityPlugin/blob/08ea531c78d70364ae13d3a02467bbcb6404d582/Packages/Tracking/Core/Runtime/Prefabs/Pose%20Detection/HandPoses/Fist.asset
const power={
  index:[-.04,.154,.203,.12,-.101],middle:[-.465,.4215,.3525,.235,0],
  ring:[-.50,.394,.389,.24,-.02],pinky:[-.42,.29,.195,.255,-.09],
};
// The finger fan converges longitudinally towards the scaphoid.
// Axial MCP roll reorients the flexion plane before the smaller PIP
// correction. A single rotation about the palm normal leaves the distal
// segments splayed even when the interdigital webs already touch.
const gather={index:[.16,-.065],middle:[0,0],ring:[-.035,.025],pinky:[-.085,.04]};
// Clearance on the unloaded contact cage, in metres. The index bears
// on the thenar roll (which moves as the thumb opposes), the middle and
// ring fingers enter the hollow of the palm, and the little finger rests
// on the hypothenar rim. These margins precede the live tissue offsets.
const margin={thumb:.00044,index:.00139,middle:.00024,ring:.00027,pinky:.00065};
function flexTarget(digit,sign,profile,bias=0,reserve=0){
  const turn=q();
  const adjust=(axis,a)=>turn.setFromAxisAngle(axis,a);
  const x=v(1),y=v(0,-sign),z=v(0,0,-sign);
  const target=digit.target.map(t=>t.clone());
  if(digit.thumb){
    if(profile===loose)return target;
    // The saddle joint and MCP roll the metacarpal over the index
    // before IP flexion seats the tip towards the middle finger.
    target[0].premultiply(adjust(x,-.431)).premultiply(adjust(z,.02-bias)).premultiply(adjust(y,.12));
    target[1].premultiply(adjust(x,.833)).premultiply(adjust(y,-.036)).premultiply(adjust(z,-.101));
    target[2].premultiply(adjust(y,.511)).premultiply(adjust(x,.374)).premultiply(adjust(z,.104));
  }else{
    const [base,proximal,distal,inc,aim]=profile[digit.key];
    target[0].premultiply(adjust(z,base));
    if(digit.key==='index')target[0].premultiply(adjust(y,-.10));
    if(profile===power){
      const [roll,tilt]=gather[digit.key];
      const excursion=inc-reserve;
      target[0].premultiply(adjust(y,roll));
      target[1].premultiply(adjust(x,tilt));
      target[0].premultiply(adjust(z,excursion)).premultiply(adjust(x,aim));
      target[1].premultiply(adjust(z,-.52*excursion));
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
  // Reserve four degrees for the interdigital tissue only when the
  // pad fit below can transfer the remaining curl to the IP joints.
  const fit=(d,bias=0)=>flexTarget(d,sign,power,bias,
    skin?.of(hand).length&&skin.of(d.bones[2]).length ? .069 : 0);
  for(const d of digits)d.fist=fit(d);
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
    let against,shaft,proximal,other;
    if(d.thumb){
      const index=digits.find(u=>u.key==='index');
      if(!index)continue;
      against=index.bones.flatMap(b=>skin.of(b)).map(sample);
      const middle=digits.find(u=>u.key==='middle');
      other=middle?.bones.flatMap(b=>skin.of(b)).map(sample);
      // A correctly seated tip alone cannot exclude a collision of
      // the proximal thumb with the index, or the tip with the middle.
      shaft=skin.of(d.bones[1]);
      proximal=shaft.map(sample);
    }else{
      if(!palm.length)continue;
      // A shorter proximal phalanx must still span the ulnar rim.
      against=patch(d.key==='pinky' ? .36 : .245);
    }
    // A broad radial ray bears farther from the thenar roll. Reduce
    // the unloaded margin as the width / length ratio increases.
    const {y,z}=d.bones[0].position;
    const spread=Math.abs(z)/Math.max(1e-6,Math.abs(y));
    const gap=margin[d.key]-(d.key==='index' ? .00071*smoothstep(spread,.43,.46) : 0);
    const scope=d.thumb ? .34 : .15;
    function evaluate(delta){
      d.fist=fit(d,delta);
      apply(d);
      ids.forEach((id,j)=>skin.sample(id,points[j]));
    }
    function close(){
      let lo=-scope,hi=scope;
      for(let i=0;i<8;i++){
        const delta=.5*(lo+hi);
        evaluate(delta);
        let clear=padGap(points,against)>=gap;
        if(clear&&shaft?.length){
          shaft.forEach((id,j)=>skin.sample(id,proximal[j]));
          // The shaft crosses the deflected PIP envelope. Reserve
          // more space for the moving tissue than at the thumb pad.
          clear=padGap(proximal,against)>=.0012;
        }
        if(clear&&other?.length)clear=padGap(points,other)>=.0008;
        if(clear)lo=delta;else hi=delta;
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
    d.fist=fit(d,lo??0);
    apply(d);
  }
  bones.forEach((b,i)=>b.quaternion.copy(saved[i]));
  hand.updateMatrixWorld(true);
}

// Phase offsets mimic the cascade of the ulnar digits. DIP flexion
// follows the PIP through the extensor mechanism. Thumb opposition uses
// the oblique axes of its CMC, MCP and IP, reflected for the other side.
// First closing cycle of Leap Motion grab.json.lz, right hand, 374
// frames. The proximal bend crossed half excursion at 404, 375, 360
// and 378 ms. On a nominal 830 ms ramp, solve p=(.5-u)/(u*(1-u))
// for the eased PIP phase u at each crossing. This bounded warp keeps
// zero endpoint velocity and lets the user choose the actual duration.
// Leap's coupled PIP/DIP estimates inform timing only.
// https://github.com/leapmotion/leapjs-playback/blob/4ff4b5b3730fcf3c99e14129b76d65cac8ce2651/recorder/recordings/grab.json.lz
const closingPhase={index:.107,middle:.271,ring:.305,pinky:.087,thumb:0};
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
    const digit={key:name.toLowerCase(),bones,target,opposition,delay,thumb,phase:[0,0,0]};
    digit.loose=flexTarget(digit,sign,loose);
    digits.push(digit);
  }
  const thumb=digits.find(d=>d.thumb),index=digits.find(d=>d.key==='index');
  const middle=digits.find(d=>d.key==='middle');
  const rotation=q(),abduction=q(),lateral=v(1),wrap=v(0,0,-sign);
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
          // From a pre-curled grip the thenar roll rises into the
          // radial pads. Finish the IP joints as the thumb settles.
          const radial=d===index||d===middle;
          const end=d.thumb?1:.90+(radial&&j ? .10*lead : 0);
          const travel=smoothstep(squeeze,stage+.035*j,end);
          const phase=closingPhase[d.key];
          const amount=travel+phase*travel*(1-travel);
          d.phase[j]=amount;
          // fitFist calibrates absolute local rotations. Blend from the
          // incoming walk / animation pose, so an already curled hand
          // does not add a second bend after reaching its fitted contact.
          rotation.premultiply(d.bones[j].quaternion).slerp(d.fist[j],amount);
          if(radial&&j===1&&lead){
            const roll=smoothstep(squeeze,.62,.82)*(1-smoothstep(squeeze,.9,1));
            rotation.premultiply(abduction.setFromAxisAngle(wrap,-.033*roll*lead));
          }
          if(d.thumb&&!j){
            const open=smoothstep(squeeze,.2,.53)*(1-smoothstep(squeeze,.57,.97));
            // The relaxed grip may already have cleared the index.
            // Add only the missing excursion of this same thumb axis.
            const extra=Math.max(0,.46*open-spread);
            rotation.premultiply(abduction.setFromAxisAngle(lateral,-extra));
            // Sweep outside the middle phalanx before seating the
            // thumb pad on the index. This arc ends at the fitted pose.
            const rim=smoothstep(squeeze,.52,.78)*(1-smoothstep(squeeze,.81,.996));
            rotation.premultiply(abduction.setFromAxisAngle(wrap,.16*rim));
          }
        }
        if(squeeze)d.bones[j].quaternion.copy(rotation);
        else d.bones[j].quaternion.multiply(rotation);
      }
    }
    recruitHand(hand,digits,squeeze,hasFingerPose(action));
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
