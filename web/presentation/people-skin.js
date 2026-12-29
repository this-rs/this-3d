import {MathUtils,Vector2,Vector4} from 'three';
import {createSoftTissue} from './people-soft.js';

const clamp=x=>MathUtils.clamp(x,0,1);
const valid=(x,low,high,initial)=>Number.isFinite(x)?MathUtils.clamp(x,low,high):initial;

// The eight stage targets average both halves of the face and merge
// several distinct actions (stage::GROUPS). Restore the lost components
// of the held poses in mood::FEELINGS, in target-weight units. Positive
// X is the actor's left. Unknown clips keep their own animated shapes.
// Each row holds inner and outer frontalis corrections (R,L), brow
// depressors and cheek raises (R,L), then smile imbalance, horizontal
// stretch, lateral mouth pull and nasal contraction.
const actions=new Map(Object.entries({
  joy:       [    0,    0,    0,    0,    0,    0,.50,.50, .02,   0,  0,   0],
  surprise:   [    0,    0,    0,    0,    0,    0,  0,  0,   0,   0,  0,   0],
  tenderness:[ .12,  .15, -.20, -.20,    0,    0,.30,.30, .02,   0,  0,   0],
  anger:     [    0,    0,    0,    0, -.10, -.05,  0,  0,   0,   0,  0,.375],
  sorrow:    [  .34,  .34, -.51, -.51,    0,    0,  0,  0,   0,   0,  0,   0],
  fear:      [  .22,  .22, -.33, -.33,    0,    0,  0,  0,   0,.402,  0,   0],
  disgust:   [    0,    0,    0,    0,-.425,-.425,.40,.40,   0,   0,  0, .85],
  contempt:  [ -.06, -.06,  .24, -.06,    0,    0,  0,.20,.305,   0,  0,   0],
  doubt:     [-.255, .095,-.255, .495,  .25, -.25,  0,  0,   0,   0,.25,   0],
  weariness: [  .08,  .08, -.12, -.12,    0,    0,  0,  0,   0,   0,  0,   0],
  effort:    [    0,    0,    0,    0,-.175,-.175,.60,.60,   0, .35,  0, .35],
}));

// Scale the medial/lateral brow split to the subject's eye centres.
// The atlas is shared across identities regardless of stature.
function eyeScale(face){
  const {uv,position}=face?.geometry?.attributes??{};
  if(!uv||!position)return 1;
  let total=0,count=0;
  for(let i=0;i<uv.count;i++){
    const u=Math.abs(uv.getX(i)-.5)*1024;
    if(Math.abs(u-147)<12&&Math.abs(uv.getY(i)*1024-291)<24){
      total+=Math.abs(position.getX(i));
      count++;
    }
  }
  return count?MathUtils.clamp(total/(count*.031),.75,1.3):1;
}

export function createFacialActions(face){
  const ids=face?.morphTargetDictionary??{};
  const indices=['brow-up','brow-down','mouth-smile','eye-blink'].map(n=>ids[n]??-1);
  const values=new Float32Array(12),lidPress=new Vector2();
  const wide={surprise:.21,fear:.18,anger:-.055,effort:-.07};
  const pressure={anger:.725,contempt:.3,doubt:.3};
  const uniforms={
    facialLift:{value:values.subarray(0,4)},facialPull:{value:values.subarray(4,8)},
    facialSmile:{value:values.subarray(8)},facialTargets:{value:new Int32Array(indices)},
    facialScale:{value:eyeScale(face)},facialLidPress:{value:lidPress},
  };
  let poses=[],mixer;
  function bindExpressions(clips,source){
    mixer=source;
    poses=clips.filter(c=>actions.has(c.name)).map(clip=>({clip,weights:actions.get(clip.name)}));
  }
  function update(){
    values.fill(0);
    lidPress.set(0,0);
    for(const {clip,weights} of poses){
      const action=mixer.existingAction(clip);
      if(!action?.isScheduled())continue;
      const weight=action.getEffectiveWeight();
      if(!(weight>0))continue;
      for(let k=0;k<12;k++)values[k]+=weight*weights[k];
      lidPress.x+=weight*(wide[clip.name]??0);
      lidPress.y+=weight*(pressure[clip.name]??0);
    }
    // Preserve full closure and lid tracking as a spontaneous blink passes.
    const blink=face?.morphTargetInfluences?.[indices[3]]??0;
    lidPress.x*=1-MathUtils.smoothstep(blink,.18,.78);
  }
  return {uniforms,bindExpressions,update};
}

// Mouth-close is a corrective for a dropped jaw, not an independent
// lip press. Its full excursion is about 38 mm on the lead. Measure
// the two contacting loops and solve for the available travel before
// applying an exported press, including the lift from a nose sneer.
export function lipContact(face,root){
  const g=face?.geometry,ids=face?.morphTargetDictionary;
  const uv=g?.attributes.uv,shapes=g?.morphAttributes.position;
  if(!uv||!shapes||!g.morphTargetsRelative||ids?.['mouth-close']===undefined)return ()=>{};
  function nearest(y){
    let best=-1,min=36;
    for(let i=0;i<uv.count;i++){
      const d=(uv.getX(i)*1024-512)**2+(uv.getY(i)*1024-y)**2;
      if(d<min){min=d;best=i;}
    }
    return best;
  }
  const upper=nearest(547),lower=nearest(621);
  if(upper<0||lower<0)return ()=>{};
  const difference=a=>1000*(a.getY(upper)-a.getY(lower));
  const displacement=shapes.map(difference);
  const close=ids['mouth-close'],travel=-displacement[close];
  if(!(travel>5))return ()=>{};
  const loops=[];
  root.traverse(mesh=>{
    const i=mesh.morphTargetDictionary?.['mouth-close'];
    if(i!==undefined&&mesh.morphTargetInfluences)loops.push([mesh.morphTargetInfluences,i]);
  });
  return pull=>{
    const w=face.morphTargetInfluences;
    if(!(w[close]>0))return;
    let gap=.28;
    for(let i=0;i<displacement.length;i++)if(i!==close)gap+=w[i]*displacement[i];
    gap+=.5*(pull[0]+pull[1])*(displacement[ids['brow-down']]??0);
    const limit=clamp(gap/travel);
    for(const [weights,i] of loops)weights[i]=Math.min(weights[i],limit);
  };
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
  function follow(value,dt){
    if(!(dt>0&&dt<.25)){value.copy(target);return;}
    // A crease forms faster than it releases.
    for(let i=0;i<4;i++){
      const a=value.getComponent(i),b=target.getComponent(i);
      value.setComponent(i,a+(b-a)*(-Math.expm1(-dt*(b>a?31:12))));
    }
  }
  function update(seconds,stretch=0){
    if(last===seconds)return;
    const dt=seconds-last;
    last=seconds;
    const up=shape('brow-up'),down=shape('brow-down'),smile=clamp(shape('mouth-smile')-stretch);
    const blink=shape('eye-blink'),sad=shape('mouth-frown'),jaw=shape('jaw-open');
    // Angular access to the mouth follows the lips without soft-tissue lag.
    opening.value=clamp(jaw+.48*shape('mouth-round')+.18*smile-.85*shape('mouth-close'));
    const squint=clamp((blink-.15)*1.5);
    target.set(clamp(up-.6*down),clamp(down+.12*up+.15*squint),
      clamp(.62*smile+.42*squint),clamp(.17*down+.25*smile+.25*squint));
    follow(brow,dt);
    target.set(clamp(1.16*smile+.14*jaw),clamp(shape('mouth-round')+.45*shape('mouth-close')),
      clamp(.68*sad+.4*shape('mouth-close')),sad);
    follow(mouth,dt);
  }
  return {update,brow,mouth,opening};
}

export function createSkin(root,options){
  let face;
  root.traverse(o=>{if(o.material?.name==='face')face=o;});
  const intrinsic=valid(face?.material?.userData?.this?.age,18,95,26);
  const dynamics=createSoftTissue(root),folds=createFoldResponse(face);
  const actions=createFacialActions(face),contact=lipContact(face,root);
  const skinState=new Vector2(1,0);
  const uniforms={...actions.uniforms,...dynamics.uniforms,lipOpening:folds.opening,skinBrow:{value:folds.brow},
    skinMouth:{value:folds.mouth},skinState:{value:skinState}};
  let age=intrinsic,last;
  function setSkin({age:years,veins}={}){
    age=valid(years,18,95,age);
    skinState.x=valid(veins,0,2,skinState.x);
  }
  setSkin(options);
  function update(seconds,moving){
    // The exported volume and normal map already include the native age.
    // Only add the change from that age. Never count the same years twice.
    dynamics.update(seconds,MathUtils.smoothstep(age,intrinsic,Math.max(intrinsic+1,86)));
    actions.update();
    contact(actions.uniforms.facialPull.value);
    folds.update(seconds,actions.uniforms.facialSmile.value[1]);
    const dt=seconds-last;
    last=seconds;
    if(dt>0)skinState.y+=((moving?1:0)-skinState.y)*(-Math.expm1(-dt/(moving?4:14)));
  }
  return {setSkin,update,uniforms,bindExpressions:actions.bindExpressions};
}
