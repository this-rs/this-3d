// Bridges between Three animation data and renderer-free pose clips. Nothing
// here imports Three: tracks and objects are read through the few members used.
import {GRAPH_FORMAT, MAX_CLIP_KEYS, MAX_MORPHS, admitPoseGraph, poseOf} from './pose-graph.js';

const fail=message=>{throw new RangeError('pose-three: '+message);};
const CHANNELS={quaternion:['rotation',4],position:['position',3],scale:['scale',3]};
const MORPHS='.morphTargetInfluences';
const only=(options,allowed)=>{const key=Object.keys(options).find(name=>!allowed.includes(name));if(key!==undefined)fail('unknown option '+key);};

/** The nodes below `root` by name (null where two share one), and those that have morph targets. */
function survey(root){
  if(!root||typeof root.traverse!=='function')fail('expected a root object');
  const found=new Map(), morphed=[];
  root.traverse(node=>{
    if(node===root)return;
    if(node.name)found.set(node.name,found.has(node.name)?null:node);
    if(node.morphTargetDictionary&&node.morphTargetInfluences)morphed.push(node);
  });
  return {found,morphed};
}
const nodeNamed=({found},name)=>found.get(name)??fail((found.get(name)===null?'ambiguous':'missing')+' bone '+name);

/**
 * Resample a Three `AnimationClip` on integer ticks. Rotation, position and
 * scale tracks become a pose clip that is exact on every tick, whatever the
 * interpolation of the source. Weights of morph targets are carried under the
 * names that the meshes below `root` give them; without `root` those names are
 * not known. Tracks that are not carried are listed in `skipped`. A looping
 * clip must last a whole number of ticks; `ticks` plays it in that many.
 */
export function poseClipFromAnimation(animation,options={}){
  const {ticksPerSecond=60,loop=false,bones,root,ticks,perMesh=false}=options;
  only(options,['ticksPerSecond','loop','bones','root','ticks','perMesh']);
  if(!Number.isInteger(ticksPerSecond)||ticksPerSecond<1||ticksPerSecond>1000||typeof loop!=='boolean')fail('invalid tick rate or loop');
  if(bones!==undefined&&(!Array.isArray(bones)||bones.some(name=>typeof name!=='string')))fail('bones must be a list of names');
  if(typeof perMesh!=='boolean'||(perMesh&&root===undefined))fail('perMesh names the meshes below a root');
  const duration=animation?.duration, tracks=animation?.tracks;
  if(!Number.isFinite(duration)||duration<=0||!Array.isArray(tracks))fail('expected an animation clip with a positive duration');
  const exact=duration*ticksPerSecond, length=ticks??Math.max(1,Math.ceil(exact-1e-9));
  if(!Number.isInteger(length)||length<1)fail('ticks must be a whole number');
  if(length+1>MAX_CLIP_KEYS)fail('the clip needs more than '+MAX_CLIP_KEYS+' keys at this tick rate');
  if(loop&&ticks===undefined&&Math.abs(exact-length)>1e-9)
    fail('a looping clip must last a whole number of ticks: this one lasts '+Number(exact.toFixed(6))+'; give ticks, for example '+Math.max(1,Math.round(exact)));
  const wanted=bones&&new Set(bones), readers=[], weights=[], skipped=[], seen=new Set(), nodes=root===undefined?undefined:survey(root);
  for(const track of tracks){
    const name=typeof track?.name==='string'?track.name:'', morph=name.lastIndexOf(MORPHS), split=morph>0?morph:name.lastIndexOf('.');
    const bone=split<1?'':name.slice(0,split), channel=morph>0?undefined:CHANNELS[name.slice(split+1)];
    if((!channel&&(morph<1||!nodes))||(wanted&&!wanted.has(bone))){skipped.push(String(track?.name));continue;}
    if(seen.has(name))fail('two tracks drive '+name);
    seen.add(name);
    if(channel){
      const [field,size]=channel;
      // A glTF cubic track stores an in-tangent, a value and an out-tangent per key.
      if(track.getValueSize()!==size&&track.getValueSize()!==size*3)fail('unexpected value size on '+name);
      readers.push({bone,channel:field,size,interpolant:track.createInterpolant(new Float64Array(size))});
      continue;
    }
    // Either every target of the mesh, in the order of its influences, or one: `mesh.morphTargetInfluences[smile]`.
    const mesh=nodeNamed(nodes,bone), one=/^\[(.+)\]$/.exec(name.slice(morph+MORPHS.length))?.[1], known=mesh.morphTargetDictionary??{};
    const at=index=>Object.keys(known).find(target=>known[target]===index), all=Array.from(mesh.morphTargetInfluences??[],(_,index)=>at(index));
    const listed=one===undefined?all:[Object.hasOwn(known,one)?one:at(Number(one))];
    if(!listed.length||listed.includes(undefined))fail(bone+' has no name for a morph target of '+name);
    if(track.getValueSize()!==listed.length&&track.getValueSize()!==listed.length*3)fail('unexpected value size on '+name);
    weights.push({bone,names:listed.map(target=>perMesh?bone+'.'+target:target),interpolant:track.createInterpolant(new Float64Array(listed.length))});
  }
  if(readers.length===0&&weights.length===0)fail('no track to carry');
  const keys=[], whose=new Map();
  for(let tick=0;tick<=length;tick++){
    const time=Math.min(ticks===undefined?tick/ticksPerSecond:tick/length*duration,duration), pose={}, morphs={};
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
    for(const {bone,names,interpolant} of weights){
      const value=interpolant.evaluate(time);
      names.forEach((name,i)=>{
        // Weights are stored as 32-bit numbers: one that says 0 or 1 may be off by that much.
        const weight=value[i]>=-1e-6&&value[i]<=1+1e-6?Math.min(1,Math.max(0,value[i])):fail('the weight of '+name+' on '+bone+' leaves 0..1 at tick '+tick);
        if(Object.hasOwn(morphs,name)&&morphs[name]!==weight)fail(whose.get(name)+' and '+bone+' weigh '+name+' differently at tick '+tick+': tell them apart with perMesh');
        morphs[name]=weight;if(!whose.has(name))whose.set(name,bone);
      });
    }
    keys.push({tick,pose,...(weights.length&&{morphs})});
  }
  if(whose.size>MAX_MORPHS)fail('more than '+MAX_MORPHS+' morph weights');
  return {clip:{length,loop,keys},skipped};
}

const unit=q=>{const n=Math.hypot(...q);return n>1e-6?q.map(v=>v/n):fail('a node has no rotation');};
const restOf=node=>({rotation:unit(node.quaternion.toArray().slice(0,4)),position:node.position.toArray(),scale:node.scale.toArray()});
/**
 * The rig of the named bones as they stand now, with every node between them
 * and `root`, parents first: `resolveRigPose` then gives places in the frame
 * of `root`. A node in between that has no name of its own is called `node:n`.
 */
export function rigFromObject(root,bones){
  const nodes=survey(root), wanted=new Set(), names=new Map(), listed=[];
  if(!Array.isArray(bones)||bones.length<1)fail('expected a list of bone names');
  for(const name of bones)for(let node=nodeNamed(nodes,name);node&&node!==root&&!wanted.has(node);node=node.parent)wanted.add(node);
  root.traverse(node=>{
    if(!wanted.has(node))return;
    let name=node.name;
    if(nodes.found.get(name)!==node)for(let n=listed.length;name=`node:${n}`,nodes.found.has(name);)n++;
    names.set(node,name);
    const {scale,...rest}=restOf(node);
    listed.push({name,...(names.has(node.parent)&&{parent:names.get(node.parent)}),rest:{...rest,...(scale.some(v=>v!==1)&&{scale})}});
  });
  return {bones:listed};
}

/** Named bones and the morph targets below a surveyed root, to be written at once. */
function bindNodes(nodes,bones){
  const bound=new Map(), targets=new Map();
  for(const name of bones){
    if(typeof name!=='string'||bound.has(name))fail('bone names must be distinct strings');
    bound.set(name,nodeNamed(nodes,name));
  }
  for(const node of nodes.morphed)for(const [target,index] of Object.entries(node.morphTargetDictionary)){
    for(const name of [target,...(node.name&&nodes.found.get(node.name)===node?[node.name+'.'+target]:[])]){
      if(!targets.has(name))targets.set(name,[]);
      targets.get(name).push([node,index]);
    }
  }
  return {bound,targets,apply(pose,morphs){
    for(const name of Object.keys(pose))if(!bound.has(name))fail('the pose moves an unbound bone '+name);
    for(const [name,node] of bound){
      const value=pose[name];
      if(value?.rotation)node.quaternion.fromArray(value.rotation);
      if(value?.position)node.position.fromArray(value.position);
      if(value?.scale)node.scale.fromArray(value.scale);
    }
    for(const [name,weight] of Object.entries(morphs))for(const [node,index] of targets.get(name)??[])node.morphTargetInfluences[index]=weight;
  }};
}
/** What nodes and morph targets stand at, for others of the same names. */
function stand({bound,targets},other){
  for(const [name,node] of bound){
    const to=other.bound.get(name);
    for(const field of ['quaternion','position','scale'])if(node[field])to[field].fromArray(node[field].toArray());
  }
  for(const [name,[[node,index]]] of targets)for(const [to,at] of other.targets.get(name)??[])to.morphTargetInfluences[at]=node.morphTargetInfluences[index];
}
/** Things that were prepared, each known by a token of its own: only who gave it knows what it stands for. */
function tokens(){
  const held=new WeakMap();
  return {give(value){const token=Object.freeze({});held.set(token,value);return token;},take:token=>held.get(token)??fail('it moves to what it prepared')};
}
/**
 * Bind named bones below `root` once. `apply` writes a pose (and named morph
 * weights) to them; `read` returns their current local pose. A missing or
 * ambiguous bone fails here, before the first frame. A weight is written to
 * every mesh that has a target of that name, or, as `mesh.target`, to one.
 * `prepare` finds the same bones below another root, and `moveTo` writes to
 * them from now on, once they stand as those that are left do: it returns
 * what goes back.
 */
export function bindPose(root,bones){
  if(!root||typeof root.traverse!=='function'||!Array.isArray(bones)||bones.length<1)fail('expected a root object and a list of bone names');
  const {give,take}=tokens();
  let at=bindNodes(survey(root),bones);
  return {
    apply(pose,morphs={}){at.apply(pose,morphs);},
    read(){
      const pose={};
      for(const [name,node] of at.bound)pose[name]={rotation:node.quaternion.toArray(),position:node.position.toArray(),...(node.scale&&{scale:node.scale.toArray()})};
      return pose;
    },
    prepare:other=>give(bindNodes(survey(other),bones)),
    moveTo(token){
      const next=take(token);
      if(next===at)return token;
      const left=give(at);
      stand(at,next);at=next;
      return left;
    },
  };
}

const inside=(root,node)=>{for(let above=node.parent;above;above=above.parent)if(above===root)return true;return false;};
const pick=(value,keep)=>Object.fromEntries(Object.entries(value).filter(([key])=>keep(key)));
/**
 * Play the animations of a loaded asset through a pose graph instead of one
 * after the other. `clips` lists the animations to use, by name, with `loop`
 * and `ticks` for each; the states, transitions, parameters and events are
 * those of a graph document. A bone or a morph that a clip leaves alone rests,
 * during that clip, as it stands now.
 *
 * The host keeps the state and advances it with `advanceGraph(graph, …)`;
 * `sample` writes the pose of a state to the asset and returns it, `stop`
 * puts back what was there.
 */
export function createGraphAnimator(root,animations,options){
  if(options===null||typeof options!=='object')fail('expected options');
  only(options,['clips','ticksPerSecond','parameters','events','states','initial','transitions']);
  const {clips,ticksPerSecond=60,...document}=options;
  if(clips===null||typeof clips!=='object'||Array.isArray(clips)||!Object.keys(clips).length)fail('expected animations, and the clips to use by name');
  let at=graphOf(root,animations,clips,ticksPerSecond), written=false;
  const graph=admitPoseGraph({...document,format:GRAPH_FORMAT,...at.document}), {give,take}=tokens();
  return {
    graph,
    sample(state,parameters,poseOptions){
      const out=poseOf(graph,state,parameters,poseOptions), lost=at.nodes.find(node=>!inside(at.root,node));
      // Nothing is written unless everything can be.
      if(lost)throw new Error('Animation target '+lost.name+' no longer belongs to the visual subtree');
      at.apply(out.pose,out.morphs);written=true;
      return out;
    },
    stop(){
      if(!written)return false;
      // What has left the asset is no longer this animator's to write.
      at.apply(pick(at.rest,bone=>inside(at.root,at.bound.get(bone))),pick(at.still,name=>inside(at.root,at.targets.get(name)[0][0])));written=false;
      return true;
    },
    /**
     * What it takes to play the same graph below another root: refused when its bones do not hang and rest the same way, or when a
     * clip has one of them elsewhere at some tick. Nothing is written there.
     */
    prepare(other,otherAnimations){
      const next=graphOf(other,otherAnimations,clips,ticksPerSecond);
      requireAlike(at.document,next.document,'');
      return give(next);
    },
    /** Plays below what was prepared from now on, once it stands as what is left does: that is returned, prepared to go back to. */
    moveTo(token){
      const next=take(token);
      if(next===at)return token;
      const left=give(at);
      stand(at,next);at=next;
      return left;
    },
  };
}

// Two assets move alike when no number of a pose is further apart than that: metres, or parts of a turn, of a size, of a shape.
const ALIKE=1e-5;
/** Refuses the bones and clips of another asset by the first thing that is not the same. */
function requireAlike(a,b,path){
  if(typeof a==='number'&&typeof b==='number'){if(!(Math.abs(a-b)<=ALIKE))fail('it does not move the same way: '+path+' is '+b+', not '+a);return;}
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object'){if(a!==b)fail('it does not move the same way: '+path+' is '+b+', not '+a);return;}
  // A turn and its opposite are one.
  if(path.endsWith('.rotation')&&b.length===4&&a.reduce((sum,v,k)=>sum+v*b[k],0)<0)b=b.map(v=>-v);
  const names=Object.keys(a), more=Object.keys(b).find(name=>!Object.hasOwn(a,name));
  if(more!==undefined)fail('it does not move the same way: '+path+'.'+more+' was not there');
  for(const name of names){if(!Object.hasOwn(b,name))fail('it does not move the same way: '+path+'.'+name+' is not there');requireAlike(a[name],b[name],path?path+'.'+name:name);}
}

/** The clips to use of an asset, over the nodes that they move and as these rest: a rig and clips of the pose graph. */
function graphOf(root,animations,clips,ticksPerSecond){
  if(!Array.isArray(animations))fail('expected animations, and the clips to use by name');
  const carried=Object.entries(clips).map(([name,own])=>{
    only(own,['loop','ticks']);
    const found=animations.filter(animation=>animation?.name===name);
    if(found.length!==1)fail((found.length?'two animations are':'no animation is')+' named '+name);
    const {clip,skipped}=poseClipFromAnimation(found[0],{...own,ticksPerSecond,root,perMesh:true});
    if(skipped.length)fail('animation '+name+' has tracks that a pose does not carry: '+skipped.join(', '));
    return [name,clip];
  });
  // Every clip of a graph poses the same channels: what one leaves alone, it holds at rest.
  const channels=new Map(), still={}, rest={};
  for(const [,{keys:[{pose}]}] of carried)for(const [bone,value] of Object.entries(pose))channels.set(bone,new Set([...channels.get(bone)??[],...Object.keys(value)]));
  const bones=[...channels.keys()], {bound,targets,apply}=bindNodes(survey(root),bones);
  for(const [bone,used] of channels)rest[bone]=pick(restOf(bound.get(bone)),channel=>used.has(channel));
  for(const [,{keys:[{morphs={}}]}] of carried)for(const name of Object.keys(morphs)){const [[node,index]]=targets.get(name);still[name]=node.morphTargetInfluences[index];}
  return {root,bound,targets,apply,rest,still,nodes:[...bound.values(),...Object.keys(still).map(name=>targets.get(name)[0][0])],
    document:{rig:bones.length?rigFromObject(root,bones):{bones:[{name:'root'}]},
      clips:Object.fromEntries(carried.map(([name,{length,loop,keys}])=>[name,{length,loop,keys:keys.map(({tick,pose,morphs})=>({tick,morphs:{...still,...morphs},
        pose:Object.fromEntries(bones.map(bone=>[bone,{...rest[bone],...pose[bone]}]))}))}]))}};
}
