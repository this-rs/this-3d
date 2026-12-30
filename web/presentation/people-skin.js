import {BufferAttribute,MathUtils,Matrix4,Vector2,Vector3,Vector4} from 'three';
import {createLidEdges} from './people-lashes.js';
import {createSoftTissue} from './people-soft.js';
import {createLipWindow} from './people-mouth.js';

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
  let poses=[],readWeight;
  function bindExpressions(clips,source){
    // Mixer actions and the additive performance controller expose
    // different pose sources. Read the actual transition weight once.
    readWeight=typeof source==='function'?clip=>source(clip.name):clip=>{
      const action=source.existingAction(clip);
      return action?.isScheduled()?action.getEffectiveWeight():0;
    };
    poses=clips.filter(c=>actions.has(c.name)).map(clip=>({clip,weights:actions.get(clip.name)}));
  }
  function update(){
    values.fill(0);
    lidPress.set(0,0);
    for(const {clip,weights} of poses){
      const weight=readWeight(clip);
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
  // Detailed rigs solve lip compression in their own press corrective. Applying
  // the compact rig travel limit here would reopen the seam in a tight frown.
  if(ids?.press!==undefined)return ()=>{};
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
  function update(seconds,age=0,stretch=0){
    age=valid(age,0,1,0);
    const up=shape('brow-up'),down=shape('brow-down'),smile=clamp(shape('mouth-smile')-stretch);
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

// People keeps a common ring of vertices when decimating the two
// charts. Match those exact rest points, not nearby folds or vertices
// of the neck overlapping the torso. Both sides retain their own UVs.
export function joinSkinCharts(face,head){
  const charts=[face,head];
  if(!charts.every(m=>m?.material?.userData?.this?.teint&&m.material.map&&m.material.aoMap&&
      m.geometry?.index&&['position','normal','uv'].every(k=>m.geometry.attributes[k])))return;
  const [a,b]=charts.map(m=>m.geometry.attributes);
  const key=(p,i)=>p.getX(i)+2.13*p.getY(i)+3.27*p.getZ(i);
  const lookup=new Map();
  for(let j=0;j<b.position.count;j++){
    const h=key(b.position,j);
    // Multiple islands in one chart do not have a unique donor.
    lookup.set(h,lookup.has(h)?-1:j);
  }
  const peer=new Int32Array(b.position.count).fill(-1);
  for(let i=0;i<a.position.count;i++){
    const j=lookup.get(key(a.position,i));
    if(j===undefined||j<0)continue;
    let dot=0;
    for(let k=0;k<3;k++){
      if(a.position.getComponent(i,k)!==b.position.getComponent(j,k)){dot=-2;break;}
      dot+=a.normal.getComponent(i,k)*b.normal.getComponent(j,k);
    }
    if(dot>.99)peer[j]=peer[j]===-1?i:-2;
  }
  if(!peer.some(i=>i>=0))return;
  const links=charts.map(m=>new BufferAttribute(new Uint16Array(3*m.geometry.attributes.uv.count),3,true));
  for(let j=0;j<peer.length;j++){
    const i=peer[j];
    if(i<0)continue;
    links[0].setXYZ(i,b.uv.getX(j),b.uv.getY(j),1);
    links[1].setXYZ(j,a.uv.getX(i),a.uv.getY(i),1);
  }
  for(const [k,{geometry:g}] of charts.entries()){
    // Never interpolate across a split in the *opposite* atlas.
    const link=links[k],idx=g.index;
    for(let i=0;i<idx.count;i+=3){
      for(let e=0;e<3;e++){
        const x=idx.getX(i+e),y=idx.getX(i+(e+1)%3);
        if(link.getZ(x)>0&&link.getZ(y)>0&&
          Math.max(Math.abs(link.getX(x)-link.getX(y)),Math.abs(link.getY(x)-link.getY(y)))>.12){
          link.setXYZ(x,0,0,0);link.setXYZ(y,0,0,0);
        }
      }
    }
    g.setAttribute('skinJoin',link);
  }
  // Detail promotion replaces the image of each existing texture. The
  // opposite chart sees that promotion without copying any HD images.
  return {faceTint:{value:face.material.map},faceSheet:{value:face.material.aoMap},
    headTint:{value:head.material.map},headSheet:{value:head.material.aoMap}};
}

export function createSkin(root,options){
  let face,head,body;
  root.traverse(o=>{
    if(o.material?.name==='face'||o.material?.name==='head')guardCrown(o);
    if(o.material?.name==='face')face=o;
    if(o.material?.name==='head')head=o;
    if(o.material?.name==='body')body=o;
  });
  const profile=skinProfile(body??face,valid(face?.material?.userData?.this?.age,18,95,26));
  const intrinsic=profile.age;
  const effort=new Vector4(0,0,0,0);
  const phase=Math.imul(profile.seed^(profile.seed>>>16),0x9e3779b1);
  const origin=new Vector2((phase&65535)/128,(phase>>>16)/128);
  const traits=new Vector4(profile.skin,profile.blood,profile.freckles,profile.fatMm);
  const dynamics=createSoftTissue(root),folds=createFoldResponse(face),lips=createLipWindow(face);
  const actions=createFacialActions(face),contact=lipContact(face,root);
  const skinState=new Vector2(1,0),lids=createLidEdges(root),arms=createArmExposure(root);
  const uniforms={...actions.uniforms,...joinSkinCharts(face,head),...dynamics.uniforms,...lids.uniforms,...lips.uniforms,lipOpening:folds.opening,skinBrow:{value:folds.brow},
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
    actions.update();
    contact(actions.uniforms.facialPull.value);
    folds.update(seconds,maturity,actions.uniforms.facialSmile.value[1]);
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
  return {profile,setSkin,update,uniforms,bindExpressions:actions.bindExpressions};
}
