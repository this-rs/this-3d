// Bridges between Three animation data and renderer-free pose clips. Nothing
// here imports Three: tracks and objects are read through the few members used.
import {MAX_CLIP_KEYS} from './pose-graph.js';

const fail=message=>{throw new RangeError('pose-three: '+message);};
const CHANNELS={quaternion:'rotation',position:'position'};

/**
 * Resample a Three `AnimationClip` on integer ticks. Rotation and position
 * tracks become a pose clip that is exact on every tick, whatever the
 * interpolation of the source; tracks it does not carry are listed in
 * `skipped`. A looping clip must last a whole number of ticks.
 */
export function poseClipFromAnimation(animation,options={}){
  const {ticksPerSecond=60,loop=false,bones}=options;
  if(Object.keys(options).some(key=>!['ticksPerSecond','loop','bones'].includes(key)))fail('unknown option');
  if(!Number.isInteger(ticksPerSecond)||ticksPerSecond<1||ticksPerSecond>1000||typeof loop!=='boolean')fail('invalid tick rate or loop');
  if(bones!==undefined&&(!Array.isArray(bones)||bones.some(name=>typeof name!=='string')))fail('bones must be a list of names');
  const duration=animation?.duration, tracks=animation?.tracks;
  if(!Number.isFinite(duration)||duration<=0||!Array.isArray(tracks))fail('expected an animation clip with a positive duration');
  const exact=duration*ticksPerSecond, length=Math.max(1,Math.ceil(exact-1e-9));
  if(length+1>MAX_CLIP_KEYS)fail('the clip needs more than '+MAX_CLIP_KEYS+' keys at this tick rate');
  if(loop&&Math.abs(exact-length)>1e-9)fail('a looping clip must last a whole number of ticks');
  const wanted=bones&&new Set(bones), readers=[], skipped=[], seen=new Set();
  for(const track of tracks){
    const split=typeof track?.name==='string'?track.name.lastIndexOf('.'):-1;
    const bone=split<1?'':track.name.slice(0,split), channel=CHANNELS[track.name.slice(split+1)];
    if(!channel||(wanted&&!wanted.has(bone))){skipped.push(String(track?.name));continue;}
    if(seen.has(bone+'\n'+channel))fail('two tracks drive '+track.name);
    seen.add(bone+'\n'+channel);
    const size=channel==='rotation'?4:3;
    // A glTF cubic track stores an in-tangent, a value and an out-tangent per key.
    if(track.getValueSize()!==size&&track.getValueSize()!==size*3)fail('unexpected value size on '+track.name);
    readers.push({bone,channel,size,interpolant:track.createInterpolant(new Float64Array(size))});
  }
  if(readers.length===0)fail('no rotation or position track to carry');
  const keys=[];
  for(let tick=0;tick<=length;tick++){
    const time=Math.min(tick/ticksPerSecond,duration), pose={};
    for(const {bone,channel,size,interpolant} of readers){
      const value=Array.from(interpolant.evaluate(time).slice(0,size));
      if(value.some(v=>!Number.isFinite(v)))fail('a track of '+bone+' is not finite at tick '+tick);
      if(channel==='rotation'){
        const norm=Math.hypot(...value);
        if(!(norm>1e-6))fail('a rotation of '+bone+' has no direction at tick '+tick);
        for(let i=0;i<4;i++)value[i]/=norm;
      }
      (pose[bone]??={})[channel]=value;
    }
    keys.push({tick,pose});
  }
  return {clip:{length,loop,keys},skipped};
}

/**
 * Bind named bones below `root` once. `apply` writes a pose (and named morph
 * weights) to them; `read` returns their current local pose. A missing or
 * ambiguous bone fails here, before the first frame.
 */
export function bindPose(root,bones){
  if(!root||typeof root.traverse!=='function'||!Array.isArray(bones)||bones.length<1)fail('expected a root object and a list of bone names');
  const found=new Map(), morphed=[];
  root.traverse(node=>{
    if(node===root)return;
    if(node.name)found.set(node.name,found.has(node.name)?null:node);
    if(node.morphTargetDictionary&&node.morphTargetInfluences)morphed.push(node);
  });
  const bound=new Map();
  for(const name of bones){
    if(typeof name!=='string'||bound.has(name))fail('bone names must be distinct strings');
    const node=found.get(name);
    if(!node)fail((node===null?'ambiguous':'missing')+' bone '+name);
    bound.set(name,node);
  }
  return {
    apply(pose,morphs={}){
      for(const name of Object.keys(pose))if(!bound.has(name))fail('the pose moves an unbound bone '+name);
      for(const [name,node] of bound){
        const value=pose[name];
        if(value?.rotation)node.quaternion.fromArray(value.rotation);
        if(value?.position)node.position.fromArray(value.position);
      }
      for(const [name,weight] of Object.entries(morphs))for(const node of morphed){
        const index=node.morphTargetDictionary[name];
        if(index!==undefined)node.morphTargetInfluences[index]=weight;
      }
    },
    read(){
      const pose={};
      for(const [name,node] of bound)pose[name]={rotation:node.quaternion.toArray(),position:node.position.toArray()};
      return pose;
    },
  };
}
