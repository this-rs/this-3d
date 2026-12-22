// Renderer-free pose composition: masked layers, one-axis blend spaces and
// root motion as an explicit output. Plain numbers, no clock and no state.
export const MAX_BONES=256, MAX_LAYERS=16, MAX_SAMPLES=32, MAX_KEYS=4096, COORDINATE_LIMIT=1e6;
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const vec=(v,n,limit)=>Array.isArray(v)&&v.length===n&&v.every(x=>finite(x,-limit,limit));
const fail=message=>{throw new RangeError('pose-blend: '+message);};
const CHANNELS=['rotation','position','scale'];
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const keysOf=(value,allowed,label)=>{
  if(!plain(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail('invalid '+label);
};
const dot4=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
const unit=q=>{const n=Math.hypot(...q);return [q[0]/n,q[1]/n,q[2]/n,q[3]/n];};

function readPose(pose,label){
  if(!plain(pose))fail('invalid '+label);
  const names=Object.keys(pose);
  if(names.length>MAX_BONES)fail(label+' exceeds the bone budget');
  for(const name of names){
    const bone=pose[name];
    keysOf(bone,['rotation','position','scale'],label+' bone '+name);
    if(bone.rotation!==undefined&&(!vec(bone.rotation,4,1.000001)||Math.abs(Math.hypot(...bone.rotation)-1)>1e-6))
      fail(label+' bone '+name+' rotation is not a unit quaternion');
    if(bone.position!==undefined&&!vec(bone.position,3,COORDINATE_LIMIT))fail(label+' bone '+name+' position is out of range');
    if(bone.scale!==undefined&&!vec(bone.scale,3,COORDINATE_LIMIT))fail(label+' bone '+name+' scale is out of range');
  }
  return names;
}

/** Shortest-arc interpolation; `q` and `-q` are the same input. */
export function slerpRotation(from,to,weight){
  if(!vec(from,4,1.000001)||!vec(to,4,1.000001)||!finite(weight,0,1))fail('invalid rotation blend');
  let cosine=dot4(from,to);
  // Both signs encode one rotation: stay on the hemisphere of `from`.
  const sign=cosine<0?-1:1;
  cosine*=sign;
  if(cosine>1-1e-12)return unit(from.map((v,i)=>v+(sign*to[i]-v)*weight));
  const angle=Math.acos(Math.min(1,cosine)), scale=1/Math.sin(angle);
  const a=Math.sin((1-weight)*angle)*scale, b=Math.sin(weight*angle)*scale*sign;
  return unit(from.map((v,i)=>a*v+b*to[i]));
}

const multiply=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
// Additive: the layer's departure from its reference, scaled, applied in the bone's own frame.
const addBone=(base,over,reference,weight)=>{
  const out={};
  if(base.rotation)out.rotation=!over.rotation?[...base.rotation]:unit(multiply(base.rotation,
    slerpRotation([0,0,0,1],multiply([-reference.rotation[0],-reference.rotation[1],-reference.rotation[2],reference.rotation[3]],over.rotation),weight)));
  if(base.position)out.position=!over.position?[...base.position]:base.position.map((v,i)=>v+(over.position[i]-reference.position[i])*weight);
  // A size departs from another as a ratio: twice the reference doubles whatever is under it.
  if(base.scale)out.scale=!over.scale?[...base.scale]:base.scale.map((v,i)=>v*(1+(over.scale[i]/reference.scale[i]-1)*weight));
  return out;
};
const mixBone=(base,over,weight)=>{
  const out={};
  if(base?.rotation||over.rotation)
    out.rotation=!base?.rotation?[...over.rotation]:!over.rotation?[...base.rotation]:slerpRotation(base.rotation,over.rotation,weight);
  for(const line of ['position','scale'])if(base?.[line]||over[line])
    out[line]=!base?.[line]?[...over[line]]:!over[line]?[...base[line]]:base[line].map((v,i)=>v+(over[line][i]-v)*weight);
  return out;
};

/**
 * Apply layers in order over a base pose. A layer replaces a bone by
 * `weight × mask[bone]`; a bone outside its mask is left exactly as it was.
 * A layer with a `reference` pose is additive: it adds its departure from
 * that reference instead of replacing.
 * With `previous`, each output rotation keeps the sign nearest to it.
 */
export function blendPoses(base,layers=[],options={}){
  keysOf(options,['previous'],'options');
  const names=new Set(readPose(base,'base pose'));
  if(!Array.isArray(layers)||layers.length>MAX_LAYERS)fail('invalid layer list');
  const out={};
  for(const name of names)out[name]=mixBone(undefined,base[name],1);
  for(const [index,layer] of layers.entries()){
    keysOf(layer,['pose','weight','mask','reference'],'layer '+index);
    const weight=layer.weight??1;
    if(!finite(weight,0,1))fail('layer '+index+' weight must be within 0..1');
    const boneNames=readPose(layer.pose,'layer '+index+' pose');
    const mask=layer.mask;
    if(mask!==undefined&&(!plain(mask)||Object.keys(mask).length>MAX_BONES||Object.values(mask).some(v=>!finite(v,0,1))))
      fail('layer '+index+' mask must map bone names to weights within 0..1');
    const reference=layer.reference;
    if(reference!==undefined){
      // An additive layer is read against its own reference pose, channel for channel.
      const referenceNames=readPose(reference,'layer '+index+' reference');
      if(referenceNames.length!==boneNames.length||boneNames.some(name=>!Object.hasOwn(reference,name)
        ||CHANNELS.some(channel=>!reference[name][channel]!==!layer.pose[name][channel])))
        fail('layer '+index+' reference must pose the same bones and channels as its pose');
      if(referenceNames.some(name=>reference[name].scale?.includes(0)))fail('layer '+index+' reference has a size of zero, which nothing is a ratio of');
    }
    for(const name of boneNames){
      // An unlisted bone in a mask has weight zero.
      const amount=weight*(mask===undefined?1:mask[name]??0);
      if(amount===0)continue;
      if(!names.has(name))fail('layer '+index+' moves an unknown bone '+name);
      if(reference===undefined){out[name]=mixBone(out[name],layer.pose[name],amount);continue;}
      const over=layer.pose[name];
      if(CHANNELS.some(channel=>over[channel]&&!out[name][channel]))fail('layer '+index+' adds to a channel the base does not pose: '+name);
      out[name]=addBone(out[name],over,reference[name],amount);
    }
  }
  return options.previous===undefined?out:nearerSigns(out,options.previous);
}
/** Each rotation of `pose` written with the sign nearer to `previous`. Changes `pose`, which the caller owns. */
export function nearerSigns(pose,previous){
  readPose(previous,'previous pose');
  for(const name of Object.keys(pose)){
    const before=previous[name]?.rotation, now=pose[name].rotation;
    if(before&&now&&dot4(before,now)<0)pose[name].rotation=now.map(v=>-v);
  }
  return pose;
}

/**
 * One-axis blend space: `samples` are `{at, pose}` in strictly increasing
 * `at`; the value is clamped to their range.
 */
export function blendSpace1D(samples,value){
  if(!Array.isArray(samples)||samples.length<1||samples.length>MAX_SAMPLES||!Number.isFinite(value))fail('invalid blend space');
  samples.forEach((sample,i)=>{
    keysOf(sample,['at','pose'],'blend sample '+i);
    if(!finite(sample.at,-COORDINATE_LIMIT,COORDINATE_LIMIT)||(i>0&&!(sample.at>samples[i-1].at)))fail('blend samples must have strictly increasing `at`');
  });
  let upper=samples.findIndex(sample=>sample.at>=value);
  if(upper===-1)upper=samples.length-1;
  const lower=Math.max(0,samples[upper].at===value||upper===0?upper:upper-1);
  const a=samples[lower], b=samples[upper];
  const weight=lower===upper?0:Math.max(0,Math.min(1,(value-a.at)/(b.at-a.at)));
  const namesA=readPose(a.pose,'blend sample pose'), namesB=readPose(b.pose,'blend sample pose');
  if(namesA.length!==namesB.length||namesA.some(name=>!Object.hasOwn(b.pose,name)))fail('blend samples must pose the same bones');
  return {pose:blendPoses(a.pose,[{pose:b.pose,weight}]),lower,upper,weight};
}

function readTrack(track){
  keysOf(track,['keys','loop'],'root track');
  const {keys,loop=false}=track;
  if(typeof loop!=='boolean'||!Array.isArray(keys)||keys.length<2||keys.length>MAX_KEYS)fail('invalid root track');
  keys.forEach((key,i)=>{
    keysOf(key,['tick','position'],'root key '+i);
    if(!Number.isInteger(key.tick)||key.tick<0||key.tick>0x7fffffff||(i===0?key.tick!==0:key.tick<=keys[i-1].tick)||!vec(key.position,3,COORDINATE_LIMIT))
      fail('root keys need integer ticks from 0, strictly increasing, and bounded positions');
  });
  return {keys,loop,length:keys.at(-1).tick,cycle:keys.at(-1).position.map((v,i)=>v-keys[0].position[i])};
}
const sampleKeys=(keys,tick)=>{
  let i=1;
  while(i<keys.length-1&&keys[i].tick<tick)i++;
  const a=keys[i-1], b=keys[i], t=(tick-a.tick)/(b.tick-a.tick);
  return a.position.map((v,k)=>v+(b.position[k]-v)*t);
};

/**
 * Root translation as an output. Returns the unbounded root position at an
 * integer `tick` (a looping track keeps accumulating its per-cycle
 * displacement) and the same-phase position inside the clip.
 */
export function sampleRootTrack(track,tick){
  const {keys,loop,length,cycle}=readTrack(track);
  if(!Number.isInteger(tick)||tick<0||tick>0x7fffffff)fail('root tick must be a non-negative integer');
  const cycles=loop?Math.floor(tick/length):0, local=loop?tick-cycles*length:Math.min(tick,length);
  const inClip=sampleKeys(keys,local);
  return {cycles,local,inClip,position:inClip.map((v,i)=>v+cycles*cycle[i])};
}

/**
 * Displacement of the root between two ticks, for a host to submit as a
 * command to whatever owns the body. Nothing is moved here.
 */
export function rootMotionDelta(track,fromTick,toTick){
  if(!Number.isInteger(fromTick)||!Number.isInteger(toTick)||toTick<fromTick)fail('root motion needs integer ticks with to >= from');
  const a=sampleRootTrack(track,fromTick).position, b=sampleRootTrack(track,toTick).position;
  return b.map((v,i)=>v-a[i]);
}

/** A copy of `pose` whose root bone keeps only its first-key position: animation in place. */
export function withoutRootMotion(pose,rootBone,track){
  readPose(pose,'pose');
  if(typeof rootBone!=='string'||!Object.hasOwn(pose,rootBone))fail('unknown root bone');
  const {keys}=readTrack(track), out={};
  for(const name of Object.keys(pose))out[name]=mixBone(undefined,pose[name],1);
  out[rootBone].position=[...keys[0].position];
  return out;
}
