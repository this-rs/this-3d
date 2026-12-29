import {MathUtils,Quaternion,Vector3} from 'three';

// Additional flexion in radians. People fingers are already slightly bent in
// the bind pose. Leave space under the index, curl the ulnar fingers further.
const curls={
  Index:[.36,.48,.26],Middle:[.48,.61,.32],Ring:[.52,.65,.36],Pinky:[.55,.67,.40],
  Thumb:[.18,.12,.08],
};

function bindHand(root,side,sign){
  const hand=root.getObjectByName(side+'Hand'),elbow=hand?.parent;
  const joint=(digit,n)=>hand?.getObjectByName(side+'Hand'+digit+n);
  const index=joint('Index',1),pinky=joint('Pinky',1);
  if(!elbow||!index||!pinky)return;
  // Knuckle line in wrist space. The thumb opposes the other fingers by
  // sweeping across the palm, about a separate axis.
  const hinge=pinky.position.clone().sub(index.position).multiplyScalar(sign).normalize();
  const across=new Vector3().crossVectors(hand.position,hinge).multiplyScalar(sign).normalize();
  const joints=[];
  for(const [digit,bends] of Object.entries(curls)){
    const axis=(digit==='Thumb'?across:hinge).clone();
    for(let i=0;i<3;i++){
      const bone=joint(digit,i+1);
      if(!bone)break;
      const rest=bone.quaternion.clone();
      axis.applyQuaternion(rest.clone().invert());
      joints.push({bone,rest,axis:axis.clone(),bend:bends[i],last:new Quaternion()});
    }
  }
  return {elbow,hand,joints,applied:false};
}

export function bindGrip(root){
  const hands=[bindHand(root,'Left',1),bindHand(root,'Right',-1)].filter(Boolean);
  const direction=new Vector3(),turn=new Quaternion();
  function restore(){
    for(const hand of hands){
      if(!hand.applied)continue;
      for(const {bone,last,rest} of hand.joints){
        if(bone.quaternion.equals(last))bone.quaternion.copy(rest);
      }
      hand.applied=false;
    }
  }
  function grip(soles){
    restore();
    const step=soles?.[0];
    if(!(step?.motion>0)||step.swim>0||step.resting)return;
    for(const arm of hands){
      const {elbow,hand,joints}=arm;
      // Leave authored gestures alone, even if they only key one finger.
      if(joints.some(({bone,rest})=>!bone.quaternion.equals(rest)))continue;
      direction.copy(hand.position).applyQuaternion(elbow.quaternion);
      const flex=elbow.position.angleTo(direction);
      const effort=MathUtils.smoothstep(flex,.23,1.42);
      const amount=Math.min(1,step.motion)*(.12+.35*(step.run??0)+.52*effort);
      for(const {bone,rest,axis,bend,last} of joints){
        last.copy(rest).multiply(turn.setFromAxisAngle(axis,bend*amount));
        bone.quaternion.copy(last);
      }
      arm.applied=true;
    }
  }
  grip.restore=restore;
  return grip;
}
