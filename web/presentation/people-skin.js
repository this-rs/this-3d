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

// The exporter owns the vascular field. Never read a legacy metallic
// texture as a vascular signal. Older portraits derive a stable phase
// from their own bind mesh when the native characteristics are absent.
export function skinProfile(body,fallbackAge=26){
  const info=body?.material?.userData?.this;
  const traits=info?.skinProfile?.version===1?info.skinProfile:{};
  let seed=traits.seed;
  if(!Number.isInteger(seed)){
    const pos=body?.geometry?.attributes?.position;
    seed=2166136261;
    for(let i=0;i<pos?.count;i+=17)for(let k=0;k<3;k++){
      seed=Math.imul(seed^Math.round(pos.getComponent(i,k)*1e5),16777619);
    }
  }
  return Object.freeze({seed:seed>>>0,atlas:traits.vessels==='sheet.b',
    surface:info?.vascularField==='surface-1'&&traits.vessels==='sheet.b',
    age:valid(info?.age,18,95,fallbackAge),skin:valid(traits.skin,0,1,.32),
    freckles:valid(traits.freckles,0,1,.1),blood:valid(traits.blood,0,2,1),
    fatMm:valid(traits.fatMm,0,70,6),muscle:valid(traits.muscle,0,2,1)});
}

// The two native charts meet across the crown. Their colour has padding
// but the packed occlusion sheet ends *on* the seam. Bilinear filtering
// then reads an unoccluded background row, drawing a bright arc across
// the part. Contract the upper guard band by two coverage texels, with
// a monotonic falloff that is identity before the first brow landmarks.
// Clone instead of mutating the GLB accessor shared by other instances.
export function guardCrown(mesh){
  const g=mesh.geometry,uv=g?.attributes?.uv;
  if(!uv||!mesh.material?.userData?.this?.teint||!mesh.material.aoMap)return;
  const face=mesh.material.name==='face';
  const end=face?.047:.121,shift=face?.005:.011;
  const mapped=uv.clone();
  for(let i=0;i<uv.count;i++){
    const v=uv.getY(i);
    if(v<0||v>=end)continue;
    mapped.setY(i,v+shift*(1-MathUtils.smoothstep(v,0,end)));
  }
  // A monotone map need not preserve the *linear interpolation* of
  // a nearly collinear UV triangle after decimation. Pin such triangles
  // to the original chart, propagating only across affected neighbours.
  // On pathological imports keep the full original rather than stall.
  if(g.index){
    const area=(map,a,b,c)=>(map.getX(b)-map.getX(a))*(map.getY(c)-map.getY(a))
                           -(map.getX(c)-map.getX(a))*(map.getY(b)-map.getY(a));
    const indices=g.index;
    for(let pass=0;;pass++){
      let pinned=false;
      for(let j=0;j<indices.count;j+=3){
        const a=indices.getX(j),b=indices.getX(j+1),c=indices.getX(j+2);
        if(uv.getY(a)===mapped.getY(a)&&uv.getY(b)===mapped.getY(b)&&uv.getY(c)===mapped.getY(c))continue;
        const before=area(uv,a,b,c),after=area(mapped,a,b,c);
        if(Math.abs(after-before)<=.46*Math.abs(before))continue;
        for(const i of [a,b,c])mapped.setY(i,uv.getY(i));
        pinned=true;
      }
      if(!pinned)break;
      if(pass===15)return;
    }
  }
  g.setAttribute('uv',mapped);
}

export function createSkin(root,options){
  let face,body;
  root.traverse(o=>{
    if(o.material?.name==='face'||o.material?.name==='head')guardCrown(o);
    if(o.material?.name==='face')face=o;
    if(o.material?.name==='body')body=o;
  });
  const profile=skinProfile(body??face,valid(face?.material?.userData?.this?.age,18,95,26));
  const intrinsic=profile.age;
  const effort=new Vector4(0,0,0,0);
  const phase=Math.imul(profile.seed^(profile.seed>>>16),0x9e3779b1);
  const origin=new Vector2((phase&65535)/128,(phase>>>16)/128);
  const traits=new Vector4(profile.skin,profile.blood,profile.freckles,profile.fatMm);
  const dynamics=createSoftTissue(root),folds=createFoldResponse(face),lips=createLipWindow(face);
  const skinState=new Vector2(1,0),lids=createLidEdges(root),arms=createArmExposure(root);
  const uniforms={...dynamics.uniforms,...lids.uniforms,...lips.uniforms,lipOpening:folds.opening,skinBrow:{value:folds.brow},
    skinMapView:{value:0},skinTraits:{value:traits},skinOrigin:{value:origin},skinEffort:{value:effort},
    armExposure:{value:arms.value},skinMouth:{value:folds.mouth},skinState:{value:skinState}};
  let age=intrinsic,last;
  function setSkin({age:years,veins,vesselMap}={}){
    if(typeof vesselMap==='boolean')uniforms.skinMapView.value=Number(profile.surface&&vesselMap);
    age=valid(years,18,95,age);
    skinState.x=valid(veins,0,2,skinState.x);
  }
  setSkin(options);
  function update(seconds,moving,loads){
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
    // Follow recruitment on the simulation clock, separately for both
    // hands. Capillary refill is slower than the onset of pressure.
    if(dt!==0)for(let i=0;i<4;i++){
      const load=loads?.[i%2],a=effort.getComponent(i);
      const b=valid(i<2?load?.grip:load?.elbow,0,1,0);
      const response=dt>0&&dt<1?-Math.expm1(-dt/(b>a?.085:.29)):1;
      effort.setComponent(i,a+(b-a)*response);
    }
    if(dt>0)skinState.y+=((moving?1:0)-skinState.y)*(-Math.expm1(-dt/(moving?4:14)));
  }
  return {profile,setSkin,update,uniforms};
}
