import {Euler,MathUtils,Quaternion} from 'three';

const {clamp}=MathUtils;
const degrees=Math.PI/180;
const zero={};
// Additional shapes are authored on each person's face by the People
// generator. The original eight channels still work without those data.
// Do not use mouth-close for lip pressure: it counteracts a dropped jaw.
const feelings={
  joy:{cheek:.47,squint:.28,lift:.15,blink:.065,pitch:-1.6,roll:2.1},
  tenderness:{cheek:.18,squint:.10,inner:.22,up:.035,blink:.03,roll:-3.3,yaw:1.8,pitch:1.1},
  anger:{knit:1,down:.96,sneer:.21,squint:.42,cheek:.15,wide:.39,blink:.016,
    press:.39,frown:.25,seal:.020,pitch:6.7,yaw:-1.6,roll:.65,focus:1},
  sorrow:{inner:.73,up:.045,knit:.12,down:.18,squint:.12,frown:.53,pitch:4.7,roll:2},
  surprise:{wide:.63,up:.77,jaw:.285,round:.12,pitch:-4.6,roll:-1},
  fear:{wide:.58,inner:.62,up:.22,stretch:.46,smile:0,down:.29,pitch:-2.1,yaw:-2.5},
  disgust:{sneer:.56,down:.45,lift:.23,cheek:.27,squint:.37,blink:.06,jaw:.038,
    frown:.27,pitch:2.7,yaw:4.2,roll:-3},
  contempt:{smirk:.62,jaw:.029,smile:.038,outer:.16,squint:.12,press:.08,pitch:-2.7,yaw:3.3,roll:-1.8},
  doubt:{outer:.79,jaw:.010,inner:.14,up:0,down:.21,squint:.16,press:.14,smirk:.1,roll:4.4,yaw:-2.5,pitch:-1.7},
  weariness:{inner:.17,up:.035,pitch:5.3,yaw:-1.7,roll:-3.2},
  effort:{stretch:.34,smile:0,squint:.54,cheek:.4,knit:.5,down:.72,sneer:.20,lift:.14,
    jaw:.095,pitch:3.3,focus:.68},
};

export const sequence=[[0,'rest'],[.45,'anger'],[2.6,'doubt'],[3.8,'joy'],[5.2,'rest']];

// Each layer is a convex mixture, including when a transition is
// interrupted. Two cascaded first-order responses have an exact solution
// for a held target. The second keeps its velocity on retargeting. Its
// 95% response time is 4.744 / omega, independent of the frame rate.
export function expressionLayer(count,initial,seconds){
  const force=new Float64Array(count),weight=new Float64Array(count);
  force[initial]=weight[initial]=1;
  function advance(dt,target,intensity,tempo){
    if(!(dt>0))return;
    const t=Math.min(50,4.744*dt/(seconds*tempo)),e=Math.exp(-t);
    for(let i=0;i<count;i++){
      const aim=(i===target?intensity:0)+(i===0?1-intensity:0);
      const offset=force[i]-aim;
      weight[i]=aim+(weight[i]-aim+offset*t)*e;
      force[i]=aim+offset*e;
    }
  }
  return {weight,advance};
}

const morphs=['jaw-open','mouth-close','mouth-round','mouth-smile','mouth-frown',
  'eye-blink','brow-up','brow-down','knit','squint','cheek','wide','press','sneer',
  'inner','outer-left','stretch','lift','smirk'];
const channel=Object.fromEntries(morphs.map((name,i)=>[name,i]));
const restChannels=['jaw-open','mouth-round','mouth-smile','mouth-frown','brow-up','brow-down']
  .map(name=>channel[name]);

function performance(clip,native){
  const key=clip.tracks.find(t=>t.name.endsWith('.morphTargetInfluences'))?.values??[];
  const p=feelings[clip.name]??zero;
  const [jaw=0,close=0,round=0,smile=0,frown=0,blink=0,up=0,down=0]=key;
  const sad=p.frown??frown,brow=native?p.down??down:down;
  const gap=native?p.jaw??jaw:jaw;
  // In the compact export brow-down includes half a nose sneer, which
  // raises the upper lip. Counteract it only on a closed mouth.
  const seal=native?(p.seal??0):Math.min(close,.085*brow+.74*gap);
  const target=[
    gap+.011*sad*(1-brow),seal,p.round??round,native?p.smile??smile:smile,sad,
    native?p.blink??blink:blink,native?p.up??up:up,brow,p.knit??0,
    p.squint??0,p.cheek??0,p.wide??0,p.press??0,p.sneer??0,p.inner??0,p.outer??0,
    p.stretch??0,p.lift??0,p.smirk??0,
  ];
  return {target,pitch:p.pitch??0,yaw:p.yaw??0,roll:p.roll??0,focus:p.focus??0};
}

export function createExpressions(root,clips,initial){
  const rest=clips.find(c=>c.name==='rest');
  const idle=rest.tracks.find(t=>t.name.endsWith('.morphTargetInfluences'))?.createInterpolant();
  const names=['rest',...clips.filter(c=>c!==rest).map(c=>c.name)];
  const meshes=[];
  let native=false;
  root.traverse(m=>{
    if(m.morphTargetDictionary?.['jaw-open']===undefined)return;
    const idx=morphs.map(name=>m.morphTargetDictionary[name]);
    meshes.push({idx,values:m.morphTargetInfluences});
    if(idx[channel.sneer]!==undefined)native=true;
  });
  const poses=names.map(name=>performance(clips.find(c=>c.name===name),native));
  let selected=Math.max(0,names.indexOf(initial)),intensity=1,tempo=1,last;
  // A look changes first. Lips take longer to tense, the cervical
  // spine carries the weight of the head and settles last.
  const layer=s=>expressionLayer(names.length,selected,s);
  const brow=layer(.32),lids=layer(.24),mouth=layer(.48),head=layer(.63);
  const layers=[brow,lids,mouth,head];
  const region=morphs.map(()=>mouth);
  for(const name of ['eye-blink','squint','cheek','wide'])region[channel[name]]=lids;
  for(const name of ['brow-up','brow-down','knit','inner','outer-left'])region[channel[name]]=brow;
  // On the compact face the lip seal compensates the sneer baked into
  // brow-down. Release both together, even on a mid-gesture reversal.
  if(!native)region[channel['mouth-close']]=brow;
  const joints=['Neck','Head'].map((name,i)=>({bone:root.getObjectByName(name),part:i?.68:.32,raw:new Quaternion()}));
  const angles=new Euler(),rotation=new Quaternion(),mixed=new Float64Array(morphs.length);
  let posed=false;
  function restore(){
    if(!posed)return;
    for(const {bone,raw} of joints)if(bone)bone.quaternion.copy(raw);
    posed=false;
  }
  function play(name,amount=1,duration=.48){
    const index=names.indexOf(name);
    if(index<0)throw Error('Missing expression '+name);
    selected=index;
    intensity=Number.isFinite(amount)?clamp(amount,0,1):1;
    tempo=Number.isFinite(duration)?clamp(duration,.16,1.6)/.48:1;
  }
  function update(seconds,moving){
    const dt=seconds-last;
    last=seconds;
    const base=idle?.evaluate(seconds%rest.duration);
    for(const layer of layers)layer.advance(dt,selected,intensity,tempo);
    let pitch=0,yaw=0,roll=0,focus=0,headFocus=0;
    mixed.fill(0);
    for(let i=1;i<poses.length;i++){
      const pose=poses[i],w=head.weight[i];
      pitch+=pose.pitch*w;
      yaw+=pose.yaw*w;
      roll+=pose.roll*w;
      focus+=pose.focus*lids.weight[i];
      headFocus+=pose.focus*w;
      for(let j=0;j<mixed.length;j++)mixed[j]+=region[j].weight[i]*pose.target[j];
    }
    // Small independent changes of tension over a sustained expression.
    // Time is continuous across changes, so no pulse restarts on a click.
    const browTone=.966+.023*Math.sin(3.2*seconds)+.011*Math.cos(5.3*seconds);
    const eyeTone=.91+.09*Math.sin(3.7*seconds+.35);
    // A quick contraction precedes the slower adjustment of the head.
    // The difference is continuous across reversals and zero at rest.
    const tension=Math.max(0,focus-headFocus);
    mixed[channel.knit]*=browTone;
    mixed[channel.wide]+=tension*.26;
    mixed[channel.squint]*=eyeTone;
    mixed[channel.press]*=.96+.04*Math.sin(2.6*seconds-.5);
    for(const j of restChannels)mixed[j]+=region[j].weight[0]*(base?.[j]??0);
    // Keep a full spontaneous blink even in a smile. Eye widening and
    // lower-lid tension release into that blink instead of opposing it.
    const lid=channel['eye-blink'],blink=base?.[lid]??0;
    mixed[lid]+=(1-mixed[lid])*blink;
    mixed[channel.squint]*=1-blink;
    mixed[channel.wide]*=1-blink;
    if(native)mixed[channel.sneer]-=.5*mixed[channel['brow-down']];
    for(const {values,idx} of meshes){
      for(let j=0;j<idx.length;j++)if(idx[j]!==undefined)values[idx[j]]=mixed[j];
    }
    const scale=degrees*(moving?.38:1);
    for(const {bone,part,raw} of joints)if(bone){
      raw.copy(bone.quaternion);
      const rad=part*scale;
      angles.set(pitch*rad,yaw*rad,roll*rad,'YXZ');
      bone.quaternion.multiply(rotation.setFromEuler(angles));
    }
    posed=true;
    return {held:1-lids.weight[0],focus};
  }
  // Drive the surface expressions from the actual brow transition.
  // Rest alone runs on AnimationMixer, so its actions cannot represent
  // this layer during a reversal or a partially held expression.
  function weight(name){
    const i=names.indexOf(name);
    return i<0?0:brow.weight[i];
  }
  return {play,restore,update,weight};
}
