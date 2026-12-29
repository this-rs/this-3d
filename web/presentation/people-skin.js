import {MathUtils,Matrix4,Vector2,Vector3,Vector4} from 'three';
import {createLidEdges} from './people-lashes.js';
import {createSoftTissue} from './people-soft.js';
import {createLipWindow} from './people-mouth.js';

const clamp=x=>MathUtils.clamp(x,0,1);
const valid=(x,low,high,initial)=>Number.isFinite(x)?MathUtils.clamp(x,low,high):initial;

// The atlas bakes contact against the flank and trousers in the bind
// pose. Measure separation of each arm segment from the moving thorax.
// The rounded top of this axis also covers overhead reaches. Rotate
// and translate with the chest so a turn or a world rebase costs no AO.
export function createArmExposure(root){
  const chest=root.getObjectByName('Spine3');
  const value=new Vector4(0,0,0,0),inverse=new Matrix4();
  const joints=['Left','Right'].map(side=>['Arm','ForeArm','Hand'].map(part=>({
    bone:root.getObjectByName(side+part),p:new Vector3(),
  })));
  if(!chest||joints.some(row=>row.some(j=>!j.bone)))return {value,update(){}};
  root.updateMatrixWorld(true);
  const point=new Vector3(),baseline=[];
  function update(){
    inverse.copy(chest.matrixWorld).invert();
    let k=0;
    for(const row of joints){
      for(const joint of row)joint.p.setFromMatrixPosition(joint.bone.matrixWorld).applyMatrix4(inverse);
      for(let i=0;i<2;i++,k++){
        point.lerpVectors(row[i].p,row[i+1].p,.61);
        const radius=Math.hypot(point.x,Math.max(0,point.y),point.z);
        baseline[k]??=radius;
        value.setComponent(k,MathUtils.smoothstep(radius-baseline[k],.009,.122));
      }
    }
  }
  update();
  return {value,update};
}

// The portable People rig exports eight combined shapes. Recover the
// fold families in crates/people/src/folds.rs from the actual pose, even
// between clips and during a spontaneous blink.
export function createFoldResponse(face){
  const indices=face?.morphTargetDictionary??{};
  const weights=face?.morphTargetInfluences??[];
  const shape=name=>clamp(weights[indices[name]]??0);
  const opening={value:0};
  const brow=new Vector4(),mouth=new Vector4(),target=new Vector4();
  let last;
  function follow(value,dt,age){
    if(!(dt>0&&dt<.25)){value.copy(target);return;}
    // Load under muscle tension, then recover passively. Lower recoil
    // with age primarily delays recovery. Rates in s^-1 are tunable.
    for(let i=0;i<4;i++){
      const a=value.getComponent(i),b=target.getComponent(i);
      value.setComponent(i,a+(b-a)*(-Math.expm1(-dt*(b>a?31-3*age:12-6*age))));
    }
  }
  function update(seconds,age=0){
    age=valid(age,0,1,0);
    const up=shape('brow-up'),down=shape('brow-down'),smile=shape('mouth-smile');
    const blink=shape('eye-blink'),sad=shape('mouth-frown'),jaw=shape('jaw-open');
    // Angular access to the mouth follows the lips without soft-tissue lag.
    opening.value=clamp(jaw+.48*shape('mouth-round')+.18*smile-.85*shape('mouth-close'));
    // A paused jaw adjustment changes the aperture immediately. Keep
    // viscoelastic folds on the animation clock, independent of redraws.
    if(last===seconds)return;
    const dt=seconds-last;
    last=seconds;
    // Native exports can recruit individual muscles independently. The
    // compact rig still drives these channels from the combined shapes.
    const squint=Math.max(clamp((blink-.15)*1.5),shape('squint'));
    const cheek=shape('cheek'),press=shape('press'),sneer=shape('sneer');
    target.set(clamp(up-.6*down+.46*shape('inner')),
      clamp(Math.max(down,shape('knit'))+.12*up+.15*squint),
      clamp(.62*smile+.42*squint+.39*cheek),clamp(.17*down+.25*smile+.25*squint+.61*sneer));
    follow(brow,dt,age);
    target.set(clamp(1.16*smile+.14*jaw+.31*cheek+.52*sneer+.17*shape('lift')),
      clamp(shape('mouth-round')+.45*shape('mouth-close')+.43*press),
      clamp(.68*sad+.4*shape('mouth-close')+.64*press),sad);
    follow(mouth,dt,age);
  }
  return {update,brow,mouth,opening};
}

export function createSkin(root,options){
  let face;
  root.traverse(o=>{if(o.material?.name==='face')face=o;});
  const intrinsic=valid(face?.material?.userData?.this?.age,18,95,26);
  const dynamics=createSoftTissue(root),folds=createFoldResponse(face),lips=createLipWindow(face);
  const skinState=new Vector2(1,0),lids=createLidEdges(root),arms=createArmExposure(root);
  const uniforms={...dynamics.uniforms,...lids.uniforms,...lips.uniforms,lipOpening:folds.opening,skinBrow:{value:folds.brow},
    armExposure:{value:arms.value},skinMouth:{value:folds.mouth},skinState:{value:skinState}};
  let age=intrinsic,last;
  function setSkin({age:years,veins}={}){
    age=valid(years,18,95,age);
    skinState.x=valid(veins,0,2,skinState.x);
  }
  setSkin(options);
  function update(seconds,moving){
    // The exported volume and normal map already include the native age.
    // Only add the change from that age. Never count the same years twice.
    // Elasticity, muscle recovery and pupillary response depend on
    // chronological age even for an entirely unmodified native person.
    const maturity=MathUtils.smoothstep(age,18,86);
    const extra=MathUtils.smoothstep(age,intrinsic,Math.max(intrinsic+1,86));
    dynamics.update(seconds,extra,maturity);
    folds.update(seconds,maturity);
    lips.update();
    arms.update();
    lids.update();
    const dt=seconds-last;
    last=seconds;
    if(dt>0)skinState.y+=((moving?1:0)-skinState.y)*(-Math.expm1(-dt/(moving?4:14)));
  }
  return {setSkin,update,uniforms};
}
