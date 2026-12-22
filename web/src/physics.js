import {ridersClearOfStep,clearsRiders} from './support-transport.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {admitFixedConvexPoints} from './convex-admission.js';
import {assertPhysicsCheckpointProducer, bindCheckpoint, capturePhysics} from './physics-checkpoint.js';
import {CHECKPOINT_RAPIER_VERSION} from './checkpoint-producer-generated.js';

// Rapier JS uses packed 16-bit membership (high) and filter (low) masks.
export function validateCollisionGroups(groups) {
  if(groups===undefined)return undefined;
  const error=()=>new TypeError('Invalid collisionGroups: expected [membership, filter] unsigned 16-bit masks');
  if(!Array.isArray(groups)||groups.length!==2)throw error();
  const membership=groups[0], filter=groups[1];
  if(![membership,filter].every(mask=>Number.isInteger(mask)&&mask>=0&&mask<=0xffff))throw error();
  return membership*0x10000+filter;
}
const MAX_COMPOUND_PARTS=16;
// Authored positions are bounded: Rapier keeps them in f32, whose step grows
// with the distance to the origin (measured in docs/world-position-range.md).
// A dynamic body integrates its velocity into that step: at 4 km a body
// sliding at 0.01 m/s no longer moves at all. What never integrates a
// velocity (fixed and kinematic bodies, terrain tiles) stays exact to a
// fraction of a millimetre much further out.
export const DYNAMIC_POSITION_LIMIT=1000;
export const STATIC_POSITION_LIMIT=32768;
// Rapier caps the speed of a body at this norm when it integrates a step
// (measured in docs/physics-velocity-limit.md): a faster request would move at
// 400 m/s without a word. A velocity handed to this module is refused beyond.
export const LINEAR_VELOCITY_LIMIT=400;
// One step, in seconds, and how far a fast body is swept ahead along its
// velocity: a step at LINEAR_VELOCITY_LIMIT is 6.67 m.
const STEP=1/60, SWEEP_DISTANCE=7;
// Contact events kept between two drains; further ones are counted, not kept.
export const CONTACT_EVENT_LIMIT=1024;
export function validateLinearVelocity(velocity){
  if(!tupleIn(velocity,3,-LINEAR_VELOCITY_LIMIT,LINEAR_VELOCITY_LIMIT)||!(Math.hypot(...velocity)<=LINEAR_VELOCITY_LIMIT))
    throw new RangeError('body `velocity` must be [x, y, z] in m/s with a speed of at most '+LINEAR_VELOCITY_LIMIT+' m/s');
  return velocity;
}
const tupleIn=(a,n,min,max)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(v=>Number.isFinite(v)&&v>=min&&v<=max);
const isRotation=a=>tupleIn(a,4,-1,1)&&Math.abs(Math.hypot(...a)-1)<=1e-4;
// Rapier preserves the f32 magnitude it is given here, so normalize validated
// authored quaternions before handing either body or local collider poses to it.
function unitRotation([x,y,z,w]){
  const n=Math.hypot(x,y,z,w);
  return {x:x/n,y:y/n,z:z/n,w:w/n};
}
const hasFields=(v,allowed)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));

function checkPrimitive(shape,strict=false){
  if(shape?.kind==='sphere'&&(!strict||hasFields(shape,['kind','radius']))&&tupleIn([shape.radius],1,.001,100))return shape.radius;
  if(shape?.kind==='box'&&(!strict||hasFields(shape,['kind','halfExtents']))&&tupleIn(shape.halfExtents,3,.001,100))return Math.max(...shape.halfExtents);
  if(shape?.kind==='capsule'&&(!strict||hasFields(shape,['kind','radius','halfHeight']))&&tupleIn([shape.radius,shape.halfHeight],2,.001,100))return shape.radius;
  if(shape?.kind==='cylinder'&&hasFields(shape,['kind','radius','halfHeight'])&&
     tupleIn([shape.radius,shape.halfHeight],2,.001,100))return Math.hypot(shape.radius,shape.halfHeight);
  throw new TypeError('Invalid body shape: expected box, sphere, capsule or cylinder');
}

// Validate pure authored data before creating any Rapier objects. All parts
// are attached to a single body and in fixed input order (including on replay).
export function validateRigidShape(shape,{fixedConvex=false}={}){
  if(shape?.kind==='convexHull'){
    const points=fixedConvex&&hasFields(shape,['kind','points'])&&admitFixedConvexPoints(shape.points);
    if(!points)
      throw new TypeError('Invalid fixed convex hull shape: expected 4–32 distinct local points with bounded 3D volume on a fixed solid body');
    const kind='convexHull', radius=Math.max(...points.map(p=>Math.hypot(...p)));
    // Construct from the checked f32 copy, never re-read user-supplied points.
    return {parts:[{shape:{kind,points}}],radius,kind};
  }
  if(shape?.kind!=='compound')return {parts:[{shape}],radius:checkPrimitive(shape)};
  if(!hasFields(shape,['kind','parts'])||!Array.isArray(shape.parts)||!shape.parts.length||shape.parts.length>MAX_COMPOUND_PARTS)
    throw new TypeError('Invalid compound shape: expected 1–16 parts');
  let radius=0;
  const parts=Array.from(shape.parts,part=>{
    if(!hasFields(part,['shape','position','rotation'])||
       (part.position!==undefined&&!tupleIn(part.position,3,-100,100))||
       (part.rotation!==undefined&&!isRotation(part.rotation)))throw new TypeError('Invalid compound part transform');
    const extent=checkPrimitive(part.shape,true);
    let enclosingRadius=extent;
    if(part.shape.kind==='box')enclosingRadius=Math.hypot(...part.shape.halfExtents);
    if(part.shape.kind==='capsule')enclosingRadius+=part.shape.halfHeight;
    radius=Math.max(radius,Math.hypot(...(part.position??[0,0,0]))+enclosingRadius);
    return part;
  });
  return {parts,radius};
}

function xyz({x,y,z}){return [x,y,z];}
function point([x,y,z]){return {x,y,z};}
function rotate(vector,rotation){
  const normalized=unitRotation(rotation), q=xyz(normalized), {w}=normalized;
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const twice=cross(q,vector).map(value=>2*value);
  return cross(q,twice).map((value,i)=>value+w*twice[i]+vector[i]);
}
const l2=(a,b)=>Math.hypot(...a.map((value,i)=>value-b[i]));

// Hinge stops in radians, relative to the authored assembly: [min, max]
// contains zero, stays within half a turn and spans at least 1 mrad.
export function validateRevoluteLimits(limits){
  if(!tupleIn(limits,2,-Math.PI,Math.PI)||limits[0]>0||limits[1]<0||limits[1]-limits[0]<.001)
    throw new TypeError('Invalid revolute joint limits');
  return limits;
}
// Match the same bounded authored geometry in the direct API and World
// preflight, before creating any joint. Directions use each body's own frame.
export function validateRevoluteJoint(anchorA,anchorB,axisA,axisB,first,second){
  if(!tupleIn(anchorA,3,-100,100)||!tupleIn(anchorB,3,-100,100)||
     ![axisA,axisB].every(axis=>tupleIn(axis,3,-1,1)&&Math.abs(Math.hypot(...axis)-1)<=1e-4))
    throw new TypeError('Invalid revolute joint anchor or axis');
  const axes=[axisA,axisB].map(axis=>{const norm=Math.hypot(...axis);return axis.map(value=>value/norm);});
  const anchor=(pose,local)=>rotate(local,pose.rotation).map((value,i)=>value+pose.position[i]);
  if(l2(anchor(first,anchorA),anchor(second,anchorB))>1e-3||
     l2(rotate(axes[0],first.rotation),rotate(axes[1],second.rotation))>1e-4)
    throw new TypeError('Revolute joint anchors and signed axes must initially align');
  return axes;
}

// The pinned Web backend accepts one shared local axis and locks all relative
// rotation. Admit coincident anchors and matched body frames rather than snap.
export function validatePrismaticJoint(anchorA,anchorB,axis,limits,first,second){
  if(!tupleIn(limits,2,-100,100)||limits[0]>0||limits[1]<0||limits[1]-limits[0]<.001)
    throw new TypeError('Invalid prismatic joint limits');
  if(!tupleIn(anchorA,3,-100,100)||!tupleIn(anchorB,3,-100,100)||
     !tupleIn(axis,3,-1,1)||Math.abs(Math.hypot(...axis)-1)>1e-4)
    throw new TypeError('Invalid prismatic joint anchor or axis');
  const a=unitRotation(first.rotation), b=unitRotation(second.rotation);
  const chord=Math.min(l2([a.x,a.y,a.z,a.w],[b.x,b.y,b.z,b.w]),
    l2([a.x,a.y,a.z,a.w],[-b.x,-b.y,-b.z,-b.w]));
  const anchor=(pose,local)=>rotate(local,pose.rotation).map((value,i)=>value+pose.position[i]);
  if(chord>1e-4||l2(anchor(first,anchorA),anchor(second,anchorB))>1e-3)
    throw new TypeError('Prismatic joint anchors and body frames must initially align');
  const norm=Math.hypot(...axis);
  return axis.map(value=>value/norm);
}

function primitiveCollider(R,shape){
  if(shape.kind==='sphere')return R.ColliderDesc.ball(shape.radius);
  if(shape.kind==='box')return R.ColliderDesc.cuboid(...shape.halfExtents);
  if(shape.kind==='cylinder')return R.ColliderDesc.cylinder(shape.halfHeight,shape.radius);
  if(shape.kind==='convexHull'){
    const collider=R.ColliderDesc.convexHull(Float32Array.from(shape.points.flat()));
    if(!collider)throw new TypeError('Backend could not construct fixed convex hull shape');
    return collider;
  }
  return R.ColliderDesc.capsule(shape.halfHeight,shape.radius);
}


// A static terrain tile: a square height field of `cells` × `cells` cells,
// `size` metres a side, whose minimum corner sits at `origin`. Heights are
// metres above `origin[1]`. Validated whole before any Rapier object exists.
const MAX_TILE_CELLS=256, MAX_TILE_HEIGHT=1e6;
export function validateTerrainTile(spec){
  if(!hasFields(spec,['heights','cells','size','origin','heightOrder','friction','collisionGroups']))
    throw new TypeError('Invalid terrain tile: expected {heights, cells, size, origin?, heightOrder?, friction?, collisionGroups?}');
  const {heights,cells,size,origin=[0,0,0],heightOrder='column-major',friction=.95,collisionGroups}=spec;
  if(!Number.isInteger(cells)||cells<1||cells>MAX_TILE_CELLS)
    throw new RangeError('terrain tile `cells` must be an integer in 1..=256');
  if(!tupleIn([size],1,.001,MAX_TILE_HEIGHT))throw new RangeError('terrain tile `size` must be in 0.001..=1000000 metres');
  if(!tupleIn(origin,3,-STATIC_POSITION_LIMIT,STATIC_POSITION_LIMIT)||origin[0]+size>STATIC_POSITION_LIMIT||origin[2]+size>STATIC_POSITION_LIMIT)
    throw new RangeError('terrain tile `origin` must be [x, y, z] with the whole tile within ±'+STATIC_POSITION_LIMIT+' metres');
  if(heightOrder!=='column-major'&&heightOrder!=='row-major')
    throw new RangeError('terrain tile `heightOrder` must be "column-major" or "row-major"');
  if(!tupleIn([friction],1,0,1))throw new RangeError('terrain tile `friction` must be in 0..=1');
  const side=cells+1;
  if(!(heights instanceof Float32Array)||heights.length!==side*side)
    throw new TypeError('terrain tile `heights` must be a Float32Array of (cells + 1)² values');
  for(let n=0;n<heights.length;n++)
    if(!(Math.abs(heights[n])<=MAX_TILE_HEIGHT))throw new RangeError('terrain tile `heights` must be finite and within ±1000000 metres');
  // Rapier reads a column-major matrix: index i × side + j for the sample i
  // steps along +x and j along +z. Row-major input is transposed into a copy.
  let matrix=heights;
  if(heightOrder==='row-major'){
    matrix=new Float32Array(heights.length);
    for(let j=0;j<side;j++)for(let i=0;i<side;i++)matrix[i*side+j]=heights[j*side+i];
  }
  return {matrix,cells,size,origin,friction,groups:validateCollisionGroups(collisionGroups)};
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const zero = () => 0;

// Rapier's character shape cast drifts into large convex faces: an idle actor
// sinks through a cuboid floor. Static boxes wider than this are closed triangle
// meshes instead (outward winding, same size and thickness).
const LARGE_HALF_EXTENT = 3;
const BOX_FACES = [0,4,6,0,6,2, 1,3,7,1,7,5, 0,1,5,0,5,4, 2,6,7,2,7,3, 0,2,3,0,3,1, 4,5,7,4,7,6];
function staticBox(R, [x,y,z]) {
  if (Math.max(x,y,z) <= LARGE_HALF_EXTENT) return R.ColliderDesc.cuboid(x,y,z);
  const corners = new Float32Array(24);
  for (let i=0; i<8; i++) corners.set([i&1?x:-x, i&2?y:-y, i&4?z:-z], i*3);
  return R.ColliderDesc.trimesh(corners, Uint32Array.from(BOX_FACES), R.TriMeshFlags.FIX_INTERNAL_EDGES);
}

function assertRapierVersion() {
  const actual=RAPIER.version();
  if(actual!==CHECKPOINT_RAPIER_VERSION)
    throw new Error('Physics checkpoint requires Rapier '+CHECKPOINT_RAPIER_VERSION+'; loaded '+actual);
}

// Only the checked static factory can authorize decoding a legacy snapshot.
const migratedCheckpoint=Symbol('migrated checkpoint');
// Rapier's loader instantiates its WebAssembly module again for every call
// that starts before the first has finished, and each new instance replaces
// the one earlier worlds were built in: their handles then address the same
// world. One shared promise, so one instance whatever the callers do.
let rapierReady;
const initRapier=()=>rapierReady??=RAPIER.init().catch(error=>{rapierReady=undefined;throw error;});

export class PhysicsWorld{
  // Contact events: every known collider by Rapier handle, with the host
  // reference an event names it by. Empty cost until a body opts in.
  #refs=new Map();
  #departed=[];
  #queue=null;
  #events=[];
  #dropped=0;
  // Per Rapier body: its thinnest half-dimension, and whether it is swept.
  #swept=new WeakMap();
  #fresh=[];
  #velocity={x:0,y:0,z:0};
  #unswept=false;
  static async create(options){await initRapier();assertRapierVersion();return new PhysicsWorld(options)}
  // Also used by owners of JSON envelopes before copying encoded bytes.
  static assertCheckpointProducer(checkpoint){assertPhysicsCheckpointProducer(checkpoint)}
  static async restore(checkpoint, options, {checkpointMigration}={}) {
    const migrating=assertPhysicsCheckpointProducer(checkpoint,checkpointMigration);
    await initRapier();
    return new PhysicsWorld(options, checkpoint, migrating?{token:migratedCheckpoint,mode:checkpointMigration}:undefined);
  }

  constructor({
    terrain, groundHeight=zero, radius=Infinity, gravity={x:0,y:-9.81,z:0},
    waterAt=()=>null, minElevation=-Infinity, maxElevation=Infinity,
  }={}, checkpoint, migration) {
    if (typeof groundHeight !== 'function' || typeof waterAt !== 'function' || !(radius > 0) ||
        ![gravity?.x, gravity?.y, gravity?.z].every(Number.isFinite) || !(minElevation<=maxElevation)) {
      throw new TypeError('Invalid world configuration');
    }
    this.groundHeight=groundHeight;
    this.waterAt=waterAt;
    this.radius=radius;
    this.minElevation=minElevation;
    this.maxElevation=maxElevation;
    this.R = RAPIER;
    this.pets = new Map();
    this.props = new Map();
    // Terrain tiles by host ID, and their collider handles for the paths
    // that treat terrain apart from every other solid.
    this.terrainTiles = new Map();
    this.terrainHandles = new Set();
    this.constraints = [];
    this.tickCount = 0;
    // Colliders added since the last step are invisible to shape casts.
    this.queriesStale = !checkpoint;
    if(checkpoint!==undefined){
      // Check again after initialization and guard the direct JS constructor.
      assertPhysicsCheckpointProducer(checkpoint,migration?.token===migratedCheckpoint?migration.mode:undefined);
      assertRapierVersion();
      const bytes=checkpoint.bytes;
      if(!(bytes instanceof Uint8Array))throw new TypeError('Expected Uint8Array physics checkpoint bytes');
      this.world=RAPIER.World.restoreSnapshot(bytes);
    }else this.world=new RAPIER.World(gravity);
    try {
      if (checkpoint) bindCheckpoint(this, checkpoint);
      else {
        this.world.timestep = STEP;
        const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        let floor;
        if (!terrain) floor = staticBox(RAPIER,[12,.25,12]).setTranslation(0,-.25,0);
        else {
          floor = RAPIER.ColliderDesc.trimesh(terrain.vertices,terrain.triangles,RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
        }
        this.floorCollider = this.world.createCollider(floor.setFriction(.95),ground);
      }
      this.controller = this.world.createCharacterController(.035);
      this.controller.setMaxSlopeClimbAngle(Math.PI/3);
      this.controller.enableAutostep(.24,.1,true);
      this.controller.enableSnapToGround(.19);
      this.#indexColliders();
      if(migration?.token===migratedCheckpoint){
        // Apply current predictive contact policy to the restored dynamics,
        // without advancing the simulation or waking sleeping bodies.
        this.world.forEachRigidBody(body=>{if(body.isDynamic()&&!body.isSleeping())this.#sweep(body,true)});
      }
    } catch (error) {
      this.world.free();
      throw error;
    }
  }

  // Pending contact events are not part of a checkpoint: drain them first.
  checkpoint() {
    assertRapierVersion();
    if(this.#events.length||this.#dropped)throw new Error('Drain contact events before taking a physics checkpoint');
    return capturePhysics(this);
  }

  // Rebuild the handle → host reference table from what a checkpoint binds:
  // the floor, actors, bodies (one entry per collider, in part order) and
  // terrain tiles. Colliders created without a kept ID are reported as `other`.
  #indexColliders(){
    this.#refs.clear();
    this.#refs.set(this.floorCollider.handle,{ref:{kind:'floor'}});
    for(const [id,pet] of this.pets)this.#refs.set(pet.collider.handle,{ref:{kind:'actor',id}});
    for(const [id,item] of this.props)this.#indexBody(id,item.body);
    for(const [id,tile] of this.terrainTiles)this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});
  }
  #indexBody(id,body){
    for(let part=0;part<body.numColliders();part++){
      const collider=body.collider(part);
      this.#refs.set(collider.handle,{ref:{kind:'body',id,part}});
      if(collider.activeEvents()&this.R.ActiveEvents.COLLISION_EVENTS)this.#queue??=new this.R.EventQueue(true);
    }
  }
  // A removed collider still ends its contacts at the next step: keep its
  // reference until those events have been read.
  #forget(handle){
    if(this.#queue)this.#departed.push(handle);
    else this.#refs.delete(handle);
  }
  #advance(tick){
    if(!this.#queue){this.world.step();return;}
    this.world.step(this.#queue);
    const raw=[]; let begins=false;
    this.#queue.drainCollisionEvents((first,second,started)=>{
      begins||=started;
      raw.push(first<second?[first,second,started]:[second,first,started]);
    });
    // The force of the step, read only when a contact began during it.
    let forces=null;
    if(begins){
      forces=new Map();
      this.#queue.drainContactForceEvents(event=>{
        const first=event.collider1(), second=event.collider2();
        forces.set(first<second?first+':'+second:second+':'+first,event.totalForceMagnitude());
      });
    }else this.#queue.clear();
    // Rapier handles follow creation order and survive a checkpoint: sorting
    // by them, ends before begins, gives one order for a given history.
    raw.sort((p,q)=>p[0]-q[0]||p[1]-q[1]||p[2]-q[2]);
    for(const [first,second,started] of raw){
      if(this.#events.length>=CONTACT_EVENT_LIMIT){this.#dropped++;continue;}
      this.#events.push(this.#contactEvent(tick,first,second,started,forces));
    }
    const gone=this.#departed.splice(0);
    for(const handle of gone)this.#refs.delete(handle);
  }
  #contactEvent(tick,first,second,started,forces){
    const other={kind:'other'};
    const a={...(this.#refs.get(first)?.ref??other)}, b={...(this.#refs.get(second)?.ref??other)};
    const event={tick,kind:started?'begin':'end',a,b,sensor:false,point:null,normal:null,impulse:null};
    const c1=this.world.getCollider(first), c2=this.world.getCollider(second);
    if(!c1||!c2)return event;
    event.sensor=c1.isSensor()||c2.isSensor();
    if(!started||event.sensor)return event;
    // Of every manifold of the pair (one per touched triangle of a mesh or a
    // height field), keep the deepest contact: its normal, turned to point
    // from `a` to `b`, and its point on the first collider of the manifold.
    let depth=Infinity;
    this.world.contactPair(c1,c2,(manifold,flipped)=>{
      for(let i=0;i<manifold.numContacts();i++){
        const distance=manifold.contactDist(i);
        if(!(distance<depth))continue;
        depth=distance;
        const n=manifold.normal(), sign=flipped?-1:1, owner=flipped?c2:c1;
        const local=xyz(manifold.localContactPoint1(i)), q=owner.rotation();
        event.normal=[n.x*sign,n.y*sign,n.z*sign];
        event.point=rotate(local,[q.x,q.y,q.z,q.w]).map((value,k)=>value+xyz(owner.translation())[k]);
      }
    });
    // Rapier reports the contact force of a step for every kind of shape,
    // where manifold impulses are only kept for convex pairs.
    event.impulse=(forces.get(first+':'+second)??0)*this.world.timestep;
    return event;
  }
  // Contact begin and end events since the last drain, oldest step first and,
  // within a step, in collider creation order. `dropped` counts the events
  // beyond CONTACT_EVENT_LIMIT that were not kept: the host then no longer
  // knows which pairs touch and must not trust its own pairing until it has
  // rebuilt it.
  drainContactEvents(){
    const result={events:this.#events,dropped:this.#dropped};
    this.#events=[];this.#dropped=0;
    return result;
  }

  footContact=(id,x,z,sole=0)=>{
    const pet=this.pets.get(id),base=pet?pet.body.translation().y-pet.height:this.groundHeight(x,z);
    const y=base+Math.max(.5,sole+.26),length=y-base+.78;
    const hit=this.world.castRayAndGetNormal(new this.R.Ray({x,y,z},{x:0,y:-1,z:0}),
      length,false,this.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,pet?.collider);
    if(!hit||hit.normal.y<.50)return null;
    const height=y-hit.timeOfImpact,body=hit.collider.parent();
    return {height,relative:height-base,normal:hit.normal,body:body&&!body.isFixed()?body:null};
  }
  footSurface=(id,x,z,sole)=>{
    const hit=this.footContact(id,x,z,sole);
    return hit?hit.relative:null;
  }
  // Terrain is the creation-time floor and every tile added since.
  isTerrain=collider=>collider.handle===this.floorCollider.handle||this.terrainHandles.has(collider.handle);
  get terrainTileCount(){return this.terrainTiles.size}
  hasTerrainTile(id){return this.terrainTiles.has(id)}
  #terrainCollider(spec){
    const {matrix,cells,size,origin,friction,groups}=validateTerrainTile(spec);
    const desc=this.R.ColliderDesc.heightfield(cells,cells,matrix,{x:size,y:1,z:size})
      .setTranslation(origin[0]+size/2,origin[1],origin[2]+size/2).setFriction(friction);
    if(groups!==undefined)desc.setCollisionGroups(groups);
    // Fixed and bodiless: a tile never moves; replace it to change it.
    return {collider:this.world.createCollider(desc),cells,size,origin:[...origin]};
  }
  // Static height-field terrain that can come and go after creation, keyed by
  // a host ID. Rays, sweeps and the character controller see the change at
  // the next refreshQueries(), advanceFrame() or step().
  addTerrainTile(id,spec){
    if(!['string','number'].includes(typeof id)||this.terrainTiles.has(id))throw new TypeError('Invalid or duplicate terrain tile ID');
    const tile=this.#terrainCollider(spec);
    this.terrainTiles.set(id,tile);this.terrainHandles.add(tile.collider.handle);
    this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});
    this.queriesStale=true;
    return tile.collider;
  }
  // Swap the surface of a tile in one call: the new collider exists before
  // the old one goes, and an invalid spec leaves the old one in place.
  replaceTerrainTile(id,spec){
    const old=this.terrainTiles.get(id);
    if(!old)throw new RangeError('Unknown terrain tile: '+id);
    const tile=this.#terrainCollider(spec);
    this.terrainHandles.delete(old.collider.handle);
    this.#forget(old.collider.handle);
    this.world.removeCollider(old.collider,true);
    this.terrainTiles.set(id,tile);this.terrainHandles.add(tile.collider.handle);
    this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});
    this.queriesStale=true;
    return tile.collider;
  }
  // Bodies resting on the tile are woken, so they fall on the next step.
  removeTerrainTile(id){
    const tile=this.terrainTiles.get(id);
    if(!tile)return false;
    this.terrainHandles.delete(tile.collider.handle);
    this.#forget(tile.collider.handle);
    this.world.removeCollider(tile.collider,true);
    this.terrainTiles.delete(id);
    this.queriesStale=true;
    return true;
  }
  addObstacle(id,x,y,z,w,h,d){const rb=this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x,y,z));this.world.createCollider(staticBox(this.R,[w,h,d]),rb);this.queriesStale=true;return rb}
  addPet(id,x,z,radius=.72,elevation=0){
    const highWater=elevation>this.maxElevation?this.waterAt(x,z):null;
    const ceiling=highWater?Math.max(this.maxElevation,highWater.surface-this.groundHeight(x,z)):this.maxElevation;
    const spawnHeight=clamp(Number.isFinite(elevation)?elevation:0,this.minElevation,ceiling);
    return this.attachPetAtFeet(id,x,this.groundHeight(x,z)+spawnHeight,z,radius);
  }
  attachPetAtFeet(id,x,y,z,radius){
    if(this.pets.has(id))throw new RangeError('Duplicate actor ID');
    const height=.22+radius;
    const body=this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x,y+height,z));
    const collider=this.world.createCollider(this.R.ColliderDesc.capsule(.2,radius).setFriction(.9),body);
    this.pets.set(id,{body,collider,height,radius});this.#refs.set(collider.handle,{ref:{kind:'actor',id}});this.queriesStale=true;return body;
  }
  resizePet(id,radius,halfHeight=.2){
    const pet=this.pets.get(id);
    if(!pet)return;
    const height=(.02+halfHeight)+radius, rise=height-pet.height;
    if(pet.radius===radius&&Math.abs(rise)<1e-8)return;
    const current=pet.body.translation(), next=pet.body.nextTranslation();
    pet.collider.setRadius(radius);pet.collider.setHalfHeight(halfHeight);
    pet.body.setTranslation({x:current.x,y:current.y+rise,z:current.z},true);
    // Growth can occur between a locomotion command and the Rapier tick.
    pet.body.setNextKinematicTranslation({x:next.x,y:next.y+rise,z:next.z});
    pet.height=height;
    pet.radius=radius;
  }
  addCylinder(x,z,r,height=3){const rb=this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x,this.groundHeight(x,z)+height/2,z));this.world.createCollider(this.R.ColliderDesc.cylinder(height/2,r),rb);this.queriesStale=true;return rb}
  hasSupport(id,position,support){
    const pet=this.pets.get(id);if(!pet)return false;
    const minNormal=Math.cos(this.controller.maxSlopeClimbAngle()),tolerance=this.controller.offset()+.009;
    const hit=this.world.castShape(position||pet.body.translation(),pet.body.rotation(),{x:0,y:-1,z:0},
      pet.collider.shape,0,tolerance/minNormal,false,this.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,pet.collider,undefined,
      typeof support==='function'?support:support?collider=>collider.handle===support.handle:undefined);
    return !!hit&&hit.normal1.y>=minNormal&&hit.time_of_impact*hit.normal1.y<=tolerance;
  }
  obstacleHeight(id,dx,dz){
    const pet=this.pets.get(id),speed=Math.hypot(dx,dz);
    if(!pet||!speed)return 0;
    const pos=pet.body.translation(),radius=pet.collider.radius(),base=pos.y-pet.height+.02;
    const direction={x:dx/speed,y:0,z:dz/speed},origin={x:pos.x,y:base+.09,z:pos.z};
    const hit=this.world.castRayAndGetNormal(new this.R.Ray(origin,direction),radius+.58,false,
      this.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,pet.collider);
    if(!hit||hit.normal.y>=Math.cos(this.controller.maxSlopeClimbAngle()))return 0;
    // Start the second ray just inside the hit face. Its upwards exit is the
    // actual top of this shape, even if a different structure hangs above it.
    const inside={x:pos.x+direction.x*(hit.timeOfImpact+.004),y:origin.y,z:pos.z+direction.z*(hit.timeOfImpact+.004)};
    const rise=hit.collider.castRay(new this.R.Ray(inside,{x:0,y:1,z:0}),Infinity,false);
    if(rise<0)return 0;
    const support=this.footContact(id,pos.x,pos.z);
    return Math.max(0,inside.y+rise-(support?.height??base));
  }
  movePet(id,dx,dz,elevation=0,underground=false){
    this.resolvePetMovement(id,dx,dz,{elevation,underground});
  }
  movePetDelta(id,dx,dy,dz,{terrainPermeable=false}={}){
    return this.resolvePetMovement(id,dx,dz,{dy,underground:terrainPermeable===true});
  }
  resolvePetMovement(id,dx,dz,{dy,elevation,underground=false}){
    const o=this.pets.get(id);if(!o)return;
    const p=o.body.translation(),mag=Math.hypot(p.x+dx,p.z+dz);
    if(mag>this.radius){const m=this.radius/mag;dx=(p.x+dx)*m-p.x;dz=(p.z+dz)*m-p.z}
    const vertical=dy??(this.groundHeight(p.x+dx,p.z+dz)+o.height+elevation-p.y);
    // In soft soil only the terrain plane is permeable; rock, trunks and
    // other creatures retain their ordinary collision shapes.
    // Existing overlaps can occur on old saves or a simultaneous realm arrival.
    // Allow only separating motion against those capsules, while keeping every other solid.
    let separating=null;
    for(const [otherId,peer] of this.pets){
      if(id===otherId)continue;
      const q=peer.body.translation(),x=p.x-q.x,z=p.z-q.z;
      const vertical=Math.max(0,Math.abs(p.y-q.y)-(o.height-o.radius+peer.height-peer.radius-.04)),d2=x*x+z*z+vertical*vertical;
      if(d2>=(o.radius+peer.radius)**2||!((x*dx+z*dz)>0||d2<1e-8&&(dx||dz)))continue;
      (separating??=new Set()).add(peer.collider.handle);
    }
    const riders=ridersClearOfStep(this,id,dx,vertical,dz);
    const terrainFilter=underground||separating?collider=>(!underground||!this.isTerrain(collider))&&!separating?.has(collider.handle):undefined;
    const filter=riders?collider=>!riders.has(collider.handle)&&(!terrainFilter||terrainFilter(collider)):terrainFilter;
    const flags=this.R.QueryFilterFlags.EXCLUDE_SENSORS;
    const desired={x:dx,y:vertical,z:dz};
    this.controller.computeColliderMovement(o.collider,desired,flags,undefined,filter);
    let c=this.controller.computedMovement();
    if(riders&&!clearsRiders(riders,c)){
      this.controller.computeColliderMovement(o.collider,desired,flags,undefined,terrainFilter);
      c=this.controller.computedMovement();
    }
    const wanted=dx*dx+dz*dz;
    const obstructed=move=>wanted>1e-10&&move.x*dx+move.z*dz<wanted*.70;
    let grounded=dy!==undefined&&this.controller.computedGrounded();
    // A downward move from standing contact can hit the flat floor at TOI 0
    // and lose its entire horizontal component. Retry the tangent only when
    // every original contact is an almost-horizontal fixed support (including
    // positive TOI), and the tangent still checks all geometry.
    if(dy<0&&grounded&&!riders&&!underground&&!this.controller.applyImpulsesToDynamicBodies()&&obstructed(c)){
      const count=this.controller.numComputedCollisions();
      let floorOnly=count>0;
      const supports=new Set();
      let terrainSupport=false;
      for(let i=0;floorOnly&&i<count;i++){
        const contact=this.controller.computedCollision(i);
        floorOnly=!!contact?.collider&&contact.collider.parent()?.isFixed()===true&&contact.normal1.y>=.9999;
        if(floorOnly){supports.add(contact.collider.handle);terrainSupport ||= this.isTerrain(contact.collider);}
      }
      if(floorOnly){
        this.controller.computeColliderMovement(o.collider,{x:dx,y:0,z:dz},flags,undefined,filter);
        const tangent=this.controller.computedMovement();
        const landed={x:p.x+tangent.x,y:p.y+tangent.y,z:p.z+tangent.z};
        if(!obstructed(tangent)&&this.hasSupport(id,landed,collider=>supports.has(collider.handle)||(terrainSupport&&this.isTerrain(collider)))){
          c=tangent;grounded=true;
        }
      }
    }
    const position={x:p.x+c.x,y:p.y+c.y,z:p.z+c.z};
    o.body.setNextKinematicTranslation(position);
    if(dy===undefined)return;
    let ceilingHit=false;
    if(dy>0&&c.y<dy-1e-6)for(let i=0;i<this.controller.numComputedCollisions();i++){
      const contact=this.controller.computedCollision(i);
      if(contact&&contact.normal1.y<-.15){ceilingHit=true;break}
    }
    return {dy:c.y,grounded,ceilingHit,blocked:obstructed(c),position};
  }
  makeBall(id,x,y,z,{radius=.26,restitution=.72,kind='ball',density=.7}={}){
    if(this.props.has(id))throw new RangeError('Duplicate body ID');
    const rb=this.world.createRigidBody(this.R.RigidBodyDesc.dynamic().setTranslation(x,y,z).setLinearDamping(.22).setAngularDamping(.3));
    this.world.createCollider(this.R.ColliderDesc.ball(radius).setRestitution(restitution).setDensity(density).setFriction(.7),rb);
    this.props.set(id,{body:rb,radius,kind});this.#indexBody(id,rb);this.#fresh.push(rb);this.queriesStale=true;return rb;
  }
  // Render-neutral rigid bodies; snapshots persist their Rapier handles.
  addRigidBody(id, spec) {
    if (!['string','number'].includes(typeof id) || this.props.has(id)) throw new TypeError('Invalid or duplicate body ID');
    const {position, rotation=[0,0,0,1], velocity:authoredVelocity, fixed=false, kinematic=false, shape,
      density=1, friction=.6, restitution=0, collisionGroups, sensor, contactEvents}=spec;
    const velocity=authoredVelocity===undefined?[0,0,0]:authoredVelocity;
    const reach=fixed===true||kinematic===true?STATIC_POSITION_LIMIT:DYNAMIC_POSITION_LIMIT;
    validateLinearVelocity(velocity);
    if(contactEvents!==undefined&&contactEvents!==true)throw new TypeError('body `contactEvents` must be true when present');
    if(!tupleIn(position,3,-reach,reach)||!isRotation(rotation)||
       typeof fixed!=='boolean'||typeof kinematic!=='boolean'||(fixed&&kinematic)||
       !tupleIn([density],1,.01,25000)||!tupleIn([friction],1,0,1)||!tupleIn([restitution],1,0,1)){
      throw new TypeError('Invalid body parameters');
    }
    const groups=validateCollisionGroups(collisionGroups);
    if(sensor!==undefined&&(sensor!==true||!fixed||shape?.kind==='compound'))
      throw new TypeError('Sensor requires sensor:true on a fixed primitive body');
    const R=this.R, {parts,radius,kind=shape.kind}=validateRigidShape(shape,{
      fixedConvex:fixed&&!kinematic&&sensor===undefined&&authoredVelocity===undefined,
    });
    const colliders=parts.map(part=>{
      const collider=(part.shape.kind==='box'&&!sensor&&(fixed||kinematic)
        ?staticBox(R,part.shape.halfExtents):primitiveCollider(R,part.shape))
        .setDensity(density).setFriction(friction).setRestitution(restitution);
      if(groups!==undefined)collider.setCollisionGroups(groups);
      if(sensor===true)collider.setSensor(true);
      if(contactEvents===true){
        collider.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS|R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0);
        // A fixed sensor meets dynamic bodies by default; one that reports
        // also meets kinematic bodies, actors included.
        if(sensor===true)collider.setActiveCollisionTypes(R.ActiveCollisionTypes.DEFAULT|R.ActiveCollisionTypes.KINEMATIC_FIXED);
      }
      if(part.position)collider.setTranslation(...part.position);
      if(part.rotation)collider.setRotation(unitRotation(part.rotation));
      return collider;
    });
    let desc=(fixed?R.RigidBodyDesc.fixed():kinematic?R.RigidBodyDesc.kinematicPositionBased():R.RigidBodyDesc.dynamic())
      .setTranslation(...position).setRotation(unitRotation(rotation));
    if(!fixed&&!kinematic)desc=desc.setLinvel(...velocity).setCcdEnabled(true);
    const body=this.world.createRigidBody(desc);
    try{
      for(const collider of colliders)this.world.createCollider(collider,body);
    }catch(error){this.world.removeRigidBody(body);throw error;}
    this.props.set(id,{body,radius,kind});
    this.#indexBody(id,body);
    if(!fixed&&!kinematic){this.#sweep(body);this.#fresh.push(body);}
    this.queriesStale=true;
    return body;
  }
  // Rapier's continuous detection never sweeps two bodies that both have CCD
  // enabled against each other, and addRigidBody enables it on every dynamic
  // body: a fast body passed through a thin dynamic one. What stops it is a
  // predictive contact ("soft CCD"), built from bounds swept along the
  // velocity, against fixed, kinematic and dynamic bodies alike. A dynamic body
  // has it while it travels more than a quarter of its thinnest dimension in
  // a step, and only then: on a body at rest it delays first contacts by a
  // step (docs/physics-velocity-limit.md).
  #sweepFastBodies(){
    // A body added since the last step is not yet among the awake ones.
    // refreshQueries() runs a step of no duration, which leaves every bound
    // unswept: the fast bodies then have theirs recomputed.
    const again=this.#unswept;this.#unswept=false;
    for(const body of this.#fresh.splice(0))if(body.isValid())this.#sweep(body,again);
    this.world.forEachActiveRigidBody(again?body=>this.#sweep(body,true):this.#sweep);
  }
  // `written`: the velocity was just written by the host, or the bounds were
  // recomputed without it.
  #sweep=(body,written=false)=>{
    let state=this.#swept.get(body);
    if(!state){
      // Thinnest half-dimension of its colliders; a restored body says itself
      // whether it was swept.
      state={thin:Infinity,on:body.softCcdPrediction()>0};
      if(body.isDynamic())for(let part=0;part<body.numColliders();part++){
        const collider=body.collider(part), box=collider.halfExtents();
        state.thin=Math.min(state.thin,box?Math.min(box.x,box.y,box.z):Math.min(collider.radius(),collider.halfHeight()??Infinity));
      }
      this.#swept.set(body,state);
    }
    if(state.thin===Infinity)return;
    const v=body.linvel(this.#velocity), fast=Math.sqrt(v.x*v.x+v.y*v.y+v.z*v.z)*STEP>state.thin/2;
    if(fast===state.on&&!(fast&&written))return;
    if(fast!==state.on){state.on=fast;body.setSoftCcdPrediction(fast?SWEEP_DISTANCE:0);}
    // Rapier sweeps the bounds of a body along the velocity it had at the end
    // of its last step. One that has just become fast, or whose velocity was
    // just written, has them recomputed now: rewriting the place of a
    // collider on its body does it, and the place itself does not change.
    if(fast)for(let part=0;part<body.numColliders();part++){
      const collider=body.collider(part);
      collider.setTranslationWrtParent(collider.translationWrtParent());
    }
  }
  // Set the linear velocity of a dynamic body, refused beyond the limit that
  // Rapier would otherwise apply in silence at the next step.
  setRigidVelocity(id,velocity){
    const body=this.props.get(id)?.body;
    if(!body?.isDynamic())throw new TypeError('Unknown or non-dynamic body: '+id);
    const [x,y,z]=validateLinearVelocity(velocity);
    body.setLinvel({x,y,z},true);
    // A sleeping body woken here joins the awake ones only at the next step.
    this.#sweep(body,true);
  }
  #rejectConvexJoint(a,b){
    if(this.props.get(a)?.kind==='convexHull'||this.props.get(b)?.kind==='convexHull')
      throw new TypeError('Fixed convex hull shape does not support joints');
  }
  addSphericalJoint(a,b,anchorA,anchorB){
    this.#rejectConvexJoint(a,b);
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    const vec=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(n=>Number.isFinite(n)&&Math.abs(n)<=100);
    if(!first||!second||a===b||!vec(anchorA)||!vec(anchorB))throw new TypeError('Invalid spherical joint');
    const point=([x,y,z])=>({x,y,z});
    return this.world.createImpulseJoint(this.R.JointData.spherical(point(anchorA),point(anchorB)),first,second,true);
  }
  addRevoluteJoint(a,b,anchorA,anchorB,axisA,axisB,limits){
    this.#rejectConvexJoint(a,b);
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first||!second||a===b||(!first.isDynamic()&&!second.isDynamic()))throw new TypeError('Invalid revolute joint endpoints');
    const pose=body=>{
      const position=xyz(body.translation()), {x,y,z,w}=body.rotation();
      return {position,rotation:[x,y,z,w]};
    };
    const [u,v]=validateRevoluteJoint(anchorA,anchorB,axisA,axisB,pose(first),pose(second));
    if(limits!==undefined)validateRevoluteLimits(limits);
    const joint=this.world.createImpulseJoint(
      this.R.JointData.revoluteWithAxes(point(anchorA),point(anchorB),point(u),point(v)),first,second,true);
    // Stops are solver constraints about the shared axis; zero is the assembly.
    if(limits!==undefined)joint.setLimits(limits[0],limits[1]);
    return joint;
  }
  addPrismaticJoint(a,b,anchorA,anchorB,axis,limits){
    this.#rejectConvexJoint(a,b);
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first?.isFixed()||!second?.isDynamic())throw new TypeError('Invalid prismatic joint endpoints');
    const pose=body=>{
      const position=xyz(body.translation()), {x,y,z,w}=body.rotation();
      return {position,rotation:[x,y,z,w]};
    };
    const u=validatePrismaticJoint(anchorA,anchorB,axis,limits,pose(first),pose(second));
    const joint=this.R.JointData.prismatic(point(anchorA),point(anchorB),point(u));
    joint.limitsEnabled=true;
    joint.limits=[...limits];
    return this.world.createImpulseJoint(joint,first,second,true);
  }
  getRigidPose(id) {
    const body=this.props.get(id)?.body;
    if(!body)return undefined;
    const {x,y,z}=body.translation(), q=body.rotation();
    return {position:[x,y,z],rotation:[q.x,q.y,q.z,q.w]};
  }
  // Fill the broad phase without advancing time, so that the first movement
  // collides. Call before setting any kinematic target for the coming step.
  refreshQueries(){
    if(!this.queriesStale)return;
    const dt=this.world.timestep;
    this.world.timestep=0;
    try{
      this.#advance(this.tickCount);
      // Measured on the pinned backend: the first step of no duration taken
      // after a timed one leaves scene queries finding nothing (rays, sweeps
      // and the character controller all miss) until the next step. A second
      // one restores them and changes no body. Before any timed step one is
      // enough, and is kept so that first ticks are unchanged.
      if(this.tickCount>0)this.#advance(this.tickCount);
    }
    finally{this.world.timestep=dt;}
    this.#unswept=true;
    this.queriesStale=false;
  }
  removeProp(id){
    const body=this.props.get(id)?.body;
    if(!body)return undefined;
    const {x,y,z}=body.translation();
    for(let part=0;part<body.numColliders();part++)this.#forget(body.collider(part).handle);
    this.world.removeRigidBody(body);
    this.props.delete(id);
    return [x,y,z];
  }
  step(){this.queriesStale=false;
    this.#sweepFastBodies();
    this.#advance(this.tickCount+1);this.tickCount++;
    const removed=[];
    for(const [id,item] of this.props){
      const p=item.body.translation();
      const reason=p.y<-4&&p.y<this.groundHeight(p.x,p.z)-4?'below-world':
        Math.hypot(p.x,p.z)>this.radius+6?'outside-world':null;
      if(reason){
        removed.push({id,reason,position:this.removeProp(id)});
      }
    }
    return removed;
  }
  addActor(...args){return this.addPet(...args)}
  attachActorAtFeet(...args){return this.attachPetAtFeet(...args)}
  resizeActor(...args){return this.resizePet(...args)}
  getPosition(id){const o=this.pets.get(id);return o?.body.translation()||{x:0,y:.94,z:0}}
  distance(id,point){const p=this.getPosition(id);return Math.hypot(p.x-point.x,p.z-point.z)}
  syncPropMeshes(map){for(const [id,item] of this.props){let m=map.get(id);if(!m)continue;let p=item.body.translation(),q=item.body.rotation();m.position.set(p.x,p.y,p.z);m.quaternion.set(q.x,q.y,q.z,q.w)}}
  dispose(){this.#queue?.free();this.world.free()}
}
