// Inspection of a running world from outside it: entities, the boxes they are
// in, touching pairs, contacts of the solver, joints, named probes, resources
// and cost, plus the first tick at which two traces part. Everything is read through the world's own read-only calls; nothing
// here imports the physics or a renderer, and a capture that cannot be taken
// is reported, never thrown into the run.
import {axesOf} from '../src/convex-distance.js';
import {sampleRigidEnergy} from './rigid-energy.js';
export {rigidEnergyChange} from './rigid-energy.js';
import {describeEntities} from '../src/entities.js';
import {boundsOf} from '../src/pair-sweep.js';

export const PROBE_KINDS=Object.freeze(['raycast','overlapSphere','overlapBox','overlapCapsule','sweepSphere','sweepBox','sweepCapsule','overlap','sweep','sweepAll']);
export const MAX_PROBES=64, MAX_MARGIN=.1, DEFAULT_MARGIN=.002, DEFAULT_CAPTURE_BYTES=262144, MAX_TRACE=65536;

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;

// As far as the queries of a world go, and as many triangles as one of them gives.
const REACH=[10_000,10_000,10_000], MOST_TRIANGLES=1_048_576;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
/** A direction, or a point about the origin, of a frame turned by `rotation`. */
const turned=(rotation,v)=>{const axes=axesOf(rotation);return [0,1,2].map(k=>axes[0][k]*v[0]+axes[1][k]*v[1]+axes[2][k]*v[2]);};
const unit=v=>v.map(x=>x/Math.hypot(...v));
/** The angle between two unit vectors; unlike an arc cosine, it tells a microradian from none. */
const between=(u,v)=>2*Math.atan2(Math.hypot(...u.map((x,k)=>x-v[k])),Math.hypot(...u.map((x,k)=>x+v[k])));

// Lowest point of a primitive collider at a pose, for the implicit ground at y = 0.
function lowest(shape,pose){
  const [x,y,z,w]=pose.rotation, up=1-2*(x*x+z*z);
  if(shape.kind==='sphere')return pose.position[1]-shape.radius;
  if(shape.kind==='capsule')return pose.position[1]-Math.abs(up)*shape.halfHeight-shape.radius;
  const [hx,hy,hz]=shape.halfExtents;
  return pose.position[1]-Math.abs(2*(x*y+w*z))*hx-Math.abs(up)*hy-Math.abs(2*(y*z-w*x))*hz;
}

/**
 * Watch a world without touching it. `document` is the document the world
 * was created from. The capture budget and the engine budget are separate:
 * neither is charged to the other.
 */
export function createWorldInspector(world,document,options={}){
  if(!plain(options)||Object.keys(options).some(key=>!['margin','budget','engineMillis','now'].includes(key)))throw new TypeError('inspect: invalid options');
  const {margin=DEFAULT_MARGIN,budget={},engineMillis,now=()=>performance.now()}=options;
  if(!finite(margin,0,MAX_MARGIN))throw new RangeError('inspect: margin must be 0 to '+MAX_MARGIN+' m');
  if(!plain(budget)||Object.keys(budget).some(key=>key!=='bytes'&&key!=='millis'))throw new TypeError('inspect: invalid capture budget');
  const maxBytes=budget.bytes??DEFAULT_CAPTURE_BYTES, maxMillis=budget.millis;
  if(!Number.isInteger(maxBytes)||maxBytes<1||(maxMillis!==undefined&&!finite(maxMillis,0,60_000)))throw new RangeError('inspect: invalid capture budget');
  if(engineMillis!==undefined&&!finite(engineMillis,0,60_000))throw new RangeError('inspect: invalid engine budget');
  if(typeof now!=='function')throw new TypeError('inspect: now must be a function');
  // The document is read once: entity records and the shapes of the bodies that can be probed.
  const records=describeEntities(document), simulation=document.simulation??{};
  const bodies=(simulation.bodies??[]).map(body=>structuredClone(body));
  const flatGround=simulation.terrain===undefined;
  const counts={ok:0,unavailable:0,maxBytes:0,totalMillis:0,maxMillis:0};
  const engine={ticks:0,timed:0,totalMillis:0,maxMillis:0,overBudget:[]};
  // Milliseconds by part of the step, added up over the steps that told them.
  let parts=null, asks=typeof world.profile==='function';
  const addUp=(into,from)=>{
    for(const [name,value] of Object.entries(from)){
      if(name==='tick')continue;
      if(plain(value))addUp(into[name]??={},value);else if(Number.isFinite(value))into[name]=(into[name]??0)+value;
    }
    return into;
  };
  const reasons={};

  const read=(name,...args)=>{
    if(typeof world[name]!=='function')throw new Error('the world offers no '+name);
    return world[name](...args);
  };
  const byName=(p,q)=>p[0]<q[0]?-1:p[0]>q[0]?1:p[1]<q[1]?-1:p[1]>q[1]?1:0;
  function touching(){
    // The world's own sweep over all its solids, when it has one: every shape,
    // the actors, and the ground whatever it is made of.
    if(typeof world.touching==='function'){
      const met=world.touching({margin}).pairs, ground=pair=>pair.b.kind==='terrain';
      return {margin,pairs:met.filter(pair=>!ground(pair)).map(({a,b})=>a.id<b.id?[a.id,b.id]:[b.id,a.id]).sort(byName),
        grounded:met.filter(ground).map(({a})=>a.id).sort(),skipped:[],truncated:false};
    }
    const pairs=new Map(), grounded=[], skipped=[];
    let truncated=false;
    for(const body of bodies){
      // Moving bodies only: a pair of fixed bodies is never listed, and a sensor is a fixed body.
      if(body.mode==='fixed')continue;
      const pose=read('pose',body.id), shape=body.shape;
      if(!pose)continue;
      if(!['sphere','box','capsule'].includes(shape?.kind)){skipped.push(body.id);continue;}
      const common={center:pose.position,excludeBodyIds:[body.id],maxHits:64};
      // The body's own shape, grown by the margin, at its committed pose.
      const result=shape.kind==='sphere'?read('overlapSphere',{...common,radius:shape.radius+margin})
        :shape.kind==='box'?read('overlapBox',{...common,rotation:pose.rotation,halfExtents:shape.halfExtents.map(v=>v+margin)})
        :read('overlapCapsule',{...common,rotation:pose.rotation,radius:shape.radius+margin,halfHeight:shape.halfHeight});
      truncated||=result.truncated;
      // The world's queries do not return sensors, so none is listed here either.
      for(const hit of result.hits){
        const pair=body.id<hit.id?[body.id,hit.id]:[hit.id,body.id];
        pairs.set(pair[0]+'\n'+pair[1],pair);
      }
      if(flatGround&&lowest(shape,pose)<=margin)grounded.push(body.id);
    }
    return {margin,pairs:[...pairs.values()].sort(byName),
      // Bodies resting on the implicit flat ground; unknown (null) when the world has a terrain.
      grounded:flatGround?grounded.sort():null,skipped:skipped.sort(),truncated};
  }
  function entities(check){
    return records.map(record=>{
      check();
      const pose=read('pose',record.id), out={id:record.id,lifetime:record.lifetime,components:Object.keys(record.components),present:pose!==undefined};
      if(pose)out.pose={position:[...pose.position],rotation:[...pose.rotation]};
      if(record.components.body&&typeof world.rigidBodyKinematics==='function'){
        const kinematics=world.rigidBodyKinematics(record.id), reference=world.rigidBodyReference?.(record.id);
        if(kinematics)out.kinematics=structuredClone(kinematics);
        if(reference)out.generation=reference.generation;
      }
      const removal=world.removal?.(record.id);
      if(removal)out.removal=structuredClone(removal);
      return out;
    });
  }
  // The box around all that each is made of, in the frame of the world: told by one read of it, so of one tick, and whatever
  // its shape. Who was admitted since is there, and who has left is not.
  function bounds(){
    const boxes=new Map();
    for(const {id,shape,position,rotation,triangles} of read('around',{center:[0,0,0],halfExtents:REACH,targets:['bodies','actors'],maxTriangles:MOST_TRIANGLES}).solids){
      if(!boxes.has(id))boxes.set(id,{id,min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});
      const {min,max}=boxes.get(id), grow=(low,high)=>{for(let k=0;k<3;k++){min[k]=Math.min(min[k],low[k]);max[k]=Math.max(max[k],high[k]);}};
      if(shape)grow(...boundsOf(shape,position,rotation));
      else for(let i=0;i<triangles.length;i+=3){const at=triangles.subarray(i,i+3);grow(at,at);}
    }
    return [...boxes.values()];
  }
  // What the joints of the document hold: where, how far its two ends are from where it has them, and how far it has gone.
  function joints(){
    return (simulation.joints??[]).map((joint,index)=>{
      const {a,b,kind='spherical'}=joint, first=read('pose',a), second=read('pose',b), named={joint:index,kind,a,b};
      if(!first||!second)return {...named,present:false};
      const [at,end]=[[first,joint.anchorA],[second,joint.anchorB]].map(([{position,rotation},anchor])=>turned(rotation,anchor).map((v,k)=>v+position[k])), gap=end.map((v,k)=>v-at[k]), out={...named,present:true,at,apart:Math.hypot(...gap)};
      if(kind==='prismatic'){
        const axis=turned(first.rotation,unit(joint.axis)), travel=dot(gap,axis), from=axesOf(first.rotation), to=axesOf(second.rotation);
        return {...out,axis,apart:Math.hypot(...gap.map((v,k)=>v-travel*axis[k])),lean:Math.max(...from.map((v,k)=>between(v,to[k]))),travel,limits:[...joint.limits]};
      }
      if(kind==='revolute'){
        const axis=turned(first.rotation,unit(joint.axisA)), {joint:_,tick,...state}=read('jointState',index);
        return {...out,axis,lean:between(axis,turned(second.rotation,unit(joint.axisB))),...state};
      }
      return out;
    });
  }
  function resources(){
    const present=records.filter(record=>read('pose',record.id)!==undefined).length;
    const modes={fixed:0,dynamic:0,kinematic:0};
    for(const body of bodies)if(!body.sensor)modes[body.mode]++;
    let binary=0;
    const rest=JSON.stringify(read('checkpoint'),(key,value)=>{
      if(!(value instanceof Uint8Array))return value;
      binary+=value.length;
      return null;
    });
    return {entities:records.length,present,bodies:modes,sensors:bodies.filter(body=>body.sensor).length,
      actors:(simulation.actors??[]).length,joints:(simulation.joints??[]).length,
      nodes:document.scene.nodes.length,materials:(document.scene.materials??[]).length,textures:(document.scene.textures??[]).length,
      checkpointBytes:binary+new TextEncoder().encode(rest).length};
  }
  const unavailable=(tick,reason)=>{
    counts.unavailable++;
    const kind=reason.split(':')[0];
    reasons[kind]=(reasons[kind]??0)+1;
    return {status:'unavailable',tick,reason};
  };

  return {
    /**
     * Read the world at its committed tick. Returns `{status: 'ok', …}` or
     * `{status: 'unavailable', reason}`; it does not throw for anything that
     * happens while reading.
     */
    capture(request={}){
      let tick=null;
      try{
        tick=world.tick;
        if(!plain(request)||Object.keys(request).some(key=>!['entities','bounds','contacts','solver','joints','probes','resources','energy'].includes(key)))throw new Error('invalid request');
        const {probes=[]}=request;
        if(!Array.isArray(probes)||probes.length>MAX_PROBES)throw new Error('invalid request: at most '+MAX_PROBES+' probes');
        const started=now(), out={status:'ok',tick};
        // Between two reads: a capture that has spent its time goes no further.
        const check=()=>{
          if(maxMillis===undefined)return;
          const spent=now()-started;
          if(!(spent<=maxMillis))throw new Error('over budget: '+spent+' ms for a budget of '+maxMillis);
        };
        if(request.entities)out.entities=entities(check);
        check();
        if(request.bounds)out.bounds=bounds();
        check();
        if(request.contacts)out.contacts=touching();
        check();
        if(request.solver)out.solver=read('contacts');
        if(request.joints)out.joints=joints();
        if(request.energy){
          check();
          out.energy=sampleRigidEnergy(world,check);
        }
        if(probes.length)out.probes=probes.map((probe,i)=>{
          check();
          if(!plain(probe)||typeof probe.id!=='string'||!PROBE_KINDS.includes(probe.kind))throw new Error('invalid request: probe '+i);
          const result=read(probe.kind,probe.query);
          return {id:probe.id,kind:probe.kind,result:result===undefined?null:structuredClone(result)};
        });
        check();
        if(request.resources)out.resources=resources();
        const bytes=JSON.stringify(out).length, millis=now()-started;
        if(world.tick!==tick)throw new Error('the world moved during the capture');
        if(bytes>maxBytes)return unavailable(tick,'over budget: '+bytes+' bytes for a budget of '+maxBytes);
        if(maxMillis!==undefined&&!(millis<=maxMillis))return unavailable(tick,'over budget: '+millis+' ms for a budget of '+maxMillis);
        counts.ok++;counts.maxBytes=Math.max(counts.maxBytes,bytes);
        if(Number.isFinite(millis)){counts.totalMillis+=millis;counts.maxMillis=Math.max(counts.maxMillis,millis);}
        out.cost={bytes,millis};
        return out;
      }catch(error){
        const reason=String(error?.message??error);
        return unavailable(tick,reason.startsWith('over budget: ')?reason:'failed: '+reason);
      }
    },
    /**
     * `world.step` with its wall time noted. The receipt is the world's own;
     * a clock that fails costs the measurement, never the step.
     */
    step(commands,stepOptions){
      let started;
      try{started=now();}catch{started=NaN;}
      const receipt=stepOptions===undefined?world.step(commands):world.step(commands,stepOptions);
      let millis;
      try{millis=now()-started;}catch{millis=NaN;}
      engine.ticks++;
      if(Number.isFinite(millis)){
        engine.timed++;engine.totalMillis+=millis;engine.maxMillis=Math.max(engine.maxMillis,millis);
        if(engineMillis!==undefined&&millis>engineMillis&&engine.overBudget.length<MAX_TRACE)engine.overBudget.push(receipt.tick);
      }
      // A world created with a clock says where the time of its step went.
      // One created without says so once.
      if(asks){
        const told=world.profile();
        if(told){parts??={steps:0};parts.steps++;addUp(parts,told);}else asks=false;
      }
      return receipt;
    },
    /** Totals so far: captures on one side, engine steps on the other. */
    report(){
      return {capture:{...counts,reasons:{...reasons}},engine:{...engine,overBudget:[...engine.overBudget],...(parts?{parts:structuredClone(parts)}:{})}};
    },
  };
}

const isList=value=>Array.isArray(value)||ArrayBuffer.isView(value);
// Path and values of the first leaf at which two JSON-like values differ, or null.
function differ(a,b,path,ignore,tolerance){
  if(Object.is(a,b)||(tolerance>0&&typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<=tolerance))return null;
  if(isList(a)&&isList(b)){
    for(let i=0;i<Math.max(a.length,b.length);i++){
      const found=differ(a[i],b[i],path+'['+i+']',ignore,tolerance);
      if(found)return found;
    }
    return null;
  }
  if(plain(a)&&plain(b)){
    for(const key of [...new Set([...Object.keys(a),...Object.keys(b)])]){
      if(path===''&&ignore.includes(key))continue;
      const found=differ(a[key],b[key],path===''?key:path+'.'+key,ignore,tolerance);
      if(found)return found;
    }
    return null;
  }
  return {path,a,b};
}

/**
 * The first record at which two traces part. A trace is a list of records
 * with a `tick` (receipts, captures, checkpoints), in tick order. Returns
 * `{tick, index, path, a, b}`, or null when they are the same. `ignore` names
 * top-level fields left out of the comparison, such as a capture's `cost`.
 * Numbers no further apart than `tolerance` (0 unless given) are the same: two
 * engines that round differently part at once, and it is not what is looked for.
 */
export function firstDivergence(a,b,options={}){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length>MAX_TRACE||b.length>MAX_TRACE)throw new TypeError('inspect: a trace is a list of at most '+MAX_TRACE+' records');
  const {ignore=[],tolerance=0}=options;
  if(!plain(options)||Object.keys(options).some(key=>key!=='ignore'&&key!=='tolerance')||!Array.isArray(ignore)||ignore.some(key=>typeof key!=='string')||!finite(tolerance,0,Number.MAX_VALUE))throw new TypeError('inspect: invalid options');
  for(let index=0;index<Math.max(a.length,b.length);index++){
    const left=a[index], right=b[index];
    if(left===undefined||right===undefined)
      return {tick:(left??right)?.tick??null,index,path:'',a:left===undefined?undefined:'record',b:right===undefined?undefined:'record'};
    const found=differ(left,right,'',ignore,tolerance);
    if(found)return {tick:left?.tick??right?.tick??null,index,...found};
  }
  return null;
}
