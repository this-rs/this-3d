import {assertWorldCheckpointProducer, WORLD_SNAPSHOT_FORMAT} from './world-checkpoint.js';
import {samplePointSpring,validatePointSpring} from './point-spring.js';
import {DYNAMIC_POSITION_LIMIT,PhysicsWorld,validateCollisionGroups,validatePrismaticJoint,validateRevoluteJoint,validateRevoluteLimits,validateRigidShape,validateSphericalJoint} from './physics.js';
import {MOTION_STEP} from './motion.js';
import {isSceneId,validateSceneV2} from './scene-schema.js';
import {registerCommittedBoxWorld} from './committed-box-state.js';

export const WORLD_FORMAT='this.world/1';
export const VISIBLE_FORMAT='this.visible/1';
const MAX_TICK=1_000_000;
const QUERY_LIMIT=10_000;
const MAX_SENSORS=16;
const MAX_BOX_RESIZES=16;
const MAX_BODIES=256, MAX_COLLIDERS=1024, MAX_BIRTHS=32;
const boxExtents=value=>vec(value,3,Math.fround(.01),3);
const BODY_MODES=['fixed','dynamic','kinematic'];
const MAX_WRENCH_MAGNITUDE=1_000_000;
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const vec=(v,n,min,max)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(x=>finite(x,min,max));
const list=(x,n,label)=>{if(!Array.isArray(x)||x.length>n)throw new TypeError(label+' exceeds limit or is not an array');return Array.from(x)};
const object=(x,keys,label)=>{
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))throw new TypeError('Invalid '+label);
};
const int=(v,min,max)=>Number.isInteger(v)&&finite(v,min,max);
const pos=v=>vec(v,3,-1000,1000);
const pt=([x,y,z])=>({x,y,z});
const xyz=({x,y,z})=>[x,y,z];
const wrenchVector=v=>vec(v,3,-MAX_WRENCH_MAGNITUDE,MAX_WRENCH_MAGNITUDE)&&Math.hypot(...v)<=MAX_WRENCH_MAGNITUDE;
const zero=()=>[0,0,0];
// JSON has no negative zero: a state told in text must not hold one.
const told=values=>values.map(v=>v||0);

function normalize(source,assetCatalog){
  object(source,['format','seed','scene','simulation'],'world');
  if(source.format!==WORLD_FORMAT||!int(source.seed??0,0,0xffffffff))throw new TypeError('Invalid world format or seed');
  validateSceneV2(source.scene,{assetCatalog});
  const sceneNodes=new Map(source.scene.nodes.map(n=>[n.id,n]));
  const sim=source.simulation??{};
  object(sim,['gravity','actors','bodies','joints','paths','terrain'],'simulation');
  const gravity=sim.gravity??[0,-9.81,0];
  if(!vec(gravity,3,-100,100)||gravity[0]!==0||gravity[2]!==0||gravity[1]>0)throw new TypeError('Expected downward Y gravity');
  const actors=list(sim.actors??[],128,'actors'),bodies=list(sim.bodies??[],MAX_BODIES,'bodies');
  const entityIds=new Set(), bodySpecs=new Map(), reserved=new Set(), streamed=new Set();
  let colliderCount=actors.length,sensorCount=0;
  for(const a of actors){
    object(a,['id','radius','speed','sight','spawnJitter','jumpSpeed'],'actor');
    if(entityIds.has(a.id)||!sceneNodes.has(a.id)||sceneNodes.get(a.id).parent!==undefined||
      !finite(a.radius??.35,.05,2)||!finite(a.speed??2,0,12)||!finite(a.sight??8,.1,100)||!finite(a.spawnJitter??0,0,1)||
      (a.jumpSpeed!==undefined&&(!finite(a.jumpSpeed,1,8)||gravity[1]===0)))
      throw new TypeError('Invalid actor '+a.id);
    entityIds.add(a.id);
  }
  for(const b of bodies){
    object(b,['id','mode','shape','velocity','density','friction','restitution','collisionGroups','sensor','transit','activation','resizeBox','canSleep'],'body');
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
      const plainNode=(node.scale===undefined||node.scale===1)&&Object.keys(b).every(key=>['id','mode','shape','activation'].includes(key));
      if(b.activation==='streamed'){
        // A streamed body is a fixed box the host may publish, retire and
        // publish again at tick boundaries: a cell of static collision.
        if(b.mode!=='fixed'||shape?.kind!=='box'||!matching||!plainNode)
          throw new TypeError('Streamed body requires a fixed box matching its unscaled scene primitive');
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
    if(convex){
      if((node.scale!==undefined&&node.scale!==1)||node.instances!==undefined)
        throw new TypeError('Fixed convex hull shape needs an unscaled, non-instanced scene root');
      object(b.shape,['kind','points'],'fixed convex hull shape');
    }else if(b.shape?.kind!=='compound')object(b.shape,['kind','radius','halfHeight','halfExtents'],'shape');
    colliderCount+=validateRigidShape(b.shape,{
      fixedConvex:b.mode==='fixed'&&b.sensor===undefined&&b.velocity===undefined,
    }).parts.length;
    if(colliderCount>MAX_COLLIDERS)throw new RangeError('World collision proxy budget exceeded');
    entityIds.add(b.id);bodySpecs.set(b.id,b);
  }
  const paths=list(sim.paths??[],64,'paths'), pathIds=new Set();
  for(const path of paths){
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
  }
  const joints=list(sim.joints??[],64,'joints');
  const hosted=id=>bodySpecs.get(id)?.activation==='host';
  const authoredPose=id=>{const node=sceneNodes.get(id);return {position:node.position??zero(),rotation:quaternion(node)};};
  for(const j of joints){
    const revolute=j?.kind==='revolute',prismatic=j?.kind==='prismatic';
    object(j,revolute?['kind','a','b','anchorA','anchorB','axisA','axisB','options']:
      prismatic?['kind','a','b','anchorA','anchorB','axis','limits']:['kind','a','b','anchorA','anchorB'],'joint');
    if(bodySpecs.get(j.a)?.shape.kind==='convexHull'||bodySpecs.get(j.b)?.shape.kind==='convexHull')
      throw new TypeError('Fixed convex hull shape does not support joints');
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
  }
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
  if(sim.terrain!==undefined){
    const t=sim.terrain;
    object(t,['vertices','triangles'],'terrain');
    const v=list(t.vertices,196608,'terrain vertices'), ix=list(t.triangles,393216,'terrain indices');
    if(v.length<9||v.length%3||!v.every(x=>finite(x,-1000,1000))||
       !ix.length||ix.length%3||!ix.every(x=>int(x,0,v.length/3-1)))throw new TypeError('Invalid terrain mesh');
    terrain={vertices:Float32Array.from(v),triangles:Uint32Array.from(ix)};
  }
  return {sceneNodes,actors,bodies,paths,joints,gravity,terrain,reserved,streamed,assemblies,authoredPose,colliderCount};
}
const validateJoint=(j,poses)=>j.kind==='revolute'?validateRevoluteJoint(j.anchorA,j.anchorB,j.axisA,j.axisB,...poses)
  :j.kind==='prismatic'?validatePrismaticJoint(j.anchorA,j.anchorB,j.axis,j.limits,...poses)
  :validateSphericalJoint(j.anchorA,j.anchorB,...poses);

function quaternion(node){
  if(node.quaternion)return node.quaternion;
  const [x,y,z]=(node.rotation??[0,0,0]).map(v=>v*Math.PI/360);
  const [a,b,c]=[x,y,z].map(Math.cos),[s,t,u]=[x,y,z].map(Math.sin);
  return [s*b*c+a*t*u,a*t*c-s*b*u,a*b*u+s*t*c,a*b*c-s*t*u];
}

function pathPosition(keys,tick){
  if(tick>=keys.at(-1).tick)return keys.at(-1).position;
  let lo=0,hi=keys.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(keys[m].tick>tick)hi=m;else lo=m;}
  const a=keys[lo],b=keys[hi],t=(tick-a.tick)/(b.tick-a.tick);
  return a.position.map((v,i)=>v+(b.position[i]-v)*t);
}

// Two spheres overlap iff their centre separation is less than their summed radii.
// Only a strict interior minimum between strictly exterior endpoints is transit.
function sphereTransit(start,end,center,radius){
  const [x,y,z]=start.map((v,i)=>v-center[i]), [a,b,c]=end.map((v,i)=>v-center[i]);
  const r2=radius*radius;
  if(x*x+y*y+z*z<=r2||a*a+b*b+c*c<=r2)return false;
  const dx=a-x,dy=b-y,dz=c-z, d2=dx*dx+dy*dy+dz*dz;
  if(d2===0)return false;
  const fraction=-(x*dx+y*dy+z*dz)/d2;
  if(fraction<=0||fraction>=1)return false;
  return (x+dx*fraction)**2+(y+dy*fraction)**2+(z+dz*fraction)**2<r2;
}

// Headless authority: Three.js, DOM, LLM and memory are not dependencies.
/**
 * The admission `createWorld` applies to its document, alone: no physics is
 * created and nothing is initialized. Throws what `createWorld` would throw
 * for the same document; the source is not modified.
 */
export function validateWorldDocument(source,{assetCatalog}={}){
  normalize(structuredClone(source),assetCatalog);
}

export async function createWorld(source,{snapshot,visible,journalLimit=1024,assetCatalog,checkpointMigration}={}){
  if(!int(journalLimit,0,16384))throw new RangeError('Invalid journal limit');
  if(snapshot!==undefined&&visible!==undefined)throw new TypeError('A world starts from a snapshot or from a visible state, not both');
  const document=structuredClone(source), cfg=normalize(document,assetCatalog);
  const {sceneNodes,actors,bodies,paths,joints,gravity,terrain,reserved,streamed,assemblies,authoredPose,colliderCount}=cfg;
  // Canonical source remains an ordinary versioned JSON document; the Rapier
  // checkpoint is a same-build optimization, not the durable event protocol.
  const assetIds=[...new Set(document.scene.nodes.flatMap(n=>n.asset===undefined?[]:[n.asset]))].sort();
  const sceneGeometryKey=JSON.stringify(document.scene);
  const sourceKey=JSON.stringify(assetIds.length
    ?[document,assetIds.map(id=>[id,assetCatalog.metadata(id).sha256])]
    :document);
  if(snapshot!==undefined){
    assertWorldCheckpointProducer(snapshot,checkpointMigration);
    if(snapshot.source!==sourceKey||!Array.isArray(snapshot.actorVelocity)||!int(snapshot.physics?.tick,0,MAX_TICK))
      throw new TypeError('Snapshot does not match world document or asset catalog');
  }
  const world=snapshot?await PhysicsWorld.restore(snapshot.physics,undefined,{checkpointMigration}):await PhysicsWorld.create({gravity:pt(gravity),terrain});
  try {
    let rng=(document.seed??0)||0x9e3779b9;
    const random=()=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)/4294967296};
    const byActor=new Map(actors.map(a=>[a.id,a])), velocities=new Map(), tombstones=new Map(), births=new Map();
    const authoredBodies=new Map(bodies.map(b=>[b.id,b]));
    const dynamicBodies=new Set(bodies.filter(b=>b.mode==='dynamic').map(b=>b.id));
    const jointed=j=>assemblies.has(j.a)||assemblies.has(j.b);
    const jointEndpoints=new Set(joints.filter(j=>!jointed(j)).flatMap(j=>[j.a,j.b]));
    const hostRemovable=id=>(dynamicBodies.has(id)||streamed.has(id))&&!jointEndpoints.has(id);
    const add=(id,birth={})=>{
      const spec=authoredBodies.get(id), node=sceneNodes.get(id);
      world.addRigidBody(id,{...spec,position:birth.position??node.position??[0,0,0],rotation:birth.rotation??quaternion(node),fixed:spec.mode==='fixed',kinematic:spec.mode==='kinematic'});
    };
    const join=(j,poses)=>{
      if(j.kind==='prismatic')world.addPrismaticJoint(j.a,j.b,j.anchorA,j.anchorB,j.axis,j.limits,poses);
      else if(j.kind==='revolute')world.addRevoluteJoint(j.a,j.b,j.anchorA,j.anchorB,j.axisA,j.axisB,j.options?.limits,poses);
      else world.addSphericalJoint(j.a,j.b,j.anchorA,j.anchorB);
    };
    // Identities the document does not name, admitted on a host command as
    // copies of a reserved body. The world knows them while it holds them and
    // no longer: what it remembers does not grow with how many it has seen.
    const admitted=new Map(), documentIds=new Set(sceneNodes.keys());
    const enroll=(id,like)=>{
      admitted.set(id,like);
      authoredBodies.set(id,{...authoredBodies.get(like),id});
      sceneNodes.set(id,{...sceneNodes.get(like),id});
      dynamicBodies.add(id);
    };
    const isModel=id=>reserved.has(id)&&!streamed.has(id)&&!assemblies.has(id);
    // A world as anyone can read it: where everything is and how it moves. What
    // the solver remembers of its last contacts is not in it, so a world built
    // from it is not the one that told it, but every world built from it is the
    // same: bodies in the order of the document, then the others by ID. All of
    // them are awake: what one asleep rested on is not told either.
    const populate=()=>{
      object(visible,['format','tick','actors','bodies','born','gone','boxes'],'visible state');
      const placed=v=>vec(v,3,-1e6,1e6), rows=new Map(), actorRows=new Map();
      if(visible.format!==VISIBLE_FORMAT||!int(visible.tick,0,MAX_TICK))throw new TypeError('Invalid visible state');
      for(const row of list(visible.actors,actors.length,'visible actors')){
        object(row,['id','position','fall'],'visible actor');
        if(!byActor.has(row.id)||actorRows.has(row.id)||!placed(row.position)||!finite(row.fall,-1e6,1e6))throw new TypeError('Invalid visible actor');
        actorRows.set(row.id,row);
      }
      if(actorRows.size!==actors.length)throw new TypeError('Visible state lacks an actor');
      for(const row of list(visible.bodies,MAX_BODIES,'visible bodies')){
        object(row,['id','position','rotation','velocity','spin'],'visible body');
        if(typeof row.id!=='string'||rows.has(row.id)||!placed(row.position)||!vec(row.rotation,4,-1.001,1.001)||Math.abs(Math.hypot(...row.rotation)-1)>1e-3)throw new TypeError('Invalid visible body');
        rows.set(row.id,row);
      }
      world.tickCount=visible.tick;
      for(const {id,radius=.35} of actors){
        const [x,y,z]=actorRows.get(id).position;
        world.attachPetAtFeet(id,x,y,z,radius).setTranslation(pt([x,y,z]),true);
      }
      for(const {id,mode} of bodies)if(rows.has(id)||(mode==='fixed'&&!reserved.has(id)))add(id);
      const copies=list(visible.born??[],reserved.size+MAX_BODIES,'visible births').filter(row=>row?.like!==undefined&&rows.has(row.id));
      for(const {id,like} of copies.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
        if(!isModel(like)||!isSceneId(id)||documentIds.has(id)||world.props.has(id))throw new TypeError('Invalid visible birth');
        enroll(id,like);add(id);
      }
      // Joints find their frames in the assembly as authored, then everything goes where it is.
      for(const j of joints)if(world.props.has(j.a)&&world.props.has(j.b))join(j,[authoredPose(j.a),authoredPose(j.b)]);
      for(const [id,{position,rotation:[x,y,z,w],velocity,spin}] of rows){
        const body=world.props.get(id)?.body, moves=body?.isDynamic()===true;
        if(!body||(moves?!placed(velocity)||!placed(spin):velocity!==undefined||spin!==undefined))throw new TypeError('Visible state does not match the document: '+id);
        body.setTranslation(pt(position),moves);body.setRotation({x,y,z,w},moves);
        if(moves){body.setLinvel(pt(velocity),true);body.setAngvel(pt(spin),true);}
      }
      const resizable=bodies.filter(b=>b.resizeBox).map(b=>b.id).sort();
      if(JSON.stringify(list(visible.boxes??[],resizable.length,'visible boxes').map(row=>row?.id))!==JSON.stringify(resizable))throw new TypeError('Visible boxes do not match the document');
      for(const row of visible.boxes??[]){
        object(row,['id','halfExtents'],'visible box');
        if(!boxExtents(row.halfExtents))throw new TypeError('Invalid visible box');
        world.props.get(row.id).body.collider(0).setHalfExtents(pt(row.halfExtents));
      }
      world.refreshQueries();
      return {spawned:visible.born,actorVelocity:actors.map(a=>[a.id,actorRows.get(a.id).fall]),despawned:visible.gone};
    };
    const saved=visible===undefined?snapshot:populate();
    if(saved){
      for(const row of list(saved.spawned===undefined?[]:saved.spawned,reserved.size+MAX_BODIES,'snapshot births')){
        object(row,['id','tick','like'],'snapshot birth');
        const named=row.like===undefined?reserved.has(row.id)
          :isModel(row.like)&&isSceneId(row.id)&&!documentIds.has(row.id)&&world.props.has(row.id);
        if(!named||births.has(row.id)||!int(row.tick,1,world.tickCount))
          throw new TypeError('Invalid snapshot birth');
        births.set(row.id,{...row});
        if(row.like!==undefined)enroll(row.id,row.like);
      }
      for(const row of saved.actorVelocity){
        if(!Array.isArray(row)||row.length!==2||!byActor.has(row[0])||velocities.has(row[0])||!Number.isFinite(row[1]))throw new TypeError('Invalid actor snapshot');
        velocities.set(row[0],row[1]);
      }
      for(const row of list(saved.despawned??[],bodies.length,'snapshot tombstones')){
        if(!row||!authoredBodies.has(row.id)||admitted.has(row.id)||tombstones.has(row.id)||world.props.has(row.id)||
           !int(row.tick,1,world.tickCount)||!['below-world','outside-world','host-request'].includes(row.reason)||
           (row.reason==='host-request'&&!hostRemovable(row.id))||
           (reserved.has(row.id)&&(!births.has(row.id)||births.get(row.id).tick>=row.tick))||
           !vec(row.position,3,-Number.MAX_VALUE,Number.MAX_VALUE))throw new TypeError('Invalid snapshot tombstone');
        tombstones.set(row.id,structuredClone(row));
      }
      if(velocities.size!==actors.length||actors.some(a=>!world.pets.has(a.id))||
         world.props.size+tombstones.size!==bodies.length-reserved.size+births.size||
         bodies.some(({id})=>(world.props.has(id)||tombstones.has(id))!==(!reserved.has(id)||births.has(id))))
        throw new TypeError('Snapshot body set does not match');
      // An assembly was born whole, and a host retires what is left of it.
      for(const {bodies:ids} of new Set(assemblies.values()))
        if(new Set(Array.from(ids,id=>births.get(id)?.tick)).size>1||
           (Array.from(ids).some(id=>tombstones.get(id)?.reason==='host-request')&&Array.from(ids).some(id=>world.props.has(id))))
          throw new TypeError('Snapshot assembly does not match');
      if(world.world.impulseJoints.len()!==joints.filter(j=>world.props.has(j.a)&&world.props.has(j.b)).length)
        throw new TypeError('Snapshot joint set does not match');
    }else{
      for(const a of actors){
        const [x,y,z]=sceneNodes.get(a.id).position??[0,0,0], jitter=a.spawnJitter??0;
        world.attachPetAtFeet(a.id,x+(random()-.5)*2*jitter,y,z+(random()-.5)*2*jitter,a.radius??.35);
        velocities.set(a.id,0);
      }
      for(const {id} of bodies)if(!reserved.has(id))add(id);
      for(const j of joints)if(!jointed(j))join(j);
      world.refreshQueries();
    }
    const ordered=actors.map(a=>a.id).sort();
    // Every body by ID, and what an actor may see in its order: actors, then
    // the bodies of the document as authored, then the admitted ones by ID.
    let bodyIds, all;
    const listBodies=()=>{
      bodyIds=[...authoredBodies.keys()].sort();
      all=[...ordered,...bodies.map(b=>b.id),...[...admitted.keys()].sort()];
    };
    listBodies();
    const sensors=bodyIds.filter(id=>authoredBodies.get(id).sensor===true);
    const groups=id=>authoredBodies.get(id).collisionGroups??[0xffff,0xffff];
    // The controller uses triangle surfaces for large kinematic boxes.
    // Sensor occupancy is of the authored solid volume, including its interior.
    const solidParts=id=>{
      const shape=authoredBodies.get(id).shape;
      return (shape.kind==='compound'?shape.parts.map(p=>p.shape):[shape])
        .map(part=>part.kind==='box'?new world.R.Cuboid(...part.halfExtents):undefined);
    };
    const movingPaths=new Set(paths.map(p=>p.id));
    const transitOf=(sensor,body)=>{
      const zone=authoredBodies.get(sensor), target=authoredBodies.get(body);
      const zoneBody=world.props.get(sensor)?.body;
      if(!zoneBody||zone.transit!=='kinematic-sphere'||!movingPaths.has(body)||target.shape.kind!=='sphere')return undefined;
      return {center:xyz(zoneBody.translation()),radius:Math.fround(zone.shape.radius)+Math.fround(target.shape.radius)};
    };
    // Compile admitted pairs in lexical order, again only when an identity the
    // document does not name comes or goes. Sample true geometric overlaps at
    // committed poses, not backend contact graph events (which can lag motion).
    let pairs=[];
    const compilePairs=()=>{
      if(!sensors.length)return;
      const known=new Map(pairs.map(pair=>[pair.sensor+'\u0000'+pair.body,pair])), solids=new Map();
      const targets=bodyIds.filter(id=>authoredBodies.get(id).mode!=='fixed');
      pairs=sensors.flatMap(sensor=>{
        const [m,f]=groups(sensor);
        return targets.filter(body=>{
          const [otherM,otherF]=groups(body);
          return (m&otherF)!==0&&(otherM&f)!==0;
        }).map(body=>{
          const pair=known.get(sensor+'\u0000'+body);
          if(pair)return pair;
          if(!solids.has(body))solids.set(body,solidParts(body));
          return {sensor,body,parts:solids.get(body),transit:transitOf(sensor,body),inside:false};
        });
      });
    };
    compilePairs();
    const transitBodies=new Set(pairs.filter(pair=>pair.transit).map(pair=>pair.body));
    function overlaps({sensor,body,parts}){
      const target=world.props.get(body)?.body;
      const zone=world.props.get(sensor)?.body.collider(0);
      if(!target||!zone)return false;
      for(let i=0;i<target.numColliders();i++){
        const part=target.collider(i);
        if(zone.intersectsShape(parts[i]??part.shape,part.translation(),part.rotation()))return true;
      }
      return false;
    }
    // A checkpoint after tick 0 already emitted any initial entries. Recover
    // its baseline from saved Rapier poses without snapshotting a second cache.
    for(const pair of pairs)pair.inside=world.tickCount>0&&overlaps(pair);

    const getBody=id=>world.pets.get(id)?.body??world.props.get(id)?.body;
    const reports=new Array(journalLimit);
    const journalBase=world.tickCount;
    let receiptCount=0;
    let disposed=false;
    const live=()=>{if(disposed)throw new Error('World disposed')};
    const tickNow=()=>world.tickCount;
    const pose=id=>{
      live();const body=getBody(id);
      if(!body)return undefined;
      const p=body.translation(), {x,y,z,w}=body.rotation();
      return {id,position:xyz(p),rotation:[x,y,z,w]};
    };
    // The collider, not authored parameters or a render cache, owns the active shape.
    const resizableCollider=id=>{
      if(!authoredBodies.get(id)?.resizeBox)return undefined;
      const body=world.props.get(id)?.body;
      if(!body?.isFixed()||body.numColliders()!==1)
        throw new TypeError('Invalid resizable box body');
      const collider=body.collider(0);
      if(collider.isSensor()||collider.shapeType()!==world.R.ShapeType.Cuboid||!boxExtents(xyz(collider.halfExtents())))
        throw new TypeError('Invalid resizable box collider');
      return collider;
    };
    for(const {id,resizeBox} of bodies)if(resizeBox)resizableCollider(id);
    const boxGeometry=id=>{
      live();
      const collider=resizableCollider(id);
      if(!collider)return undefined;
      return {...pose(id),tick:tickNow(),halfExtents:xyz(collider.halfExtents())};
    };
    const rigidBodyGeneration=id=>births.get(id)?.tick??0;
    const rigidBodyReference=id=>{
      live();
      if(!dynamicBodies.has(id)||!world.props.has(id))return undefined;
      return {body:id,generation:rigidBodyGeneration(id)};
    };
    const assertBodyGeneration=(body,generation)=>{
      if(generation!==undefined&&(!int(generation,0,MAX_TICK)||generation!==rigidBodyGeneration(body)))
        throw new TypeError('Invalid or stale body generation');
    };
    const rigidBodyKinematics=id=>{
      live();
      if(!dynamicBodies.has(id))return undefined;
      const body=world.props.get(id)?.body;
      if(!body)return undefined;
      const mass=body.mass();
      const centerOfMass=xyz(body.worldCom());
      const linearVelocity=xyz(body.linvel());
      const angularVelocity=xyz(body.angvel());
      // Rapier's JS matrix/vector objects may share scratch storage: copy before
      // any next backend query. Expose a full ordinary row-major 3×3 matrix.
      const {m11,m12,m13,m22,m23,m33}=body.effectiveWorldInvInertia();
      return {id,tick:tickNow(),mass,centerOfMass,linearVelocity,angularVelocity,
        worldInverseInertia:[[m11,m12,m13],[m12,m22,m23],[m13,m23,m33]]};
    };
    const pointSpring=spec=>{
      live();
      const spring=validatePointSpring(spec);
      const state=rigidBodyKinematics(spring.body);
      if(!state)throw new RangeError('Point spring needs a live dynamic body');
      return samplePointSpring(spring,state,pose(spring.body));
    };
    // Hinge state is derived from committed body poses and velocities only:
    // reading it changes nothing and it needs no saved state.
    const conj=([x,y,z,w])=>[-x,-y,-z,w];
    const qmul=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
    const qrot=([x,y,z,w],v)=>rotated({x,y,z,w},v);
    const hinges=joints.map((j,index)=>{
      if(j.kind!=='revolute')return undefined;
      const norm=Math.hypot(...j.axisA), axis=j.axisA.map(v=>v/norm);
      // The authored assembly defines zero.
      const rest=qmul(conj(quaternion(sceneNodes.get(j.a))),quaternion(sceneNodes.get(j.b)));
      return {index,a:j.a,b:j.b,axis,anchorA:j.anchorA,rest,limits:j.options?.limits,motor:j.options?.motor};
    });
    // Inertia of one endpoint about the hinge line (parallel-axis theorem);
    // infinite for a fixed or kinematic endpoint.
    const hingeInertia=(body,point,n)=>{
      if(!body.isDynamic())return Infinity;
      const {m11,m12,m13,m22,m23,m33}=body.effectiveWorldInvInertia();
      // Solve Iinv·x = n, so that n·I·n = n·x.
      const c11=m22*m33-m23*m23, c12=m13*m23-m12*m33, c13=m12*m23-m13*m22;
      const det=m11*c11+m12*c12+m13*c13;
      if(!(det>0))return Infinity;
      const c22=m11*m33-m13*m13, c23=m12*m13-m11*m23, c33=m11*m22-m12*m12;
      const x=[(c11*n[0]+c12*n[1]+c13*n[2])/det,(c12*n[0]+c22*n[1]+c23*n[2])/det,(c13*n[0]+c23*n[1]+c33*n[2])/det];
      const r=xyz(body.worldCom()).map((v,i)=>v-point[i]);
      const cross=[r[1]*n[2]-r[2]*n[1],r[2]*n[0]-r[0]*n[2],r[0]*n[1]-r[1]*n[0]];
      return n[0]*x[0]+n[1]*x[1]+n[2]*x[2]+body.mass()*(cross[0]**2+cross[1]**2+cross[2]**2);
    };
    const hingeRead=hinge=>{
      const first=world.props.get(hinge.a)?.body, second=world.props.get(hinge.b)?.body;
      if(!first||!second)return undefined;
      const qa=(({x,y,z,w})=>[x,y,z,w])(first.rotation()), qb=(({x,y,z,w})=>[x,y,z,w])(second.rotation());
      const turned=qmul(qmul(conj(qa),qb),conj(hinge.rest));
      let angle=2*Math.atan2(turned[0]*hinge.axis[0]+turned[1]*hinge.axis[1]+turned[2]*hinge.axis[2],turned[3]);
      if(angle>Math.PI)angle-=2*Math.PI;else if(angle<=-Math.PI)angle+=2*Math.PI;
      const n=qrot(qa,hinge.axis), wa=xyz(first.angvel()), wb=xyz(second.angvel());
      const angularVelocity=(wb[0]-wa[0])*n[0]+(wb[1]-wa[1])*n[1]+(wb[2]-wa[2])*n[2];
      let torque;
      if(hinge.motor){
        const origin=xyz(first.translation()), point=qrot(qa,hinge.anchorA).map((v,i)=>v+origin[i]);
        const inertiaA=hingeInertia(first,point,n), inertiaB=hingeInertia(second,point,n);
        const inverse=1/inertiaA+1/inertiaB;
        // Gravity is the one load known in advance: its moment about the hinge
        // line, so that a brake holds a weight instead of trailing it by a tick.
        const moment=body=>{
          if(!body.isDynamic())return 0;
          const r=xyz(body.worldCom()).map((v,i)=>v-point[i]), weight=body.mass()*gravity[1];
          return (r[0]*n[2]-r[2]*n[0])*weight;
        };
        const drift=MOTION_STEP*(moment(second)/inertiaB-moment(first)/inertiaA);
        // Proportional to the velocity error expected at the end of the tick:
        // implicit, so any gain is stable; then capped.
        const {velocity,damping,maxForce}=hinge.motor;
        const law=damping*(velocity-angularVelocity-drift)/(1+damping*MOTION_STEP*inverse);
        torque=Math.max(-maxForce,Math.min(maxForce,law));
      }
      return {first,second,n,angle,angularVelocity,torque};
    };
    const jointState=index=>{
      live();
      if(!int(index,0,joints.length-1))throw new TypeError('Unknown joint');
      const hinge=hinges[index];
      if(!hinge)throw new TypeError('Joint state is available for revolute joints only');
      const state=hingeRead(hinge);
      if(!state)return undefined;
      return {joint:index,tick:tickNow(),angle:state.angle,angularVelocity:state.angularVelocity,
        ...(hinge.limits?{limits:[...hinge.limits]}:{}),
        ...(hinge.motor?{motor:{targetVelocity:hinge.motor.velocity,torque:state.torque}}:{})};
    };
    const motors=hinges.filter(hinge=>hinge?.motor);
    // Conservative bounding spheres of committed colliders, rebuilt lazily
    // once per tick: bodies only move, appear, resize or leave inside step().
    // A query skips the narrow phase for a collider it provably cannot reach.
    const QUERY_PAD=.05;
    let boundsTick=-1;
    const bounds=new Map();
    const boundOf=(id,part,collider,solid)=>{
      if(boundsTick!==tickNow()){bounds.clear();boundsTick=tickNow();}
      const key=id+'\u0000'+part;
      let bound=bounds.get(key);
      if(!bound){
        const types=world.R.ShapeType, type=collider.shapeType();
        const radius=solid?Math.hypot(...xyz(solid.shape.halfExtents))
          :type===types.Ball?collider.radius()
          :type===types.Cuboid?Math.hypot(...xyz(collider.halfExtents()))
          :type===types.Capsule?collider.halfHeight()+collider.radius()
          :type===types.Cylinder?Math.hypot(collider.halfHeight(),collider.radius())
          :Infinity; // hulls, meshes: never pruned
        bound={centre:xyz(collider.translation()),radius:Number.isFinite(radius)?radius:Infinity};
        bounds.set(key,bound);
      }
      return bound;
    };
    // Distance from a collider centre to the segment origin + t·unit, 0<=t<=length.
    const beyond=({centre,radius},origin,unit,length,reach)=>{
      if(radius===Infinity)return false;
      const dx=centre[0]-origin[0], dy=centre[1]-origin[1], dz=centre[2]-origin[2];
      const along=Math.max(0,Math.min(length,dx*unit[0]+dy*unit[1]+dz*unit[2]));
      return Math.hypot(dx-along*unit[0],dy-along*unit[1],dz-along*unit[2])>radius+reach+QUERY_PAD;
    };
    const still=[0,0,0];
    const queryExclusions=(mode,excludeBodyIds)=>{
      if(mode!==undefined&&!BODY_MODES.includes(mode))throw new TypeError('Invalid world collider query mode');
      const excluded=new Set();
      for(const id of list(excludeBodyIds,256,'world collider query exclusions')){
        if(!authoredBodies.has(id)||excluded.has(id))throw new TypeError('Invalid or duplicate collider query exclusion');
        excluded.add(id);
      }
      return excluded;
    };
    // Which families of colliders a query reads. Omitted: authored bodies only,
    // in the result format that predates families.
    const TARGET_FAMILIES=['bodies','actors','terrain'];
    const actorIds=actors.map(actor=>actor.id).sort();
    const queryFamilies=(targets,excludeActorIds)=>{
      if(targets===undefined){
        if(excludeActorIds!==undefined)throw new TypeError('Collider query actor exclusions need explicit targets');
        return null;
      }
      const chosen=list(targets,3,'world collider query targets');
      if(!chosen.length||chosen.some(family=>!TARGET_FAMILIES.includes(family))||new Set(chosen).size!==chosen.length)
        throw new TypeError('Invalid or duplicate collider query target family');
      const actorsOut=new Set();
      for(const id of list(excludeActorIds??[],128,'world collider query actor exclusions')){
        if(!byActor.has(id)||actorsOut.has(id))throw new TypeError('Invalid or duplicate collider query actor exclusion');
        actorsOut.add(id);
      }
      return {bodies:chosen.includes('bodies'),actors:chosen.includes('actors'),terrain:chosen.includes('terrain'),actorsOut};
    };
    // Every collider a query may read, in one order for a given world: authored
    // bodies by ID, then actors by ID, then the ground. `mode` and
    // `excludeBodyIds` narrow the bodies only. `visit` returns true to stop.
    const eachTarget=(families,mode,excluded,visit)=>{
      if(!families||families.bodies)for(const id of bodyIds){
        const {mode:bodyMode,shape,sensor}=authoredBodies.get(id);
        if(sensor||excluded.has(id)||(mode!==undefined&&mode!==bodyMode))continue;
        const body=world.props.get(id)?.body;
        if(!body)continue;
        if(visit({kind:'body',id,key:id,mode:bodyMode,shape,count:body.numColliders(),collider:i=>body.collider(i)}))return;
      }
      if(families?.actors)for(const id of actorIds){
        if(families.actorsOut.has(id))continue;
        const pet=world.pets.get(id);
        if(pet&&visit({kind:'actor',id,key:id,count:1,collider:()=>pet.collider}))return;
      }
      // A key no authored ID can take, for the bound cache.
      if(families?.terrain)visit({kind:'terrain',id:'ground',key:'\u0001ground',count:1,collider:()=>world.floorCollider});
    };
    // Who was hit. Without families the result keeps its earlier shape.
    const named=(families,target,body)=>!families?{id:target.id,...body}
      :target.kind==='body'?{kind:'body',id:target.id,...body}:{kind:target.kind,id:target.id};
    const solidOf=(target,part,collider)=>target.kind==='body'?solidBoxForVolume(target.mode,target.shape,part,collider):undefined;
    const raycast=query=>{
      live();
      object(query,['origin','direction','maxDistance','mode','excludeBodyIds','targets','excludeActorIds'],'world ray');
      const {origin,direction,maxDistance,mode,excludeBodyIds=[]}=query;
      const families=queryFamilies(query.targets,query.excludeActorIds);
      if(!vec(origin,3,-QUERY_LIMIT,QUERY_LIMIT)||!vec(direction,3,-QUERY_LIMIT,QUERY_LIMIT)||
         !finite(maxDistance,1e-6,QUERY_LIMIT))throw new TypeError('Invalid world ray bounds');
      const length=Math.hypot(...direction);
      if(length<1e-9)throw new TypeError('Degenerate world ray direction');
      const excluded=queryExclusions(mode,excludeBodyIds);
      const unit=direction.map(value=>value/length);
      const ray=new world.R.Ray(pt(origin),pt(unit));
      let nearest;
      // Use current collider transforms without mutating or relying on the
      // broad phase. Lexical ID and authored part order break exact TOI ties.
      eachTarget(families,mode,excluded,target=>{
        for(let i=0;i<target.count;i++){
          const collider=target.collider(i);
          if(beyond(boundOf(target.key,i,collider),origin,unit,maxDistance,0))continue;
          const hit=collider.castRayAndGetNormal(ray,maxDistance,false);
          if(!hit||!finite(hit.timeOfImpact,0,maxDistance)||
             (nearest&&hit.timeOfImpact>=nearest.distance))continue;
          const normal=xyz(hit.normal), norm=Math.hypot(...normal);
          if(!Number.isFinite(norm)||norm===0)continue;
          const facing=normal.reduce((dot,value,i)=>dot+value*unit[i],0)>0?-1:1;
          const distance=hit.timeOfImpact;
          nearest={...named(families,target),tick:tickNow(),distance,position:origin.map((value,i)=>value+unit[i]*distance),
            normal:normal.map(value=>facing*value/norm||0)};
        }
      });
      return nearest;
    };
    const sphereIdentity={x:0,y:0,z:0,w:1}, stationary={x:0,y:0,z:0};
    const solidBoxForVolume=(bodyMode,shape,index,collider)=>{
      const primitive=shape.kind==='compound'?shape.parts[index]?.shape:shape;
      if(bodyMode==='dynamic'||primitive?.kind!=='box'||collider.shapeType()!==world.R.ShapeType.TriMesh)return;
      // Large static/kinematic boxes use a surface mesh for controller stability.
      // Keep the authored solid volume at the committed collider transform.
      const {x,y,z}=collider.translation();
      const {x:qx,y:qy,z:qz,w}=collider.rotation();
      return {shape:new world.R.Cuboid(...primitive.halfExtents),position:{x,y,z},rotation:{x:qx,y:qy,z:qz,w}};
    };
    const intersectsSphere=(sphere,position,collider,solid)=>solid
      ?sphere.intersectsShape(position,sphereIdentity,solid.shape,solid.position,solid.rotation)
      :collider.intersectsShape(sphere,position,sphereIdentity);
    const overlapSphere=query=>{
      live();
      object(query,['center','radius','mode','excludeBodyIds','maxHits','targets','excludeActorIds'],'world sphere overlap');
      const {center,radius,mode,excludeBodyIds=[],maxHits=32}=query;
      const families=queryFamilies(query.targets,query.excludeActorIds);
      if(!vec(center,3,-QUERY_LIMIT,QUERY_LIMIT)||!finite(radius,.001,QUERY_LIMIT)||!int(maxHits,1,256))
        throw new TypeError('Invalid world sphere overlap bounds');
      const excluded=queryExclusions(mode,excludeBodyIds);
      const sphere=new world.R.Ball(radius), position=pt(center);
      const hits=[];
      let truncated=false;
      // Read committed colliders directly: no broad-phase refresh or mutation.
      eachTarget(families,mode,excluded,target=>{
        const parts=[];
        for(let i=0;i<target.count;i++){
          const collider=target.collider(i), solid=solidOf(target,i,collider);
          if(beyond(boundOf(target.key,i,collider,solid),center,still,0,radius))continue;
          if(!intersectsSphere(sphere,position,collider,solid))continue;
          if(hits.length===maxHits)return truncated=true;
          parts.push(i);
        }
        if(parts.length)hits.push(named(families,target,{mode:target.mode,parts}));
      });
      return {tick:tickNow(),hits,truncated};
    };
    // Refine only a clearly identified hemispherical impact; leave the
    // side, seam, and near-zero/initial-overlap policies to Rapier.
    const capsuleCapHit=(center,unit,radius,shape,collider,distance,maxDistance)=>{
      const epsilon=1e-5;
      if(distance<=epsilon||shape.kind!=='capsule'||collider.shapeType()!==world.R.ShapeType.Capsule)return;
      const {x,y,z,w}=collider.rotation();
      const raw=[2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)];
      const norm=Math.hypot(...raw),axis=raw.map(v=>v/norm);
      const translation=xyz(collider.translation());
      const dot=(a,b)=>a.reduce((r,v,i)=>r+v*b[i],0);
      const local=center.map((v,i)=>v-translation[i]);
      const station=dot(local,axis)+distance*dot(unit,axis);
      const h=collider.halfHeight(),targetRadius=collider.radius();
      if(h!==Math.fround(shape.halfHeight)||targetRadius!==Math.fround(shape.radius))return;
      if(Math.abs(station)<=h+epsilon)return;
      const sign=Math.sign(station);
      const offset=local.map((v,i)=>v-sign*h*axis[i]);
      const middle=-dot(offset,unit);
      const closest=offset.map((v,i)=>v+middle*unit[i]);
      const r=Math.fround(radius)+targetRadius;
      const discr=r*r-dot(closest,closest);
      if(discr<=epsilon*epsilon)return;
      const exact=middle-Math.sqrt(discr);
      if(exact<=epsilon||exact>maxDistance)return;
      const radial=offset.map((v,i)=>v+exact*unit[i]);
      if(sign*dot(radial,axis)<=epsilon)return;
      return [exact,radial.map(v=>v/r||0)];
    };
    const sweepSphere=query=>{
      live();
      object(query,['center','radius','direction','maxDistance','mode','excludeBodyIds','targets','excludeActorIds'],'world sphere sweep');
      const {center,radius,direction,maxDistance,mode,excludeBodyIds=[]}=query;
      const families=queryFamilies(query.targets,query.excludeActorIds);
      if(!vec(center,3,-QUERY_LIMIT,QUERY_LIMIT)||!finite(radius,.001,QUERY_LIMIT)||
         !vec(direction,3,-QUERY_LIMIT,QUERY_LIMIT)||!finite(maxDistance,1e-6,QUERY_LIMIT))
        throw new TypeError('Invalid world sphere sweep bounds');
      const length=Math.hypot(...direction);
      if(length<1e-9)throw new TypeError('Degenerate world sphere sweep direction');
      const excluded=queryExclusions(mode,excludeBodyIds);
      const unit=direction.map(value=>value/length);
      // With unit velocity, Rapier's time of impact measures metres of travel.
      // Reject any backend result outside the requested distance bound.
      const velocity=pt(unit), sphere=new world.R.Ball(radius), origin=pt(center);
      let nearest, nearestCap, runnerUp=Infinity, starting;
      eachTarget(families,mode,excluded,target=>{
        for(let part=0;part<target.count;part++){
          const collider=target.collider(part);
          const solid=solidOf(target,part,collider);
          if(beyond(boundOf(target.key,part,collider,solid),center,unit,maxDistance,radius))continue;
          // Starting overlap reports no unique contact normal and blocks even
          // when travelling out; callers can use overlapSphere for all parts.
          if(intersectsSphere(sphere,origin,collider,solid)){
            starting={...named(families,target,{mode:target.mode,part}),tick:tickNow(),distance:0,center:[...center],initialOverlap:true,normal:null};
            return true;
          }
          // A numerical zero-distance cast cannot improve the tie order, but
          // a later true starting intersection must still be found.
          if(nearest?.distance===0)continue;
          const hit=solid
            ?sphere.castShape(origin,sphereIdentity,velocity,solid.shape,solid.position,solid.rotation,stationary,0,maxDistance,true)
            :collider.castShape(stationary,sphere,origin,sphereIdentity,velocity,0,maxDistance,true);
          if(!hit)continue;
          const distance=hit.time_of_impact;
          if(!finite(distance,0,maxDistance))continue;
          // The moving sphere has identity rotation. Its outward local normal
          // points toward the collider, so negate to face against the sweep.
          const toward=xyz(solid?hit.normal1:hit.normal2), norm=Math.hypot(...toward);
          if(!Number.isFinite(norm)||norm===0)continue;
          const normal=toward.map(value=>-value/norm||0);
          if(nearest){
            if(distance>=nearest.distance){runnerUp=Math.min(runnerUp,distance);continue;}
            runnerUp=Math.min(runnerUp,nearest.distance);
          }
          nearestCap=target.kind==='body'?capsuleCapHit(center,unit,radius,target.shape,collider,distance,maxDistance):undefined;
          nearest={...named(families,target,{mode:target.mode,part}),tick:tickNow(),distance,center:center.map((value,i)=>value+unit[i]*distance),
            initialOverlap:false,normal};
        }
      });
      if(starting)return starting;
      if(nearestCap&&nearest.distance<runnerUp&&nearestCap[0]<runnerUp){
        const [distance,normal]=nearestCap;
        return {...nearest,distance,normal,center:center.map((value,i)=>value+unit[i]*distance)};
      }
      return nearest;
    };
    // Oriented box and capsule volumes reuse the sphere-query traversal,
    // filters and solid-box policy. Capsules follow the authored local-Y axis.
    const volumeIdentity=[0,0,0,1], VOLUME_TIE=1e-6;
    const queryVolume=(kind,query,label)=>{
      const {center,rotation=volumeIdentity}=query;
      if(!vec(center,3,-QUERY_LIMIT,QUERY_LIMIT)||!vec(rotation,4,-2,2)||Math.abs(Math.hypot(...rotation)-1)>1e-6||
         (kind==='box'?!vec(query.halfExtents,3,.001,QUERY_LIMIT)
           :!finite(query.radius,.001,QUERY_LIMIT)||!finite(query.halfHeight,.001,QUERY_LIMIT)))
        throw new TypeError('Invalid world '+label+' bounds');
      const norm=Math.hypot(...rotation), [x,y,z,w]=rotation.map(value=>value/norm);
      return {position:pt(center),rotation:{x,y,z,w},
        reach:kind==='box'?Math.hypot(...query.halfExtents):query.halfHeight+query.radius,
        shape:kind==='box'?new world.R.Cuboid(...query.halfExtents):new world.R.Capsule(query.halfHeight,query.radius)};
    };
    const rotated=({x,y,z,w},[vx,vy,vz])=>{
      const tx=2*(y*vz-z*vy), ty=2*(z*vx-x*vz), tz=2*(x*vy-y*vx);
      return [vx+w*tx+y*tz-z*ty,vy+w*ty+z*tx-x*tz,vz+w*tz+x*ty-y*tx];
    };
    const intersectsVolume=(volume,position,collider,solid)=>solid
      ?volume.shape.intersectsShape(position,volume.rotation,solid.shape,solid.position,solid.rotation)
      :collider.intersectsShape(volume.shape,position,volume.rotation);
    const volumeKeys={box:['halfExtents'],capsule:['radius','halfHeight']};
    const overlapVolume=kind=>query=>{
      live();
      const label=kind+' overlap';
      object(query,['center','rotation',...volumeKeys[kind],'mode','excludeBodyIds','maxHits','targets','excludeActorIds'],'world '+label);
      const {mode,excludeBodyIds=[],maxHits=32}=query;
      const volume=queryVolume(kind,query,label);
      if(!int(maxHits,1,256))throw new TypeError('Invalid world '+label+' bounds');
      const families=queryFamilies(query.targets,query.excludeActorIds);
      const excluded=queryExclusions(mode,excludeBodyIds);
      const hits=[];
      let truncated=false;
      // Read committed colliders directly: no broad-phase refresh or mutation.
      eachTarget(families,mode,excluded,target=>{
        const parts=[];
        for(let i=0;i<target.count;i++){
          const collider=target.collider(i), solid=solidOf(target,i,collider);
          if(beyond(boundOf(target.key,i,collider,solid),query.center,still,0,volume.reach))continue;
          if(!intersectsVolume(volume,volume.position,collider,solid))continue;
          if(hits.length===maxHits)return truncated=true;
          parts.push(i);
        }
        if(parts.length)hits.push(named(families,target,{mode:target.mode,parts}));
      });
      return {tick:tickNow(),hits,truncated};
    };
    const sweepVolume=kind=>query=>{
      live();
      const label=kind+' sweep';
      object(query,['center','rotation',...volumeKeys[kind],'direction','maxDistance','mode','excludeBodyIds','targets','excludeActorIds'],'world '+label);
      const {center,direction,maxDistance,mode,excludeBodyIds=[]}=query;
      const volume=queryVolume(kind,query,label);
      const families=queryFamilies(query.targets,query.excludeActorIds);
      if(!vec(direction,3,-QUERY_LIMIT,QUERY_LIMIT)||!finite(maxDistance,1e-6,QUERY_LIMIT))
        throw new TypeError('Invalid world '+label+' bounds');
      const length=Math.hypot(...direction);
      if(length<1e-9)throw new TypeError('Degenerate world '+label+' direction');
      const excluded=queryExclusions(mode,excludeBodyIds);
      const unit=direction.map(value=>value/length), velocity=pt(unit);
      let nearest, starting;
      eachTarget(families,mode,excluded,target=>{
        for(let part=0;part<target.count;part++){
          const collider=target.collider(part);
          const solid=solidOf(target,part,collider);
          if(beyond(boundOf(target.key,part,collider,solid),center,unit,maxDistance,volume.reach))continue;
          // Same starting-overlap policy as sweepSphere: block at zero
          // distance without inventing a contact normal.
          if(intersectsVolume(volume,volume.position,collider,solid)){
            starting={...named(families,target,{mode:target.mode,part}),tick:tickNow(),distance:0,center:[...center],initialOverlap:true,normal:null};
            return true;
          }
          if(nearest?.distance===0)continue;
          const hit=solid
            ?volume.shape.castShape(volume.position,volume.rotation,velocity,solid.shape,solid.position,solid.rotation,stationary,0,maxDistance,true)
            :collider.castShape(stationary,volume.shape,volume.position,volume.rotation,velocity,0,maxDistance,true);
          if(!hit)continue;
          const distance=hit.time_of_impact;
          // A cast between two polytopes is iterative: two targets equally near come out a few
          // 1e-8 m apart, either way round. Within VOLUME_TIE they are a tie, and the first in the
          // query order answers.
          if(!finite(distance,0,maxDistance)||(nearest&&distance>=nearest.distance-VOLUME_TIE))continue;
          // Rapier reports the normal in the moving volume's local frame:
          // bring it to world space, then face it against the sweep.
          const toward=rotated(volume.rotation,xyz(solid?hit.normal1:hit.normal2)), norm=Math.hypot(...toward);
          if(!Number.isFinite(norm)||norm===0)continue;
          nearest={...named(families,target,{mode:target.mode,part}),tick:tickNow(),distance,center:center.map((value,i)=>value+unit[i]*distance),
            initialOverlap:false,normal:toward.map(value=>-value/norm||0)};
        }
      });
      return starting??nearest;
    };
    const overlapBox=overlapVolume('box'), overlapCapsule=overlapVolume('capsule');
    const sweepBox=sweepVolume('box'), sweepCapsule=sweepVolume('capsule');
    const observe=id=>{
      live();const a=byActor.get(id);if(!a)throw new TypeError('Unknown actor');
      const own=pose(id), origin=own.position, ownBody=getBody(id), visible=[];
      // Rapier's broadphase is not populated until its first step. At tick 0
      // propagate the authoritative transforms once and use the actual shapes.
      let initialColliders;
      if(tickNow()===0){
        world.world.propagateModifiedBodyPositionsToColliders();
        initialColliders=[];
        world.world.forEachCollider(collider=>{
          if(!collider.isSensor()&&collider.parent()?.handle!==ownBody.handle)initialColliders.push(collider);
        });
      }
      const inSight=(point,targetHandle)=>{
        const delta=point.map((v,i)=>v-origin[i]), distance=Math.hypot(...delta);
        if(distance<1e-6||distance>(a.sight??8))return false;
        const ray=new world.R.Ray(pt(origin),pt(delta.map(v=>v/distance)));
        let hit;
        if(initialColliders){
          let nearest=Infinity;
          for(const collider of initialColliders){
            const toi=collider.castRay(ray,distance,true);
            if(toi>=0&&toi<nearest){hit=collider;nearest=toi;}
          }
        }else hit=world.world.castRay(ray,distance,true,world.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,undefined,ownBody)?.collider;
        return !hit||hit.parent()?.handle===targetHandle;
      };
      // The public payload is still the target pose. Only the proxy centres are
      // sampled for compounds, not the (possibly empty) rigid body origin.
      // One ray per part at most, bounded by the aggregate collider budget.
      for(const targetId of all){
        if(targetId===id)continue;
        const target=pose(targetId);if(!target)continue;
        const body=getBody(targetId);
        if(world.props.get(targetId)?.kind==='compound'){
          for(let index=0;index<body.numColliders();index++){
            if(inSight(xyz(body.collider(index).translation()),body.handle)){
              visible.push(target);break;
            }
          }
        }else if(inSight(target.position,body.handle))visible.push(target);
      }
      return {tick:tickNow(),self:own,visible};
    };
    const step=(commands=[],options={})=>{
      live();
      if(tickNow()>=MAX_TICK)throw new RangeError('World tick budget exceeded');
      const current=tickNow(), input=new Map();
      for(const c of list(commands,actors.length,'commands')){
        object(c,['actor','observedAt','move','jump'],'command');
        if(!byActor.has(c.actor)||input.has(c.actor)||c.observedAt!==current||!vec(c.move,2,-1,1)||Math.hypot(...c.move)>1+1e-9||
           (c.jump!==undefined&&typeof c.jump!=='boolean'))
          throw new TypeError('Invalid or stale actor command');
        input.set(c.actor,{move:c.move.slice(),...(c.jump===undefined?{}:{jump:c.jump})});
      }
      object(options,['wrenches','despawns','spawns','boxResizes'],'step options');
      const boxResizes=[], resized=new Set();
      for(const command of list(options.boxResizes===undefined?[]:options.boxResizes,MAX_BOX_RESIZES,'box resizes')){
        object(command,['body','atTick','halfExtents'],'box resize');
        const {body,atTick,halfExtents:inputExtents}=command;
        const halfExtents=Array.isArray(inputExtents)&&inputExtents.length===3
          ? [inputExtents[0],inputExtents[1],inputExtents[2]] : undefined;
        if(!authoredBodies.get(body)?.resizeBox||resized.has(body)||atTick!==current||!boxExtents(halfExtents))
          throw new TypeError('Invalid or stale box resize');
        const collider=resizableCollider(body);
        resized.add(body);
        boxResizes.push({body,atTick,halfExtents:halfExtents.map(Math.fround),collider});
      }
      boxResizes.sort((a,b)=>a.body<b.body?-1:a.body>b.body?1:0);
      const wrenches=[], seen=new Set();
      for(const command of list(options.wrenches===undefined?[]:options.wrenches,dynamicBodies.size,'wrenches')){
        object(command,['body','atTick','force','torque','generation'],'wrench');
        const {body,atTick,force,torque,generation}=command;
        if(!dynamicBodies.has(body)||!world.props.has(body)||seen.has(body)||atTick!==current||
           (force===undefined&&torque===undefined)||(force!==undefined&&!wrenchVector(force))||
           (torque!==undefined&&!wrenchVector(torque)))throw new TypeError('Invalid or stale body wrench');
        assertBodyGeneration(body,generation);
        seen.add(body);
        wrenches.push({body,atTick,force:force?.map(x=>x||0)??zero(),torque:torque?.map(x=>x||0)??zero(),
          ...(generation===undefined?{}:{generation})});
      }
      wrenches.sort((a,b)=>a.body<b.body?-1:a.body>b.body?1:0);
      const despawns=[], removing=new Set();
      for(const command of list(options.despawns===undefined?[]:options.despawns,32,'host despawns')){
        object(command,['body','atTick','generation'],'host despawn');
        const {body,atTick,generation}=command;
        if(!hostRemovable(body)||!world.props.has(body)||removing.has(body)||seen.has(body)||atTick!==current)
          throw new TypeError('Invalid, conflicting or stale host despawn');
        assertBodyGeneration(body,generation);
        removing.add(body);
        despawns.push({body,atTick,...(generation===undefined?{}:{generation})});
      }
      // What is left of an assembly leaves together, with its joints.
      for(const body of removing)for(const id of assemblies.get(body)?.bodies??[])
        if(world.props.has(id)&&!removing.has(id))throw new TypeError('Invalid host despawn: '+body+' is jointed to '+id+', which stays');
      despawns.sort((a,b)=>a.body<b.body?-1:a.body>b.body?1:0);
      const spawns=[], adding=new Map();
      for(const command of list(options.spawns===undefined?[]:options.spawns,MAX_BIRTHS,'host spawns')){
        object(command,['body','like','atTick','position','rotation'],'host spawn');
        const {body,like,atTick,position,rotation}=command;
        // The optional birth pose is checked here with the backend's own
        // bounds, so nothing can fail after the solver interval has run.
        // A one-shot body is born once. A streamed one may return after it
        // has left; its generation is then the tick of its latest birth. So
        // may an identity the document does not name, a copy of `like`.
        const free=like===undefined?reserved.has(body)&&!(streamed.has(body)?world.props.has(body):births.has(body))
          :isModel(like)&&isSceneId(body)&&!documentIds.has(body)&&!world.props.has(body);
        if(!free||adding.has(body)||atTick!==current||
           (position!==undefined&&!vec(position,3,-DYNAMIC_POSITION_LIMIT,DYNAMIC_POSITION_LIMIT))||
           (rotation!==undefined&&(!vec(rotation,4,-1,1)||Math.abs(Math.hypot(...rotation)-1)>1e-4)))
          throw new TypeError('Invalid, conflicting or stale host spawn');
        const authored=authoredPose(like??body);
        adding.set(body,{position:position??authored.position,rotation:rotation??authored.rotation});
        spawns.push({body,...(like===undefined?{}:{like}),atTick,...(position===undefined?{}:{position:[...position]}),...(rotation===undefined?{}:{rotation:[...rotation]})});
      }
      const copies=admitted.size-[...removing].filter(id=>admitted.has(id)).length+spawns.filter(spawn=>spawn.like!==undefined).length;
      if(world.props.size-removing.size+adding.size>MAX_BODIES||colliderCount+copies>MAX_COLLIDERS)
        throw new RangeError('World body budget exceeded');
      // An assembly is born whole, and its joints with it: they are admitted
      // here, with the poses their ends will be given.
      const joining=new Map();
      for(const body of adding.keys()){
        const assembly=assemblies.get(body);
        for(const id of assembly?.bodies??[])
          if(!adding.has(id))throw new TypeError('Invalid host spawn: '+body+' is jointed to '+id+', which is not born with it');
        for(const index of assembly?.joints??[]){
          const j=joints[index];
          if([j.a,j.b].some(id=>!adding.has(id)&&!world.props.has(id)))throw new TypeError('Invalid host spawn: a joint has lost its fixed end');
          joining.set(index,[adding.get(j.a)??authoredPose(j.a),adding.get(j.b)??authoredPose(j.b)]);
        }
      }
      for(const [index,poses] of joining)validateJoint(joints[index],poses);
      spawns.sort((a,b)=>a.body<b.body?-1:a.body>b.body?1:0);
      const transitStarts=transitBodies.size?new Map():undefined;
      if(transitStarts)for(const id of transitBodies){
        const body=getBody(id);
        if(body)transitStarts.set(id,xyz(body.translation()));
      }
      for(const p of paths)getBody(p.id)?.setNextKinematicTranslation(pt(pathPosition(p.keys,current+1)));
      const planned=ordered.map(id=>{
        const actor=byActor.get(id), command=input.get(id);
        const scale=(actor.speed??2)*MOTION_STEP, [x,z]=command?.move??[0,0];
        const priorVy=velocities.get(id);
        let vy=priorVy+gravity[1]*MOTION_STEP, jump;
        if(command?.jump===true){
          if(actor.jumpSpeed===undefined)jump='disabled';
          else if(priorVy>0||!world.hasSupport(id))jump='unsupported';
          else{vy=actor.jumpSpeed;jump='launched';}
        }
        const movement=world.movePetDelta(id,x*scale,vy*MOTION_STEP,z*scale);
        const grounded=vy<=0&&movement.grounded;
        velocities.set(id,(grounded||movement.ceilingHit)?0:vy);
        return {id,blocked:movement.blocked,grounded,
          ...(jump===undefined?{}:{jump}),...(movement.ceilingHit?{ceilingHit:true}:{})};
      });
      const armed=[], driven=[];
      let removed;
      try{
        // Motors act as an equal and opposite couple about the hinge axis,
        // computed from the committed state before any other input applies.
        for(const hinge of motors){
          const state=hingeRead(hinge);
          if(!state)continue;
          driven.push({hinge,torque:state.torque,before:state.angle});
          if(state.torque===0)continue;
          const couple=state.n.map(v=>v*state.torque);
          for(const [id,body,sign] of [[hinge.b,state.second,1],[hinge.a,state.first,-1]]){
            if(!body.isDynamic())continue;
            body.addTorque(pt(couple.map(v=>v*sign)),true);
            armed.push({id,hasForce:false,hasTorque:true});
          }
        }
        for(const {body:id,force,torque} of wrenches){
          const body=world.props.get(id).body;
          const hasForce=force.some(Boolean), hasTorque=torque.some(Boolean);
          armed.push({id,hasForce,hasTorque});
          if(hasForce)body.addForce(pt(force),true);
          if(hasTorque)body.addTorque(pt(torque),true);
        }
        for(const {collider,halfExtents} of boxResizes)
          collider.setHalfExtents(pt(halfExtents));
        removed=world.step();
      }finally{
        // Rapier's accumulated force/torque persists by default. This world owns
        // its bodies; consume only this tick's wrench and never carry it across.
        for(const {id,hasForce,hasTorque} of armed){
          const body=world.props.get(id)?.body;
          if(hasForce)body?.resetForces(false);
          if(hasTorque)body?.resetTorques(false);
        }
      }
      // Keep the body in the solver's last interval, but not in the newly
      // committed state or the following tick. A natural removal wins if it
      // already happened during that interval.
      for(const {body:id} of despawns){
        const position=world.removeProp(id);
        if(position)removed.push({id,reason:'host-request',position});
      }
      const despawned=removed.map(event=>({...event,tick:tickNow()}))
        .sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      const gone=despawned.map(event=>event.id).filter(id=>admitted.has(id));
      for(const event of despawned)if(!admitted.has(event.id))tombstones.set(event.id,structuredClone(event));
      // A birth is admitted into the new committed state, not the solver's
      // previous interval. Populate Rapier's queries before exposing it.
      if(spawns.length){
        for(const {body:id,like} of spawns)if(like!==undefined)enroll(id,like);
        for(const {body:id,position,rotation} of spawns)add(id,{position,rotation});
        for(const index of [...joining.keys()].sort((a,b)=>a-b)){
          const j=joints[index];
          if(world.props.has(j.a)&&world.props.has(j.b))join(j,joining.get(index));
        }
        world.refreshQueries();
        for(const {body:id,like} of spawns){births.set(id,{id,tick:tickNow(),...(like===undefined?{}:{like})});tombstones.delete(id);}
        if(spawns.some(spawn=>spawn.like!==undefined)){listBodies();compilePairs();}
      }
      const events=planned.map(p=>({...p,position:pose(p.id).position}));
      const receipt={tick:tickNow(),commands:ordered.filter(id=>input.has(id)).map(actor=>({actor,observedAt:current,...input.get(actor)})),events,despawned};
      if(pairs.length){
        const sensorEvents=[];
        for(const pair of pairs){
          const {sensor,body,transit}=pair, inside=overlaps(pair);
          if(inside!==pair.inside)sensorEvents.push({sensor,body,kind:inside?'enter':'exit'});
          else if(!inside&&transit&&world.props.has(sensor)){
            const start=transitStarts.get(body), finish=getBody(body);
            if(start&&finish&&sphereTransit(start,xyz(finish.translation()),transit.center,transit.radius))
              sensorEvents.push({sensor,body,kind:'transit'});
          }
          pair.inside=inside;
        }
        if(sensorEvents.length)receipt.sensorEvents=sensorEvents;
      }
      // An admitted identity is forgotten once its last events are reported:
      // its name is free again, and its next life has another generation.
      if(gone.length){
        for(const id of gone){admitted.delete(id);authoredBodies.delete(id);sceneNodes.delete(id);dynamicBodies.delete(id);births.delete(id);}
        listBodies();
        const left=new Set(gone);
        pairs=pairs.filter(pair=>!left.has(pair.body));
      }
      if(boxResizes.length)receipt.boxResizes=boxResizes.map(({body,atTick})=>({body,atTick,halfExtents:boxGeometry(body).halfExtents}));
      if(driven.length){
        // Work done on the pair this tick: torque × relative angle travelled.
        receipt.motors=driven.map(({hinge,torque,before})=>{
          let travel=(hingeRead(hinge)?.angle??before)-before;
          if(travel>Math.PI)travel-=2*Math.PI;else if(travel<-Math.PI)travel+=2*Math.PI;
          return {joint:hinge.index,torque,work:torque*travel};
        });
      }
      if(wrenches.length)receipt.wrenches=wrenches;
      if(despawns.length)receipt.despawns=despawns;
      if(spawns.length){
        receipt.spawns=spawns;
        receipt.spawned=spawns.map(({body:id})=>({...births.get(id),position:pose(id).position}));
      }
      if(journalLimit)reports[receiptCount%journalLimit]=structuredClone(receipt);
      receiptCount++;
      return receipt;
    };
    // Everything another party needs to go on from here, in plain numbers, by ID.
    const tellVisible=()=>{
      live();
      const rows=[...world.props.keys()].sort().flatMap(id=>{
        const {body}=world.props.get(id);
        if(authoredBodies.get(id).mode==='fixed'&&!births.has(id))return [];
        const {x,y,z,w}=body.rotation();
        return [{id,position:told(xyz(body.translation())),rotation:told([x,y,z,w]),
          ...(body.isDynamic()?{velocity:told(xyz(body.linvel())),spin:told(xyz(body.angvel()))}:{})}];
      });
      const boxes=bodies.filter(b=>b.resizeBox).map(b=>b.id).sort().map(id=>({id,halfExtents:xyz(resizableCollider(id).halfExtents())}));
      const byId=rowsOf=>[...rowsOf.values()].map(row=>structuredClone(row)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      return {format:VISIBLE_FORMAT,tick:tickNow(),actors:ordered.map(id=>({id,position:told(xyz(getBody(id).translation())),fall:velocities.get(id)||0})),bodies:rows,
        ...(births.size?{born:byId(births)}:{}),...(tombstones.size?{gone:byId(tombstones)}:{}),...(boxes.length?{boxes}:{})};
    };
    const handle={
      get tick(){return tickNow()},pose,boxGeometry,visible:tellVisible,
      // Identities the document does not name, by ID, while the world holds them.
      admitted(){live();return [...admitted.keys()].sort().map(id=>({id,like:admitted.get(id),generation:rigidBodyGeneration(id)}));},
      rigidBodyReference,rigidBodyKinematics,jointState,pointSpring,raycast,overlapSphere,sweepSphere,overlapBox,overlapCapsule,sweepBox,sweepCapsule,step,
      removal(id){live();const event=tombstones.get(id);return event&&structuredClone(event);},
      actor(id){
        live();if(!byActor.has(id))throw new TypeError('Unknown actor');
        return {observe:()=>observe(id),intent:(move,observedAt,options={})=>({actor:id,observedAt,move,...(options.jump===undefined?{}:{jump:options.jump})})};
      },
      checkpoint(){
        live();return {format:WORLD_SNAPSHOT_FORMAT,source:sourceKey,physics:world.checkpoint(),actorVelocity:[...velocities],despawned:[...tombstones.values()].map(event=>structuredClone(event)),
          ...(births.size?{spawned:[...births.values()].map(row=>({...row}))}:{})};
      },
      get journalStartTick(){return journalBase+Math.max(0,receiptCount-journalLimit)+1},
      journal(){
        live();
        const length=Math.min(receiptCount,journalLimit);
        return structuredClone(Array.from({length},(_,i)=>reports[(receiptCount-length+i)%journalLimit]));
      },
      dispose(){if(disposed)return;disposed=true;world.dispose();},
    };
    registerCommittedBoxWorld(handle,sceneGeometryKey,boxGeometry);
    return handle;
  }catch(error){world.dispose();throw error;}
}
