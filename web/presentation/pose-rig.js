// What a pose is made of, without a renderer: a rig, clips keyed by integer
// ticks, where every bone is, and how a clip is carried from one rig to
// another. A pose that was admitted once is kept as a row of numbers, every
// rotation first, so that a blend is one loop whatever the number of bones.
import {blendPoses, COORDINATE_LIMIT, MAX_BONES} from './pose-blend.js';
import {solveTwoBoneIk} from './inverse-kinematics.js';

export const MAX_CLIP_KEYS=4096, MAX_CLIP_TICKS=216000, MAX_MORPHS=64, MAX_MARKS=8, MAX_TICK=0x7fffffff;

export const fail=(path,message)=>{throw new RangeError('pose-graph: '+path+': '+message);};
export const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
export const named=value=>typeof value==='string'&&value.length>0&&value.length<=120;
export const only=(value,allowed,path)=>{
  if(!plain(value))fail(path,'expected an object');
  for(const key of Object.keys(value))if(!allowed.includes(key))fail(path+'.'+key,'unknown field');
};
export const entries=(value,max,path)=>{
  if(!plain(value))fail(path,'expected an object');
  const list=Object.entries(value);
  if(list.length>max)fail(path,'at most '+max+' entries');
  for(const [key] of list)if(!named(key))fail(path+'.'+key,'expected a name of 1 to 120 characters');
  return list;
};
const quat=q=>Array.isArray(q)&&q.length===4&&q.every(v=>finite(v,-1.000001,1.000001))&&Math.abs(Math.hypot(...q)-1)<=1e-6;
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(x=>finite(x,-COORDINATE_LIMIT,COORDINATE_LIMIT));
const dot4=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const times=(a,b)=>[a[0]*b[0],a[1]*b[1],a[2]*b[2]];
const by=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
const inverse=q=>[-q[0],-q[1],-q[2],q[3]];
const unit=q=>{const n=Math.hypot(...q);return q.map(v=>v/n);};
const multiply=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const turn=(q,v)=>{
  const [x,y,z,w]=q, tx=2*(y*v[2]-z*v[1]), ty=2*(z*v[0]-x*v[2]), tz=2*(x*v[1]-y*v[0]);
  return [v[0]+w*tx+y*tz-z*ty,v[1]+w*ty+z*tx-x*tz,v[2]+w*tz+x*ty-y*tx];
};

export function readRig(rig,path){
  only(rig,['bones'],path);
  if(!Array.isArray(rig.bones)||rig.bones.length<1||rig.bones.length>MAX_BONES)fail(path+'.bones','expected 1 to '+MAX_BONES+' bones');
  const bones=new Map();
  rig.bones.forEach((bone,i)=>{
    const at=path+'.bones['+i+']';
    only(bone,['name','parent','rest'],at);
    if(!named(bone.name)||bones.has(bone.name))fail(at+'.name','expected a unique bone name');
    if(bone.parent!==undefined&&!bones.has(bone.parent))fail(at+'.parent','a parent is listed before its children');
    const rest=bone.rest??{};
    only(rest,['rotation','position','scale'],at+'.rest');
    const rotation=rest.rotation??[0,0,0,1], position=rest.position??[0,0,0];
    if(!quat(rotation))fail(at+'.rest.rotation','expected a unit quaternion');
    if(!vec3(position))fail(at+'.rest.position','expected a bounded vector');
    if(rest.scale!==undefined&&(!vec3(rest.scale)||rest.scale.includes(0)))fail(at+'.rest.scale','expected a bounded vector without a zero');
    bones.set(bone.name,{name:bone.name,parent:bone.parent??null,rest:{rotation:[...rotation],position:[...position],...(rest.scale&&{scale:[...rest.scale]})}});
  });
  return bones;
}
export const writeRig=bones=>({bones:[...bones.values()].map(({name,parent,rest})=>({name,...(parent!==null&&{parent}),rest}))});

export function readPose(pose,path,bones){
  const out={};
  for(const [bone,value] of entries(pose,MAX_BONES,path)){
    const at=path+'.'+bone;
    if(!bones.has(bone))fail(at,'not a bone of this rig');
    only(value,['rotation','position','scale'],at);
    if(value.rotation===undefined&&value.position===undefined&&value.scale===undefined)fail(at,'poses nothing');
    if(value.rotation!==undefined&&!quat(value.rotation))fail(at+'.rotation','expected a unit quaternion');
    for(const line of ['position','scale'])if(value[line]!==undefined&&!vec3(value[line]))fail(at+'.'+line,'expected a bounded vector');
    out[bone]={...(value.rotation&&{rotation:[...value.rotation]}),...(value.position&&{position:[...value.position]}),...(value.scale&&{scale:[...value.scale]})};
  }
  return out;
}
const shapeOf=pose=>JSON.stringify(Object.keys(pose).sort().map(bone=>[bone,!!pose[bone].rotation,!!pose[bone].position,...(pose[bone].scale?[true]:[])]));

export function readMorphs(morphs,path){
  const out={};
  for(const [key,value] of entries(morphs,MAX_MORPHS,path)){
    if(!finite(value,0,1))fail(path+'.'+key,'expected a weight within 0..1');
    out[key]=value;
  }
  return out;
}

export function readClip(clip,path,bones){
  only(clip,['length','loop','keys'],path);
  const {length,loop=false,keys}=clip;
  if(!int(length,1,MAX_CLIP_TICKS))fail(path+'.length','expected 1 to '+MAX_CLIP_TICKS+' ticks');
  if(typeof loop!=='boolean')fail(path+'.loop','expected a boolean');
  if(!Array.isArray(keys)||keys.length<1||keys.length>MAX_CLIP_KEYS)fail(path+'.keys','expected 1 to '+MAX_CLIP_KEYS+' keys');
  let shape, morphShape;
  const out=keys.map((key,i)=>{
    const at=path+'.keys['+i+']';
    only(key,['tick','pose','morphs'],at);
    if(!int(key.tick,0,length)||(i===0?key.tick!==0:key.tick<=keys[i-1].tick))
      fail(at+'.tick','keys start at tick 0 and increase strictly within the clip');
    const pose=readPose(key.pose,at+'.pose',bones), morphs=readMorphs(key.morphs??{},at+'.morphs');
    const own=shapeOf(pose), ownMorphs=JSON.stringify(Object.keys(morphs).sort());
    if(i===0){shape=own;morphShape=ownMorphs;}
    else if(own!==shape)fail(at+'.pose','every key of a clip poses the same bones and channels');
    else if(ownMorphs!==morphShape)fail(at+'.morphs','every key of a clip weighs the same morphs');
    return {tick:key.tick,pose,morphs};
  });
  return {length,loop,keys:out,shape};
}
export const writeClip=({length,loop,keys})=>({length,loop,keys:keys.map(({tick,pose,morphs})=>({tick,pose,morphs}))});

/** Where each number of a pose of this shape is in its row: rotations, then positions and scales, then morph weights. */
export function layoutOf(bones,pose,morphs){
  const posed=[...bones.keys()].filter(bone=>Object.hasOwn(pose,bone)), places=posed.map(name=>({name,rotation:-1,position:-1,scale:-1}));
  let size=0;
  for(const [channel,width] of [['rotation',4],['position',3],['scale',3]]){
    for(const place of places)if(pose[place.name][channel]){place[channel]=size;size+=width;}
  }
  const turns=4*places.filter(place=>place.rotation>=0).length;
  // Copying an object that has the members already costs less than adding hundreds of them to an empty one.
  return {places,turns,size,morphs,width:size+morphs.length,blank:Object.fromEntries(posed.map(name=>[name,null]))};
}
export function rowOf(layout,pose,morphs){
  const row=new Float64Array(layout.width);
  for(const place of layout.places)for(const channel of ['rotation','position','scale'])if(place[channel]>=0)row.set(pose[place.name][channel],place[channel]);
  layout.morphs.forEach((name,i)=>{row[layout.size+i]=morphs[name]??0;});
  return row;
}
export function poseOfRow(layout,row){
  const pose={...layout.blank};
  for(const {name,rotation:r,position:p,scale:s} of layout.places){
    const bone={};
    if(r>=0)bone.rotation=[row[r],row[r+1],row[r+2],row[r+3]];
    if(p>=0)bone.position=[row[p],row[p+1],row[p+2]];
    if(s>=0)bone.scale=[row[s],row[s+1],row[s+2]];
    pose[name]=bone;
  }
  return pose;
}
/** `out` = `a` blended toward `b`: the arithmetic of `blendPoses`, shortest arc included. Exact at both ends. */
export function mixRows(out,a,b,weight,turns){
  if(weight<=0){if(out!==a)out.set(a);return;}
  if(weight>=1){if(out!==b)out.set(b);return;}
  for(let i=0;i<turns;i+=4){
    const p0=a[i], p1=a[i+1], p2=a[i+2], p3=a[i+3], q0=b[i], q1=b[i+1], q2=b[i+2], q3=b[i+3];
    let cosine=p0*q0+p1*q1+p2*q2+p3*q3;
    const sign=cosine<0?-1:1;
    cosine*=sign;
    let x, y, z, w;
    if(cosine>1-1e-12){
      x=p0+(sign*q0-p0)*weight;y=p1+(sign*q1-p1)*weight;z=p2+(sign*q2-p2)*weight;w=p3+(sign*q3-p3)*weight;
    }else{
      const angle=Math.acos(Math.min(1,cosine)), scale=1/Math.sin(angle);
      const k=Math.sin((1-weight)*angle)*scale, l=Math.sin(weight*angle)*scale*sign;
      x=k*p0+l*q0;y=k*p1+l*q1;z=k*p2+l*q2;w=k*p3+l*q3;
    }
    const n=Math.hypot(x,y,z,w);
    out[i]=x/n;out[i+1]=y/n;out[i+2]=z/n;out[i+3]=w/n;
  }
  for(let i=turns;i<a.length;i++){const from=a[i];out[i]=from+(b[i]-from)*weight;}
}

/** A read clip as rows of one layout. */
export const compileClip=(clip,layout,slots=0)=>({length:clip.length,loop:clip.loop,ticks:clip.keys.map(key=>key.tick),samples:new Array(Math.min(slots,clip.length)),
  rows:clip.keys.map(key=>rowOf(layout,key.pose,key.morphs)),morphs:Object.keys(clip.keys[0].morphs)});
/** The pose is held after the last key; a looping clip starts again every `length` ticks. */
export const localTick=(clip,elapsed)=>clip.loop?elapsed%clip.length:Math.min(elapsed,clip.length);
/** The row of a compiled clip at a place inside it, whole ticks or not. */
export function sampleRows(out,{ticks,rows,samples},local,turns){
  let low=0, high=rows.length-1;
  while(low<high){
    const middle=(low+high+1)>>1;
    if(ticks[middle]<=local)low=middle;else high=middle-1;
  }
  if(ticks[low]===local||low===rows.length-1)return out.set(rows[low]);
  // Only keep interpolations at whole ticks. A synchronized gait can use
  // fractional ticks, which must never be rounded to an adjacent sample.
  // A blend writes in place, so always copy between the cache and its output.
  let slot;
  if(samples.length&&Number.isInteger(local)){
    const index=local%samples.length;
    slot=samples[index]??={tick:-1,row:new Float64Array(out.length)};
    if(slot.tick===local)return out.set(slot.row);
  }
  mixRows(out,rows[low],rows[low+1],(local-ticks[low])/(ticks[low+1]-ticks[low]),turns);
  if(slot){slot.row.set(out);slot.tick=local;}
}

/** Sample one clip at an integer number of ticks since it began. */
export function samplePoseClip(rig,clip,elapsed){
  const bones=readRig(rig,'rig'), read=readClip(clip,'clip',bones);
  if(!int(elapsed,0,MAX_TICK))fail('elapsed','expected a number of ticks');
  const layout=layoutOf(bones,read.keys[0].pose,Object.keys(read.keys[0].morphs)), compiled=compileClip(read,layout), row=new Float64Array(layout.width);
  sampleRows(row,compiled,localTick(read,elapsed),layout.turns);
  return {pose:poseOfRow(layout,row),morphs:Object.fromEntries(layout.morphs.map((name,i)=>[name,row[layout.size+i]]))};
}

/**
 * Positions and orientations of every bone in the frame of the rig, from the
 * local pose and the rest values of the bones it does not pose. With a scale
 * anywhere, each bone also has its own: the product of the ones above it,
 * axis by axis, which is exact while no bone turns under an uneven scale.
 */
export function resolveRigPose(rig,pose){
  const bones=readRig(rig,'rig'), local=readPose(pose,'pose',bones);
  return resolve(bones,local);
}
function resolve(bones,local){
  const out={}, scaled=[...bones.values()].some(({name,rest})=>rest.scale||local[name]?.scale);
  for(const {name,parent,rest} of bones.values()){
    const rotation=local[name]?.rotation??rest.rotation, position=local[name]?.position??rest.position, scale=scaled?local[name]?.scale??rest.scale??[1,1,1]:undefined;
    if(parent===null){out[name]={rotation:[...rotation],position:[...position],...(scale&&{scale:[...scale]})};continue;}
    const above=out[parent], moved=turn(above.rotation,scale?times(above.scale,position):position);
    out[name]={rotation:unit(multiply(above.rotation,rotation)),position:moved.map((v,i)=>v+above.position[i]),...(scale&&{scale:times(above.scale,scale)})};
  }
  return out;
}

function counterparts(map,source,target){
  const pairs=new Map();
  if(map===undefined){for(const bone of source.keys())if(target.has(bone))pairs.set(bone,bone);}
  else for(const [bone,other] of entries(map,MAX_BONES,'map')){
    if(!source.has(bone))fail('map.'+bone,'not a bone of the source rig');
    if(!target.has(other)||[...pairs.values()].includes(other))fail('map.'+bone,'expected one distinct bone of the target rig');
    pairs.set(bone,other);
  }
  return pairs;
}
/**
 * Carry a clip from one rig to a compatible one: rotations are copied bone
 * for bone, positions keep their departure from rest, scaled. Rigs whose
 * hierarchy or rest orientations differ on the bones involved are refused.
 */
export function retargetClip(clip,options){
  only(options,['from','to','map','scale'],'options');
  const source=readRig(options.from,'from'), target=readRig(options.to,'to'), read=readClip(clip,'clip',source), pairs=counterparts(options.map,source,target);
  // Every posed bone and everything above it must have the same place in both rigs.
  const involved=new Set();
  for(const posed of Object.keys(read.keys[0].pose))for(let bone=posed;bone!==null&&!involved.has(bone);bone=source.get(bone).parent)involved.add(bone);
  let lengthFrom=0, lengthTo=0;
  for(const bone of involved){
    if(!pairs.has(bone))fail('map.'+bone,'no counterpart in the target rig');
    const a=source.get(bone), b=target.get(pairs.get(bone));
    if((a.parent===null)!==(b.parent===null)||(a.parent!==null&&pairs.get(a.parent)!==b.parent))
      fail('map.'+bone,'its parent is not the counterpart of the source parent');
    if(Math.abs(dot4(a.rest.rotation,b.rest.rotation))<1-1e-9)fail('map.'+bone,'rest orientation differs between the rigs');
    lengthFrom+=Math.hypot(...a.rest.position);lengthTo+=Math.hypot(...b.rest.position);
  }
  const scale=options.scale??(lengthFrom>0&&lengthTo>0?lengthTo/lengthFrom:1);
  if(!finite(scale,1e-6,1e6))fail('options.scale','expected a positive scale');
  const keys=read.keys.map(({tick,pose,morphs})=>({tick,morphs,pose:Object.fromEntries(Object.entries(pose).map(([bone,value])=>{
    const a=source.get(bone).rest, b=target.get(pairs.get(bone)).rest;
    return [pairs.get(bone),{...(value.rotation&&{rotation:value.rotation}),
      ...(value.position&&{position:value.position.map((v,i)=>b.position[i]+(v-a.position[i])*scale)}),
      ...(value.scale&&{scale:value.scale.map((v,i)=>v/(a.scale?.[i]??1)*(b.scale?.[i]??1))})}];
  }))}));
  return {clip:{length:read.length,loop:read.loop,keys},scale};
}

// The smallest turn from one direction to another; half a turn about any axis across when they are opposite.
function swing(from,to){
  const a=by(from,1/Math.hypot(...from)), b=by(to,1/Math.hypot(...to)), d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  if(d<-1+1e-12){const k=Math.abs(a[0])<.9?[1,0,0]:[0,1,0], n=[a[1]*k[2]-a[2]*k[1],a[2]*k[0]-a[0]*k[2],a[0]*k[1]-a[1]*k[0]];return unit([...n,0]);}
  return unit([a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],1+d]);
}
/**
 * Carry a clip to a rig that is not compatible: other axes in its bones,
 * another hierarchy between the mapped ones, other proportions, another rest
 * pose. Each mapped bone turns, in the frame of its rig, as its counterpart
 * turns away from rest. With `align` (default) the two rest poses need not
 * show the same figure: every limb of the target first takes the direction of
 * the source's. The topmost mapped bones move by the departure from rest,
 * times `scale` (default: the ratio of the mapped limb lengths).
 *
 * `marks` lists source bones, each the end of a two-bone limb in the target,
 * whose place is kept: rest place plus scaled departure. The limb is bent for
 * it, so a planted foot stays planted whatever the proportions. The result
 * then has a key on every tick; without marks it keeps the keys of the source.
 * A mark out of reach is listed in `missed` with the distance left.
 */
export function retargetMotion(clip,options){
  only(options,['from','to','map','scale','align','marks'],'options');
  const {align=true,marks=[]}=options;
  if(typeof align!=='boolean')fail('options.align','expected a boolean');
  const source=readRig(options.from,'from'), target=readRig(options.to,'to'), read=readClip(clip,'clip',source), pairs=counterparts(options.map,source,target);
  for(const rig of [source,target])for(const {name,rest} of rig.values())if(rest.scale)fail('options','bone '+name+' has a scale at rest, which this does not carry');
  if(Object.values(read.keys[0].pose).some(value=>value.scale))fail('clip','scales are not carried between unlike rigs');
  if(pairs.size<1)fail('map','no bone in common');
  for(const bone of Object.keys(read.keys[0].pose))if(!pairs.has(bone))fail('map.'+bone,'no counterpart in the target rig');
  const back=new Map([...pairs].map(([bone,other])=>[other,bone])), restA=resolve(source,{}), restB=resolve(target,{});
  // The mapped bone just above each mapped bone of the target, and the ones that follow it: a limb has one that follows.
  const mapped=[...target.keys()].filter(bone=>back.has(bone)), above=new Map(), follow=new Map(mapped.map(bone=>[bone,[]]));
  for(const bone of mapped){
    let parent=target.get(bone).parent;
    while(parent!==null&&!back.has(parent))parent=target.get(parent).parent;
    above.set(bone,parent);if(parent!==null)follow.get(parent).push(bone);
    if(parent===null)continue;
    let over=source.get(back.get(bone)).parent;
    while(over!==null&&over!==back.get(parent))over=source.get(over).parent;
    if(over===null)fail('map.'+back.get(bone),'it does not hang from the counterpart of '+parent);
  }
  let lengthA=0, lengthB=0;
  const limb=(rest,bone,next)=>sub(rest[next].position,rest[bone].position), correction=new Map();
  for(const bone of mapped){
    const parent=above.get(bone);
    if(parent!==null){lengthA+=Math.hypot(...limb(restA,back.get(parent),back.get(bone)));lengthB+=Math.hypot(...limb(restB,parent,bone));}
    const next=follow.get(bone);
    let turned=parent===null?[0,0,0,1]:correction.get(parent);
    if(align&&next.length===1){
      const a=limb(restA,back.get(bone),back.get(next[0])), b=limb(restB,bone,next[0]);
      if(Math.hypot(...a)>1e-9&&Math.hypot(...b)>1e-9)turned=swing(b,a);
    }
    correction.set(bone,align?turned:[0,0,0,1]);
  }
  const scale=options.scale??(lengthA>0&&lengthB>0?lengthB/lengthA:1);
  if(!finite(scale,1e-6,1e6))fail('options.scale','expected a positive scale');
  if(!Array.isArray(marks)||marks.length>MAX_MARKS||new Set(marks).size!==marks.length)fail('options.marks','expected at most '+MAX_MARKS+' distinct bones');
  const limbs=marks.map(mark=>{
    if(!pairs.has(mark))fail('options.marks.'+mark,'no counterpart in the target rig');
    const tip=pairs.get(mark), lower=target.get(tip).parent, upper=lower===null?null:target.get(lower).parent;
    if(upper===null||!back.has(lower)||!back.has(upper))fail('options.marks.'+mark,'its counterpart ends no limb of two mapped bones');
    return {mark,tip,lower,upper};
  });
  const posed=new Set(Object.entries(read.keys[0].pose).filter(([,value])=>value.position).map(([bone])=>pairs.get(bone)));
  for(const bone of mapped)if(above.get(bone)===null)posed.add(bone);
  const layout=layoutOf(source,read.keys[0].pose,Object.keys(read.keys[0].morphs)), compiled=compileClip(read,layout), row=new Float64Array(layout.width), missed=[];
  const ticks=limbs.length?Array.from({length:read.length+1},(_,tick)=>tick):compiled.ticks;
  if(ticks.length>MAX_CLIP_KEYS)fail('options.marks','the clip would need more than '+MAX_CLIP_KEYS+' keys');
  const keys=ticks.map(tick=>{
    sampleRows(row,compiled,tick,layout.turns);
    const world=resolve(source,poseOfRow(layout,row)), placed={}, local={};
    const settle=bone=>{
      const {parent,rest}=target.get(bone), over=parent===null?{rotation:[0,0,0,1],position:[0,0,0]}:placed[parent], own=local[bone]??{};
      placed[bone]={rotation:unit(multiply(over.rotation,own.rotation??rest.rotation)),position:add(over.position,turn(over.rotation,own.position??rest.position))};
    };
    for(const bone of target.keys()){
      if(back.has(bone)){
        const from=back.get(bone), parent=target.get(bone).parent, over=parent===null?{rotation:[0,0,0,1],position:[0,0,0]}:placed[parent];
        const departure=multiply(world[from].rotation,inverse(restA[from].rotation)), wanted=multiply(departure,multiply(correction.get(bone),restB[bone].rotation));
        local[bone]={rotation:unit(multiply(inverse(over.rotation),wanted))};
        if(above.get(bone)===null)
          local[bone].position=turn(inverse(over.rotation),sub(add(restB[bone].position,by(sub(world[from].position,restA[from].position),scale)),over.position));
        else if(posed.has(bone)){
          // A bone that slides under its parent slides as far, scaled, in the same direction of the figure.
          const held=source.get(from).parent, slid=sub(poseOfRow(layout,row)[from].position,source.get(from).rest.position);
          local[bone].position=add(target.get(bone).rest.position,by(turn(inverse(over.rotation),turn(world[held].rotation,slid)),scale));
        }
      }
      settle(bone);
    }
    for(const {mark,tip,lower,upper} of limbs){
      const wanted=add(restB[tip].position,by(sub(world[mark].position,restA[mark].position),scale));
      const solved=solveTwoBoneIk({root:placed[upper].position,mid:placed[lower].position,tip:placed[tip].position,target:wanted});
      if(!solved.reached)missed.push({tick,mark,by:solved.residual});
      const held=placed[tip].rotation, parent=target.get(upper).parent, over=parent===null?[0,0,0,1]:placed[parent].rotation;
      const high=unit(multiply(solved.rootRotation,placed[upper].rotation)), low=unit(multiply(solved.midRotation,placed[lower].rotation));
      local[upper].rotation=unit(multiply(inverse(over),high));local[lower].rotation=unit(multiply(inverse(high),low));local[tip].rotation=unit(multiply(inverse(low),held));
    }
    const morphs=Object.fromEntries(layout.morphs.map((name,i)=>[name,row[layout.size+i]]));
    return {tick,morphs,pose:Object.fromEntries(mapped.map(bone=>[bone,{rotation:local[bone].rotation,...(posed.has(bone)&&{position:local[bone].position})}]))};
  });
  return {clip:{length:read.length,loop:read.loop,keys},scale,missed};
}
