// A world document and what admits it: the source of a world as plain data,
// judged without any physics. `createWorld` applies this very admission, and a
// tool that edits documents needs nothing else of the engine.
import {isRotation,validateCollisionGroups,validateBodyMotion,validateMaterial,validatePrismaticJoint,validateRevoluteJoint,validateRevoluteLimits,validateRigidShape,validateSphericalJoint} from './rigid-admission.js';
import {placed} from './document-place.js';
import {isSceneId,validateSceneV2} from './scene-schema.js';
import {MAX_SURFACES,readSurface} from './surfaces.js';
import {detached} from './detached.js';

export const WORLD_FORMAT='this.world/1';
export const MAX_TICK=1_000_000;
export const MAX_BODIES=256, MAX_COLLIDERS=1024, MAX_BIRTHS=32, MAX_WRENCH_MAGNITUDE=1_000_000;
// What a host has published of the static world at once, on top of those: it costs a step next to nothing.
export const MAX_PUBLISHED=1024, MAX_PUBLISHED_COLLIDERS=4096;
const MAX_SENSORS=16, MAX_LIMBS=16;
export const BODY_MODES=['fixed','dynamic','kinematic'];
export const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
export const vec=(v,n,min,max)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(x=>finite(x,min,max));
export const list=(x,n,label)=>{if(!Array.isArray(x)||x.length>n)throw new TypeError(label+' exceeds limit or is not an array');return Array.from(x)};
export const object=(x,keys,label)=>{
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))throw new TypeError('Invalid '+label);
};
export const int=(v,min,max)=>Number.isInteger(v)&&finite(v,min,max);
export const zero=()=>[0,0,0];
export const boxExtents=value=>vec(value,3,Math.fround(.01),3);
const pos=v=>vec(v,3,-1000,1000);

/** The document read once, with everything that `createWorld` builds from: throws for one it refuses. */
export function normalizeWorldDocument(source,assetCatalog){
  object(source,['format','seed','scene','simulation'],'world');
  if(source.format!==WORLD_FORMAT||!int(source.seed??0,0,0xffffffff))throw new TypeError('Invalid world format or seed');
  validateSceneV2(source.scene,{assetCatalog});
  const sceneNodes=new Map(source.scene.nodes.map(n=>[n.id,n]));
  const sim=source.simulation??{};
  object(sim,['gravity','solver','belowWorld','actors','bodies','joints','paths','terrain','surfaces'],'simulation');
  const solver=sim.solver===undefined?'standard':sim.solver;
  if(solver!=='standard'&&solver!=='precision')throw new TypeError('Expected solver standard or precision');
  // A body lower than this has left the world.
  const belowWorld=sim.belowWorld??-4;
  if(!finite(belowWorld,-1e6,0))throw new TypeError('belowWorld is a height in metres from -1000000 to 0');
  const gravity=sim.gravity??[0,-9.81,0];
  if(!vec(gravity,3,-100,100)||gravity[0]!==0||gravity[2]!==0||gravity[1]>0)throw new TypeError('Expected downward Y gravity');
  const actors=list(sim.actors??[],128,'actors'),bodies=list(sim.bodies??[],MAX_BODIES,'bodies');
  const surfaces=new Map();
  list(sim.surfaces??[],MAX_SURFACES,'surfaces').forEach((surface,at)=>placed('simulation.surfaces['+at+']',surface?.id,()=>{
    if(!isSceneId(surface?.id)||surfaces.has(surface.id))throw new TypeError('Surface needs an identifier of its own');
    surfaces.set(surface.id,readSurface(surface));
  }));
  const entityIds=new Set(), bodySpecs=new Map(), reserved=new Set(), streamed=new Set();
  let colliderCount=actors.length,sensorCount=0;
  actors.forEach((a,at)=>placed('simulation.actors['+at+']',a?.id,()=>{
    object(a,['id','radius','halfHeight','speed','sight','spawnJitter','jumpSpeed','limbs'],'actor');
    if(entityIds.has(a.id)||!sceneNodes.has(a.id)||sceneNodes.get(a.id).parent!==undefined||
      !finite(a.radius??.35,.05,2)||!finite(a.halfHeight??.2,.02,2)||!finite(a.speed??2,0,12)||!finite(a.sight??8,.1,100)||!finite(a.spawnJitter??0,0,1)||
      (a.jumpSpeed!==undefined&&(!finite(a.jumpSpeed,1,8)||gravity[1]===0)))
      throw new TypeError('Invalid actor '+a.id);
    // Shapes for queries, in the frame of the capsule: they hold nothing and push nothing.
    const limbs=new Set();
    for(const limb of list(a.limbs??[],MAX_LIMBS,'limbs of '+a.id)){
      object(limb,['id','shape','position','rotation'],'limb');
      if(!isSceneId(limb.id)||limbs.has(limb.id)||limb.shape?.kind==='compound'||(limb.position!==undefined&&!vec(limb.position,3,-10,10))||(limb.rotation!==undefined&&!isRotation(limb.rotation)))
        throw new TypeError('Invalid limb '+String(limb.id)+' of '+a.id);
      validateRigidShape(limb.shape,{fixedConvex:true});
      limbs.add(limb.id);
    }
    entityIds.add(a.id);
  }));
  bodies.forEach((b,at)=>placed('simulation.bodies['+at+']',b?.id,()=>{
    object(b,['id','mode','shape','velocity','spin','linearDamping','angularDamping','density','friction','restitution','collisionGroups','sensor','transit','activation','resizeBox','canSleep'],'body');
    if(b.canSleep!==undefined&&(b.canSleep!==false||b.mode!=='dynamic'))throw new TypeError('canSleep is false on a dynamic body, or absent');
    if(entityIds.has(b.id)||!sceneNodes.has(b.id)||sceneNodes.get(b.id).parent!==undefined||
       !BODY_MODES.includes(b.mode))throw new TypeError('Invalid body '+b.id);
    if(b.activation!==undefined){
      const node=sceneNodes.get(b.id);
      // The collider must be the authored primitive itself, never derived
      // from a render mesh: each admitted kind states its own dimensions.
      const shape=b.shape, primitive=node.primitive;
      const matching=shape?.kind!==primitive?.kind?false
        :shape.kind==='sphere'?primitive.radius===shape.radius
        :shape.kind==='box'?boxExtents(shape.halfExtents)&&[primitive.width,primitive.height,primitive.depth].every((v,i)=>v===2*shape.halfExtents[i])
        :shape.kind==='capsule'&&primitive.radius===shape.radius&&primitive.halfHeight===shape.halfHeight;
      const plain=keys=>(node.scale===undefined||node.scale===1)&&Object.keys(b).every(key=>['id','mode','shape','activation',...keys].includes(key));
      const plainNode=plain([]);
      if(b.activation==='streamed'){
        // A streamed body is a solid that does not move, which the host may
        // publish, retire and publish again at tick boundaries: a piece of
        // static collision. A sphere, a box or a capsule is the primitive of
        // its node; any other fixed shape is judged as in a body of its own.
        const drawn=['sphere','box','capsule'].includes(shape?.kind);
        if(b.mode!=='fixed'||(drawn&&!matching)||node.instances!==undefined||!plain(['friction','restitution','collisionGroups']))
          throw new TypeError('Streamed body requires a fixed solid on an unscaled scene root; a sphere, a box or a capsule matches its primitive');
        streamed.add(b.id);
      }else if(b.activation!=='host'||b.mode!=='dynamic'||!matching||!plainNode)
        throw new TypeError('Host spawn requires a reserved dynamic sphere, box or capsule matching its unscaled scene primitive');
      reserved.add(b.id);
    }
    if (b.resizeBox!==undefined) {
      const node=sceneNodes.get(b.id), primitive=node.primitive;
      const shape=b.shape, extents=shape?.halfExtents;
      if(b.resizeBox!==true||actors.length||b.mode!=='fixed'||b.sensor!==undefined||b.activation!==undefined||
         node.instances!==undefined||(node.scale!==undefined&&node.scale!==1)||
         shape?.kind!=='box'||!boxExtents(extents)||primitive?.kind!=='box'||
         [primitive.width,primitive.height,primitive.depth].some((v,i)=>v!==2*extents[i]))
        throw new TypeError('Resizable box requires a matching unscaled fixed box in an actor-free world');
    }
    validateCollisionGroups(b.collisionGroups);
    if(b.transit!==undefined&&(b.transit!=='kinematic-sphere'||b.sensor!==true||b.shape?.kind!=='sphere'))
      throw new TypeError('Sensor transit requires transit:kinematic-sphere on a spherical sensor');
    if(b.sensor!==undefined){
      if(b.sensor!==true||b.mode!=='fixed'||b.shape?.kind==='compound')
        throw new TypeError('Sensor requires sensor:true on a fixed primitive body');
      if(++sensorCount>MAX_SENSORS)throw new RangeError('World sensor budget exceeded');
    }
    // Retain the original union of allowed keys for standalone JSON primitives.
    const convex=b.shape?.kind==='convexHull', node=sceneNodes.get(b.id);
    if(b.shape?.kind==='surface'){
      object(b.shape,['kind','surface'],'surface shape');
      if(b.mode!=='fixed'||b.sensor!==undefined||b.velocity!==undefined||b.resizeBox!==undefined||
         (node.scale!==undefined&&node.scale!==1)||node.instances!==undefined)
        throw new TypeError('A surface is the shape of a fixed solid body, on an unscaled scene root');
      if(!surfaces.has(b.shape.surface))throw new TypeError('Unknown surface '+String(b.shape.surface));
    }else if(convex){
      if((node.scale!==undefined&&node.scale!==1)||node.instances!==undefined)
        throw new TypeError('Fixed convex hull shape needs an unscaled, non-instanced scene root');
      object(b.shape,['kind','points'],'fixed convex hull shape');
    }else if(b.shape?.kind!=='compound')object(b.shape,['kind','radius','halfHeight','halfExtents'],'shape');
    colliderCount+=b.shape.kind==='surface'?1:validateRigidShape(b.shape,{
      fixedConvex:b.mode==='fixed'&&b.sensor===undefined&&b.velocity===undefined,
    }).parts.length;
    validateMaterial(b);
    validateBodyMotion(b,b.mode==='dynamic');
    if(colliderCount>MAX_COLLIDERS)throw new RangeError('World collision proxy budget exceeded');
    entityIds.add(b.id);bodySpecs.set(b.id,b);
  }));
  const paths=list(sim.paths??[],64,'paths'), pathIds=new Set();
  paths.forEach((path,at)=>placed('simulation.paths['+at+']',path?.id,()=>{
    object(path,['id','keys'],'path');
    if(bodySpecs.get(path.id)?.mode!=='kinematic'||pathIds.has(path.id))throw new TypeError('Path requires unique kinematic body');
    const keys=list(path.keys,256,'path keys');
    if(!keys.length)throw new TypeError('Empty path');
    let prior=-1;
    for(const k of keys){
      object(k,['tick','position'],'key');
      if(!int(k.tick,prior+1,MAX_TICK)||!pos(k.position))throw new TypeError('Invalid path key');
      prior=k.tick;
    }
    const start=sceneNodes.get(path.id).position??[0,0,0];
    if(keys[0].tick!==0||start.some((v,i)=>v!==keys[0].position[i]))throw new TypeError('Path must start at the node position at tick 0');
    pathIds.add(path.id);
  }));
  const joints=list(sim.joints??[],64,'joints');
  const hosted=id=>bodySpecs.get(id)?.activation==='host';
  const authoredPose=id=>{const node=sceneNodes.get(id);return {position:node.position??zero(),rotation:quaternion(node)};};
  joints.forEach((j,at)=>placed('simulation.joints['+at+']',undefined,()=>{
    const revolute=j?.kind==='revolute',prismatic=j?.kind==='prismatic';
    object(j,revolute?['kind','a','b','anchorA','anchorB','axisA','axisB','options']:
      prismatic?['kind','a','b','anchorA','anchorB','axis','limits']:['kind','a','b','anchorA','anchorB'],'joint');
    if(bodySpecs.get(j.a)?.shape.kind==='convexHull'||bodySpecs.get(j.b)?.shape.kind==='convexHull')
      throw new TypeError('Fixed convex hull shape does not support joints');
    if(bodySpecs.get(j.a)?.shape.kind==='surface'||bodySpecs.get(j.b)?.shape.kind==='surface')
      throw new TypeError('A surface does not support joints');
    // A joint that holds a reserved body is born with it. Its other end is
    // reserved as well, or fixed and in the world from the first tick: where
    // both ends will be is then known before the tick of the birth runs.
    const born=hosted(j.a)||hosted(j.b);
    const admissible=id=>hosted(id)||(!reserved.has(id)&&(!born||bodySpecs.get(id)?.mode==='fixed'));
    if(bodySpecs.get(j.a)?.resizeBox||bodySpecs.get(j.b)?.resizeBox||!admissible(j.a)||!admissible(j.b)||(!revolute&&!prismatic&&j.kind!==undefined&&j.kind!=='spherical')||j.a===j.b||!bodySpecs.has(j.a)||!bodySpecs.has(j.b)||bodySpecs.get(j.a).sensor||bodySpecs.get(j.b).sensor||
       !vec(j.anchorA,3,-100,100)||!vec(j.anchorB,3,-100,100))throw new TypeError('Invalid joint');
    if(revolute){
      if(bodySpecs.get(j.a).mode!=='dynamic'&&bodySpecs.get(j.b).mode!=='dynamic')throw new TypeError('Invalid revolute joint endpoints');
      validateJoint(j,[authoredPose(j.a),authoredPose(j.b)]);
      if(j.options!==undefined){
        object(j.options,['limits','motor'],'revolute joint options');
        if(j.options.limits!==undefined)validateRevoluteLimits(j.options.limits);
        const motor=j.options.motor;
        if(motor!==undefined){
          // A bounded velocity servo: rad/s, N·m·s/rad and a mandatory N·m cap.
          object(motor,['velocity','damping','maxForce'],'revolute joint motor');
          if(!finite(motor.velocity,-100,100)||!finite(motor.damping,1e-6,1e6)||!finite(motor.maxForce,1e-6,MAX_WRENCH_MAGNITUDE))
            throw new TypeError('Invalid revolute joint motor');
        }
        if(j.options.limits===undefined&&motor===undefined)throw new TypeError('Empty revolute joint options');
      }
    }else if(prismatic){
      if(bodySpecs.get(j.a).mode!=='fixed'||bodySpecs.get(j.b).mode!=='dynamic')throw new TypeError('Invalid prismatic joint endpoints');
      validateJoint(j,[authoredPose(j.a),authoredPose(j.b)]);
    }else if(born)validateJoint(j,[authoredPose(j.a),authoredPose(j.b)]);
  }));
  // Reserved bodies linked by joints, directly or through one another, are one
  // assembly: born together and retired together, with the joints.
  const assemblies=new Map();
  joints.forEach((j,index)=>{
    const ends=[j.a,j.b].filter(hosted);
    if(!ends.length)return;
    const assembly={bodies:new Set(ends),joints:new Set([index])};
    for(const known of new Set(ends.map(id=>assemblies.get(id)))){
      for(const id of known?.bodies??[])assembly.bodies.add(id);
      for(const other of known?.joints??[])assembly.joints.add(other);
    }
    for(const id of assembly.bodies)assemblies.set(id,assembly);
    if(assembly.bodies.size>MAX_BIRTHS)throw new RangeError('Assembly exceeds the births of one tick');
  });
  let terrain;
  if(sim.terrain!==undefined)placed('simulation.terrain',undefined,()=>{
    const t=sim.terrain;
    object(t,['vertices','triangles'],'terrain');
    const v=list(t.vertices,196608,'terrain vertices'), ix=list(t.triangles,393216,'terrain indices');
    if(v.length<9||v.length%3||!v.every(x=>finite(x,-1000,1000))||
       !ix.length||ix.length%3||!ix.every(x=>int(x,0,v.length/3-1)))throw new TypeError('Invalid terrain mesh');
    terrain={vertices:Float32Array.from(v),triangles:Uint32Array.from(ix)};
  });
  return {sceneNodes,actors,bodies,paths,joints,gravity,solver,belowWorld,terrain,surfaces,reserved,streamed,assemblies,authoredPose,colliderCount};
}
export const validateJoint=(j,poses)=>j.kind==='revolute'?validateRevoluteJoint(j.anchorA,j.anchorB,j.axisA,j.axisB,...poses)
  :j.kind==='prismatic'?validatePrismaticJoint(j.anchorA,j.anchorB,j.axis,j.limits,...poses)
  :validateSphericalJoint(j.anchorA,j.anchorB,...poses);

export function quaternion(node){
  if(node.quaternion)return node.quaternion;
  const [x,y,z]=(node.rotation??[0,0,0]).map(v=>v*Math.PI/360);
  const [a,b,c]=[x,y,z].map(Math.cos),[s,t,u]=[x,y,z].map(Math.sin);
  return [s*b*c+a*t*u,a*t*c-s*b*u,a*b*u+s*t*c,a*b*c-s*t*u];
}

/**
 * The admission `createWorld` applies to its document, alone: no physics is
 * created and nothing is initialized. Throws what `createWorld` would throw
 * for the same document, with the place of the fault in it as `error.place`;
 * the source is not modified.
 */
export function validateWorldDocument(source,{assetCatalog}={}){
  normalizeWorldDocument(detached(source,'world document'),assetCatalog);
}
