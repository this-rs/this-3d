import {MathUtils,Quaternion,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z),q=()=>new Quaternion();
const x=v(1),y=v(0,1),z=v(0,0,1);
const level=(value,min=0)=>Number.isFinite(value)?clamp(value,min,1):0;

function upperLimb(side,get){
  const sign=side==='Left'?1:-1;
  const bone=name=>get(side+name);
  const collar=bone('Shoulder'),arm=bone('Arm'),elbow=bone('ForeArm'),hand=bone('Hand');
  if(!collar||!arm||!elbow||!hand)return;
  const humerus=elbow.position.clone().normalize(),radius=hand.position.clone().normalize();
  const index=bone('HandIndex1'),middle=bone('HandMiddle1'),little=bone('HandPinky1');
  const transverse=index&&little?v().subVectors(index.position,little.position).normalize():z.clone();
  if(middle){
    const along=middle.position.clone().normalize();
    transverse.addScaledVector(along,-transverse.dot(along)).normalize();
  }
  // Oppose the thumb across the palm. A reflected rotation changes
  // the signs of its axial vector's two tangential components.
  const thumb=[v(-.135,-sign*.637,-sign*.759),v(.291,-sign*.827,sign*.48),v(.97,sign*.4,sign*.17)];
  const knuckles=transverse.clone().lerp(z,.73).normalize();
  const digits=[];
  for(const [name,angles] of Object.entries({
    Index:[1.02,1.20,.69],Middle:[.98,1.17,.64],Ring:[.94,1.11,.60],
    Pinky:[.91,1.15,.62],Thumb:[.43,.69,1.0],
  })){
    angles.forEach((angle,i)=>{
      const joint=bone('Hand'+name+(i+1));
      if(!joint)return;
      const opposing=name==='Thumb',axis=opposing?thumb[i].normalize():knuckles.clone();
      if(!opposing){
        const cup={Index:0,Middle:.045,Ring:.103,Pinky:.165}[name];
        axis.y-=cup;
        axis.normalize();
      }
      digits.push({joint,axis,angle:opposing?angle:-sign*angle,delay:opposing?.62:.065*i});
    });
  }
  const rotation=q(),current=v(),pole=v(),target=v();
  function pose(curl,wrist,flex,squat,twist,reach){
    // Counterbalance the pelvis or clear a turning hip. The clavicle
    // glides forward with the shoulder before the elbow closes.
    const carry=squat*(1-smoothstep(reach,0,.45))*(1-.66*curl);
    if(carry||twist||curl){
      collar.quaternion.premultiply(rotation.setFromAxisAngle(y,-sign*(.09*carry+.035*curl)));
      arm.quaternion.premultiply(rotation.setFromAxisAngle(x,-1.62*carry-.16*curl));
      arm.quaternion.premultiply(rotation.setFromAxisAngle(z,sign*(.13*carry+.09*Math.abs(twist))));
    }
    if(curl){
      // Resolve flexion in the humeral frame, preserving the existing
      // carrying angle and the rotation about the forearm's long axis.
      current.copy(radius).applyQuaternion(elbow.quaternion);
      pole.set(-sign*.10,0,1).addScaledVector(humerus,-pole.dot(humerus)).normalize();
      // During overhead flexion the forearm clears the face by
      // turning its flexion plane towards the anterior thorax.
      const overhead=smoothstep(reach,.42,.90);
      if(overhead){
        target.set(sign*.08,0,1).applyQuaternion(rotation.copy(collar.quaternion).multiply(arm.quaternion).invert());
        target.addScaledVector(humerus,-target.dot(humerus)).normalize();
        pole.lerp(target,overhead).normalize();
      }
      const angle=2.27-.47*overhead;
      target.copy(humerus).multiplyScalar(Math.cos(angle)).addScaledVector(pole,Math.sin(angle));
      rotation.setFromUnitVectors(current,target);
      elbow.quaternion.premultiply(rotation.slerp(identity,1-curl));
    }
    if(wrist){
      // Most pronation is carried by the radius. The residual rotation
      // in the hand keeps the two-bone sleeve from twisting excessively.
      const turn=sign*wrist*1.23;
      elbow.quaternion.multiply(rotation.setFromAxisAngle(radius,.67*turn));
      hand.quaternion.premultiply(rotation.setFromAxisAngle(radius,.33*turn));
      hand.quaternion.multiply(rotation.setFromAxisAngle(transverse,sign*.115*wrist));
    }
    if(flex)for(const {joint,axis,angle,delay} of digits){
      const amount=smoothstep(flex,delay,1);
      joint.quaternion.multiply(rotation.setFromAxisAngle(axis,angle*amount));
    }
  }
  return {side,pose,arm,elbow,hand};
}
const identity=q();

// All contact geometry is measured in the pelvis parent's frame. A
// turned or scaled actor can therefore use the same joint constraints.
function support(side,get){
  const hip=get(side+'UpLeg'),knee=get(side+'Leg'),ankle=get(side+'Foot'),toe=get(side+'ToeBase');
  if(!hip||!knee||!ankle)return;
  const sign=side==='Left'?1:-1,a=knee.position.length(),b=ankle.position.length();
  const upper=q(),lower=q(),foot=q(),toes=q(),newUpper=q(),newLower=q(),turn=q();
  const start=v(),bend=v(),end=v(),ball=v(),base=v(),axis=v(),pole=v(),rest=v(),temp=v();
  function plant(pelvis){
    upper.copy(pelvis).multiply(hip.quaternion);
    lower.copy(upper).multiply(knee.quaternion);
    foot.copy(lower).multiply(ankle.quaternion);
    start.copy(hip.position).applyQuaternion(pelvis);
    bend.copy(knee.position).applyQuaternion(upper).add(start);
    end.copy(ankle.position).applyQuaternion(lower).add(bend);
    ball.copy(end);
    if(toe){
      toes.copy(foot).multiply(toe.quaternion);
      ball.add(temp.copy(toe.position).applyQuaternion(foot));
    }
    axis.subVectors(end,start).normalize();
    rest.subVectors(bend,start);
    rest.addScaledVector(axis,-rest.dot(axis));
    return moment();
  }
  function prepare(pelvis,amount){
    base.copy(hip.position).applyQuaternion(pelvis);
    if(toe){
      // During late dorsiflexion the heel can roll around the planted
      // metatarsal heads. Keep the toe's world frame and contact fixed.
      foot.multiply(turn.setFromAxisAngle(x,.095*smoothstep(amount,.83,1)));
      end.copy(ball).sub(temp.copy(toe.position).applyQuaternion(foot));
    }
  }
  function limit(shift){
    const dx=end.x-base.x-shift.x,dz=end.z-base.z-shift.z;
    return end.y-base.y+Math.sqrt(Math.max(0,(a+b)**2-dx*dx-dz*dz));
  }
  function solve(shift,amount){
    start.copy(base).add(shift);
    axis.subVectors(end,start);
    const length=axis.length();
    axis.divideScalar(length);
    const along=(a*a-b*b+length*length)/(2*length);
    pole.set(sign*.095,0,1);
    pole.addScaledVector(axis,-pole.dot(axis)).normalize();
    if(rest.lengthSq()>1e-6&&amount<.2){
      temp.copy(rest).addScaledVector(axis,-rest.dot(axis)).normalize();
      pole.lerp(temp,1-smoothstep(amount,0,.2)).normalize();
    }
    bend.copy(start).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
    return moment();
  }
  // Approximate segment mass fractions and centre positions for an
  // adult. Only sagittal balance changes in a two-foot squat.
  function moment(){
    return .142*(.57*start.z+.43*bend.z)+.043*(.57*bend.z+.43*end.z)+.014*(.5*end.z+.5*ball.z);
  }
  function aim(out,frame,segment,p1,p2){
    axis.copy(segment).applyQuaternion(frame).normalize();
    pole.subVectors(p2,p1).normalize();
    out.setFromUnitVectors(axis,pole).multiply(frame);
  }
  function write(pelvis){
    aim(newUpper,upper,knee.position,start,bend);
    aim(newLower,lower,ankle.position,bend,end);
    hip.quaternion.copy(pelvis).invert().multiply(newUpper);
    knee.quaternion.copy(newUpper).invert().multiply(newLower);
    ankle.quaternion.copy(newLower).invert().multiply(foot);
    if(toe)toe.quaternion.copy(foot).invert().multiply(toes);
  }
  return {plant,prepare,limit,solve,write,ball,length:a+b};
}

export function createArticulation(root){
  const get=name=>root.getObjectByName(name);
  const hips=get('Hips'),neck=get('Neck'),head=get('Head');
  const spine=['Spine','Spine1','Spine2','Spine3'].map(get);
  const sides=['Left','Right'];
  const arms=sides.map(s=>upperLimb(s,get)).filter(Boolean);
  const legs=sides.map(s=>support(s,get)).filter(Boolean);
  const saved=[],position=v(),shift=v(),turn=q(),point=v();
  root.traverse(bone=>{
    if(bone.isBone&&/^(Hips|Spine\d?|Head|Neck|(Left|Right)(Shoulder|Arm|ForeArm|Hand\w*|UpLeg|Leg|Foot|ToeBase))$/.test(bone.name))
      saved.push({bone,raw:q()});
  });
  let active=false,disposed=false;
  function restore(){
    if(!active)return;
    for(const {bone,raw} of saved)bone.quaternion.copy(raw);
    hips?.position.copy(position);
    active=false;
  }
  function depth(bone){
    point.set(0,0,0);
    for(let b=bone;b&&b!==hips;b=b.parent)point.applyQuaternion(b.quaternion).add(b.position);
    return point.applyQuaternion(hips.quaternion).z;
  }
  function upperMoment(){
    let moment=.434*.52*depth(neck)+.068*depth(head);
    for(const {arm,elbow,hand} of arms){
      const a=depth(arm),b=depth(elbow),c=depth(hand);
      moment+=.027*(.56*a+.44*b)+.016*(.57*b+.43*c)+.007*c;
    }
    return moment;
  }
  function update(action={},moving=false,avatar){
    restore();
    if(disposed||!hips)return;
    const curl=level(action.elbow),wrist=level(action.wrist,-1),fingers=level(action.fingers);
    const twist=level(action.spine,-1),nod=level(action.nod,-1),yaw=level(action.neck,-1);
    const walking=avatar?.mesh?.material?.uniforms?.breathing?.value.y??Number(moving);
    const squat=legs.length===2&&walking===0?level(action.squat):0;
    if(!(curl||wrist||fingers||twist||nod||yaw||squat))return;
    active=true;
    for(const {bone,raw} of saved)raw.copy(bone.quaternion);
    position.copy(hips.position);
    let centre=0;
    if(squat){
      centre=upperMoment();
      for(const leg of legs)centre+=leg.plant(hips.quaternion);
      hips.quaternion.multiply(turn.setFromAxisAngle(x,.35*squat));
      for(const leg of legs)leg.prepare(hips.quaternion,squat);
    }
    const reach=action.tool?0:level(action.reach);
    for(const limb of arms){
      if(action.tool&&limb.side==='Right')continue;
      const chosen=!(action.side==='left'||action.side==='right')||limb.side.toLowerCase()===action.side;
      limb.pose(chosen?curl:0,chosen?wrist:0,chosen?fingers:0,squat,twist,chosen?reach:0);
    }
    if(twist||squat)spine.forEach((bone,i)=>{
      if(!bone)return;
      const share=[.12,.21,.32,.35][i];
      bone.quaternion.multiply(turn.setFromAxisAngle(y,.62*share*twist));
      bone.quaternion.multiply(turn.setFromAxisAngle(x,.29*squat*share));
      bone.quaternion.multiply(turn.setFromAxisAngle(z,-.055*share*twist));
    });
    if(neck&&head&&(yaw||nod||squat)){
      const range=1/Math.max(1,Math.hypot(yaw,nod)/1.16);
      const look=1.09*yaw*range;
      const pitch=clamp((nod>0?.59:.48)*nod*range-.48*squat,-.56,.59);
      neck.quaternion.multiply(turn.setFromAxisAngle(y,look*.46));
      neck.quaternion.multiply(turn.setFromAxisAngle(x,pitch*.62));
      neck.quaternion.multiply(turn.setFromAxisAngle(z,-.065*look));
      head.quaternion.multiply(turn.setFromAxisAngle(y,look*.54));
      head.quaternion.multiply(turn.setFromAxisAngle(x,pitch*.38));
    }
    if(squat){
      const length=(legs[0].length+legs[1].length)*.5;
      const forward=(legs[0].ball.z+legs[1].ball.z)*.5;
      const goal=centre+(forward-centre)*smoothstep(squat,.69,1);
      const moment=upperMoment(),drop=length*(1-Math.cos(.86*squat));
      shift.set(0,-drop,0);
      // Solve backwards from the support polygon rather than applying a
      // fixed hip translation. The hand pose alters the moment to balance.
      for(let i=0;i<5;i++){
        shift.y=Math.min(-drop,legs[0].limit(shift),legs[1].limit(shift));
        const actual=moment+.602*shift.z+legs[0].solve(shift,squat)+legs[1].solve(shift,squat);
        if(i<4)shift.z+=1.2*(goal-actual);
      }
      hips.position.add(shift);
      for(const leg of legs)leg.write(hips.quaternion);
    }
  }
  return {update,restore,dispose(){restore();disposed=true;}};
}
