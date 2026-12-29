import {MathUtils,Vector2,Vector4} from 'three';
import {createLidEdges} from './people-lashes.js';
import {createSoftTissue} from './people-soft.js';

const clamp=x=>MathUtils.clamp(x,0,1);
const valid=(x,low,high,initial)=>Number.isFinite(x)?MathUtils.clamp(x,low,high):initial;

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
  function update(seconds){
    const up=shape('brow-up'),down=shape('brow-down'),smile=shape('mouth-smile');
    const blink=shape('eye-blink'),sad=shape('mouth-frown'),jaw=shape('jaw-open');
    // Angular access to the mouth follows the lips without soft-tissue lag.
    opening.value=clamp(jaw+.48*shape('mouth-round')+.18*smile-.85*shape('mouth-close'));
    // A paused jaw adjustment changes the aperture immediately. Keep
    // viscoelastic folds on the animation clock, independent of redraws.
    if(last===seconds)return;
    const dt=seconds-last;
    last=seconds;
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
  const skinState=new Vector2(1,0),lids=createLidEdges(root);
  const uniforms={...dynamics.uniforms,...lids.uniforms,lipOpening:folds.opening,skinBrow:{value:folds.brow},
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
    folds.update(seconds);
    lids.update();
    const dt=seconds-last;
    last=seconds;
    if(dt>0)skinState.y+=((moving?1:0)-skinState.y)*(-Math.expm1(-dt/(moving?4:14)));
  }
  return {setSkin,update,uniforms};
}
