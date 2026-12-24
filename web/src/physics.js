import {ACTOR_SKIN,isSupported,resolveActorMotion} from './actor-motion.js';
import {watchAgain} from './unwatched.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {DYNAMIC_POSITION_LIMIT,LINEAR_VELOCITY_LIMIT,STATIC_POSITION_LIMIT,hasFields,isRotation,point,rotate,tupleIn,unitRotation,validateCollisionGroups,validateLinearVelocity,
  validatePrismaticJoint,validateRevoluteJoint,validateRevoluteLimits,validateAngularVelocity,validateRigidShape,validateSphericalJoint,xyz} from './rigid-admission.js';
import {assertPhysicsCheckpointProducer, bindCheckpoint, capturePhysics, readPhysicsCheckpoint} from './physics-checkpoint.js';
import {CHECKPOINT_RAPIER_VERSION} from './checkpoint-producer-generated.js';
import {createCylinderHold} from './cylinder-hold.js';
import {createHeightFields} from './height-fields.js';
import {MAX_APRON,reachOf} from './surfaces.js';

watchAgain();

// The admission of plain data lives apart from the backend; it is named here
// for the hosts that import it from this module.
export {DYNAMIC_POSITION_LIMIT,LINEAR_VELOCITY_LIMIT,STATIC_POSITION_LIMIT,validateCollisionGroups,validateLinearVelocity,validatePrismaticJoint,
  validateRevoluteJoint,validateRevoluteLimits,validateRigidShape,validateSphericalJoint};
// One step, in seconds, and how far a fast body is swept ahead along its
// velocity: a step at LINEAR_VELOCITY_LIMIT is 6.67 m.
const STEP=1/60, SWEEP_DISTANCE=7;
// Contact events kept between two drains; further ones are counted, not kept.
export const CONTACT_EVENT_LIMIT=1024;
// Rapier's own prediction distance: a point nearer than this, in metres, is a contact for the solver.
const CONTACT_REACH=.002;
// The points of a manifold between two convex shapes that the solver worked
// with, by index. It takes those near enough, or closing fast enough, and at
// most four of them; a point it leaves out goes on showing the impulse of the
// last step that used it, and the backend's own total counts that impulse.
// Its list tells distances only. They name the points, except when the same
// corner is there twice: its choice is then made again from the same numbers,
// in single precision as it was (rapier3d, geometry/manifold_reduction.rs).
const f32=Math.fround, minus32=(a,b)=>a.map((v,i)=>f32(v-b[i])), dot32=(a,b)=>f32(f32(f32(a[0]*b[0])+f32(a[1]*b[1]))+f32(a[2]*b[2]));
const cross32=(a,b)=>[f32(f32(a[1]*b[2])-f32(b[1]*a[2])),f32(f32(a[2]*b[0])-f32(b[2]*a[0])),f32(f32(a[0]*b[1])-f32(b[0]*a[1]))];
function fourOf(list,distances,points,normal){
  let first=list[0], second=-1, furthest=-Infinity;
  for(const i of list)if(distances[i]<distances[first])first=i;
  for(const i of list){
    if(i===first)continue;
    const from=minus32(points[i],points[first]), distance=dot32(from,from);
    if(distance>furthest){furthest=distance;second=i;}
  }
  if(points[second].every((v,k)=>v===points[first][k]))return [first];
  const tangent=cross32(minus32(points[second],points[first]),normal);
  let least=-1, most=-1, low=Infinity, high=-Infinity;
  for(const i of list){
    if(i===first||i===second)continue;
    const along=dot32(minus32(points[i],points[first]),tangent);
    if(along<low){low=along;least=i;}
    if(along>high){high=along;most=i;}
  }
  return [...new Set([first,second,least,most])];
}
function solvedPoints(manifold,distances,points){
  const used=Array.from({length:manifold.numSolverContacts()},(_,j)=>manifold.solverContactDist(j));
  const every=distances.map((_,i)=>i), named=every.filter(i=>used.includes(distances[i]));
  if(named.length===used.length)return named;
  const told=list=>list.map(i=>distances[i]).sort((a,b)=>a-b).join(), wanted=[...used].sort((a,b)=>a-b).join();
  for(const reach of [...new Set(distances)].filter(d=>d>=Math.max(...used)).sort((a,b)=>a-b)){
    const list=every.filter(i=>distances[i]<=reach), chosen=list.length>4?fourOf(list,distances,points,xyz(manifold.localNormal1())):list;
    const kept=chosen.filter(i=>used.includes(distances[i]));
    if(told(kept)===wanted)return kept;
  }
  return named.slice(0,used.length);
}
// The patches the solver makes of the triangles under a shape: normals within
// about 5°, points told apart beyond half a millimetre, the deepest kept
// (rapier3d, geometry/contact_clustering.rs).
function gather(patches,normal,distances,points){
  let patch=patches.find(({normal:n})=>n[0]*normal[0]+n[1]*normal[1]+n[2]*normal[2]>=.996);
  if(!patch)patches.push(patch={normal,points:[]});
  points.forEach((at,i)=>{
    const seen=patch.points.find(point=>(point.at[0]-at[0])**2+(point.at[1]-at[1])**2+(point.at[2]-at[2])**2<(CONTACT_REACH/4)**2);
    if(!seen)patch.points.push({at,distance:distances[i]});
    else if(distances[i]<seen.distance){seen.at=at;seen.distance=distances[i];}
  });
}
const near=(a,b,limit)=>Math.abs(a[0]-b[0])<limit&&Math.abs(a[1]-b[1])<limit&&Math.abs(a[2]-b[2])<limit;

// A sheet of triangles holds things off on the side from which they run counter-clockwise. The two flags keep what
// slides over it from catching on its inner edges: the first in the contacts, the second in the backend's own sweep of
// fast bodies, which otherwise stops them there for the rest of a step (docs/physics-velocity-limit.md).
const sheet=(R,vertices,triangles)=>R.ColliderDesc.trimesh(vertices,triangles,R.TriMeshFlags.FIX_INTERNAL_EDGES|R.TriMeshFlags.ORIENTED);
// Over the apron of a tile too: it is part of the collider, and of nothing else.
function heightField(R,heights,cells,size,apron=0){
  const [nx,nz]=cells.map(n=>n+2*apron);
  return R.ColliderDesc.heightfield(nz,nx,heights,{x:size[0]*nx/cells[0],y:1,z:size[1]*nz/cells[1]},R.HeightFieldFlags.FIX_INTERNAL_EDGES);
}
function primitiveCollider(R,shape){
  if(shape.kind==='mesh')return sheet(R,shape.vertices,shape.triangles);
  if(shape.kind==='heights')return heightField(R,shape.whole??shape.heights,shape.cells,shape.size,shape.apron);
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
// metres above `origin[1]`. With `apron: n` they go on for n more cells on every
// side, the first of its neighbours: they tell how the ground goes on, and are
// no part of the tile. Validated whole before any Rapier object exists.
const MAX_TILE_CELLS=256, MAX_TILE_HEIGHT=1e6;
export function validateTerrainTile(spec){
  if(!hasFields(spec,['heights','cells','size','origin','apron','heightOrder','friction','collisionGroups']))
    throw new TypeError('Invalid terrain tile: expected {heights, cells, size, origin?, apron?, heightOrder?, friction?, collisionGroups?}');
  const {heights,cells,size,origin=[0,0,0],apron=0,heightOrder='column-major',friction=.95,collisionGroups}=spec;
  if(!Number.isInteger(cells)||cells<1||cells>MAX_TILE_CELLS)
    throw new RangeError('terrain tile `cells` must be an integer in 1..=256');
  if(!tupleIn([size],1,.001,MAX_TILE_HEIGHT))throw new RangeError('terrain tile `size` must be in 0.001..=1000000 metres');
  if(!tupleIn(origin,3,-STATIC_POSITION_LIMIT,STATIC_POSITION_LIMIT)||origin[0]+size>STATIC_POSITION_LIMIT||origin[2]+size>STATIC_POSITION_LIMIT)
    throw new RangeError('terrain tile `origin` must be [x, y, z] with the whole tile within ±'+STATIC_POSITION_LIMIT+' metres');
  if(heightOrder!=='column-major'&&heightOrder!=='row-major')
    throw new RangeError('terrain tile `heightOrder` must be "column-major" or "row-major"');
  if(!tupleIn([friction],1,0,1))throw new RangeError('terrain tile `friction` must be in 0..=1');
  if(!Number.isInteger(apron)||apron<0||apron>MAX_APRON)throw new RangeError('terrain tile `apron` must be an integer in 0..='+MAX_APRON);
  const side=cells+1+2*apron;
  if(!(heights instanceof Float32Array)||heights.length!==side*side)
    throw new TypeError('terrain tile `heights` must be a Float32Array of (cells + 1)² values'+(apron?', and '+apron+' more on every side':''));
  for(let n=0;n<heights.length;n++)
    if(!(Math.abs(heights[n])<=MAX_TILE_HEIGHT))throw new RangeError('terrain tile `heights` must be finite and within ±1000000 metres');
  // Rapier reads a column-major matrix: index i × side + j for the sample i
  // steps along +x and j along +z. Row-major input is transposed into a copy.
  let matrix=heights;
  if(heightOrder==='row-major'){
    matrix=new Float32Array(heights.length);
    for(let j=0;j<side;j++)for(let i=0;i<side;i++)matrix[i*side+j]=heights[j*side+i];
  }
  return {matrix,cells,size,origin,apron,friction,groups:validateCollisionGroups(collisionGroups)};
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const zero = () => 0;
// A collider put where it already is on its body: the backend looks at it again.
const resettle = collider => collider.setTranslationWrtParent(collider.translationWrtParent());
// The answers of a host that has nothing to say about a pair: it is solved.
const UNASKED = {filterContactPair:()=>RAPIER.SolverFlags.COMPUTE_IMPULSE,filterIntersectionPair:()=>true};

// How far the frame of a world may be put from where it began, in whole metres
// that single precision holds exactly (docs/world-origin.md).
export const ORIGIN_LIMIT = 10_000_000;
export const isOrigin = v => Array.isArray(v) && v.length === 3 && Array.from(v).every(n => Number.isInteger(n) && Math.abs(n) <= ORIGIN_LIMIT);

// Rapier's shape cast drifts into large convex faces: a capsule moved by its
// character controller, as movePet does, sinks through a cuboid floor. Static
// boxes wider than this are closed triangle meshes instead (outward winding,
// same size and thickness). Each face has a second rectangle inside it, ten
// centimetres from its edges: all around the triangles of that one the face goes
// on flat, so whatever direction the backend finds between them and a solid that
// just touches them, the contact it makes has the normal of the face.
const LARGE_HALF_EXTENT = 3, RIM = .1;
const BOX_FACES = [[0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3],[0,2,3,1],[4,5,7,6]];
function staticBox(R, extents) {
  if (Math.max(...extents) <= LARGE_HALF_EXTENT) return R.ColliderDesc.cuboid(...extents);
  const corner = i => extents.map((v,k) => i>>k&1?v:-v), inner = extents.map(v => v-Math.min(RIM,v/4));
  const vertices = Array.from({length:8},(_,i)=>corner(i)), triangles = [];
  BOX_FACES.forEach((face,at) => {
    const across = at>>1, from = vertices.length;
    for (const i of face) vertices.push(corner(i).map((v,k) => k===across?v:Math.sign(v)*inner[k]));
    triangles.push(from,from+1,from+2, from,from+2,from+3);
    face.forEach((i,k) => { const next=(k+1)%4; triangles.push(i,face[next],from+next, i,from+next,from+k); });
  });
  return sheet(R, Float32Array.from(vertices.flat()), Uint32Array.from(triangles));
}

// The ground of a world that names none: its top is at y = 0.
export const FLAT_GROUND=Object.freeze({kind:'box',halfExtents:Object.freeze([12,.25,12])});

function assertRapierVersion() {
  const actual=RAPIER.version();
  if(actual!==CHECKPOINT_RAPIER_VERSION)
    throw new Error('Physics checkpoint requires Rapier '+CHECKPOINT_RAPIER_VERSION+'; loaded '+actual);
}

// What a saved state is read into is given back as soon as a world is made of it: two kilobytes, each time that a client goes back
// to correct what it foresaw. Rapier's own `restoreSnapshot` leaves them to the garbage collector.
function restored(bytes){
  const pipeline=new RAPIER.SerializationPipeline();
  try{
    const raw=pipeline.raw.deserializeAll(bytes);
    if(!raw)throw new TypeError('Damaged physics checkpoint: its bytes cannot be read');
    try{return RAPIER.World.fromRaw(raw);}finally{raw.free();}
  }finally{pipeline.free();}
}

/** Another size for the box of a collider. Rapier's own `setHalfExtents` never gives back the vector that it is handed. */
export function resizeBox(collider,halfExtents){
  const raw=RAPIER.VectorOps.intoRaw(halfExtents);
  try{collider.colliderSet.raw.coSetHalfExtents(collider.handle,raw);}finally{raw.free();}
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
  // The cylinders held against sheets of triangles, the borders of height
  // fields laid side by side, and a queue for the backend, which takes no
  // hook without one.
  #cylinders;
  #fields;
  #bare=null;
  #hooks={filterContactPair:(first,second)=>this.#fields.leaves(first,second)?null:(this.#cylinders.hooks??UNASKED).filterContactPair(first,second),filterIntersectionPair:()=>true};
  // What the solver did with each contact of the last step, for a host that asks.
  #account=null;
  // Whether the backend still holds the contacts of the last step: a birth or
  // a departure after the solver has run moves it on.
  contactsCurrent=false;
  // Where the frame of this world stands in the host's own: every position it
  // takes or tells is from there (docs/world-origin.md). Changed by `rebase`.
  origin=Object.freeze([0,0,0]);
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
    waterAt=()=>null, minElevation=-Infinity, maxElevation=Infinity, belowWorld=-4,
  }={}, checkpoint, migration) {
    if (typeof groundHeight !== 'function' || typeof waterAt !== 'function' || !(radius > 0) || !Number.isFinite(belowWorld) ||
        ![gravity?.x, gravity?.y, gravity?.z].every(Number.isFinite) || !(minElevation<=maxElevation)) {
      throw new TypeError('Invalid world configuration');
    }
    this.groundHeight=groundHeight;
    this.waterAt=waterAt;
    this.radius=radius;
    this.belowWorld=belowWorld;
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
      readPhysicsCheckpoint(checkpoint);
      this.world=restored(checkpoint.bytes);
    }else this.world=new RAPIER.World(gravity);
    this.#fields=createHeightFields(this.world,RAPIER);
    this.#cylinders=createCylinderHold(this.world,RAPIER,this.#fields);
    try {
      if (checkpoint) bindCheckpoint(this, checkpoint);
      else {
        this.world.timestep = STEP;
        const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        let floor;
        if (!terrain) floor = staticBox(RAPIER,FLAT_GROUND.halfExtents).setTranslation(0,-FLAT_GROUND.halfExtents[1],0);
        else floor = sheet(RAPIER,terrain.vertices,terrain.triangles);
        this.floorCollider = this.world.createCollider(floor.setFriction(.95),ground);
      }
      this.controller = this.world.createCharacterController(ACTOR_SKIN);
      this.controller.setMaxSlopeClimbAngle(Math.PI/3);
      // Rapier adds its offset to both: 0.275 m up, 0.135 m in.
      this.controller.enableAutostep(.265,.125,true);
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

  /**
   * Put the frame elsewhere, between two steps: everything the backend holds
   * moves by the difference, and nothing else changes. What sleeps goes on
   * sleeping, velocities and joints are as they were. `placeOf(id)` tells where
   * a body stands in the host's own frame, for those the host knows better than
   * single precision does. True when the frame did move. Call it before setting
   * any kinematic target for the coming step, as refreshQueries().
   */
  rebase(origin,placeOf=()=>undefined){
    if(!isOrigin(origin))throw new RangeError('The origin of a world is three whole numbers of metres within ±'+ORIGIN_LIMIT);
    const by=origin.map((v,k)=>v-this.origin[k]);
    if(by.every(v=>v===0))return false;
    // The account of the last step is told where its points are now.
    this.holdContacts();
    for(const {points} of this.#account?.held??[])for(const contact of points)contact.position=contact.position.map((v,k)=>v-by[k]);
    const known=new Map(), asleep=[];
    for(const [id,{body}] of this.props){const place=placeOf(id);if(place)known.set(body.handle,place);}
    this.world.forEachRigidBody(body=>{
      if(body.isSleeping())asleep.push(body);
      const place=known.get(body.handle), at=xyz(body.translation());
      body.setTranslation(point(place?place.map((v,k)=>v-origin[k]):at.map((v,k)=>v-by[k])),false);
      // Of two solids that hardly moved, one past the other, the backend keeps the contacts it had, and with them the
      // place in the world of those on what does not move: a collider put again on its body has them found anew.
      if(body.isDynamic())for(let part=0;part<body.numColliders();part++)resettle(body.collider(part));
    });
    for(const tile of this.terrainTiles.values()){
      tile.origin=tile.origin.map((v,k)=>v-by[k]);
      tile.collider.setTranslation({x:tile.origin[0]+tile.size/2,y:tile.origin[1],z:tile.origin[2]+tile.size/2});
    }
    this.origin=Object.freeze([...origin]);
    this.queriesStale=true;
    this.refreshQueries();
    // The backend wakes what it sees moved, and all that touches it.
    for(const body of asleep)body.sleep();
    return true;
  }
  // The host's own rules are told in its own frame.
  #ground(x,z){const [a,b,c]=this.origin;return this.groundHeight(x+a,z+c)-b;}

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
    // A checkpoint says which fields have an apron: the backend knows none.
    const aprons=new Map([...this.props.values()].filter(({apron})=>apron).map(({body,apron})=>[body.collider(0).handle,apron]));
    for(const {collider,apron} of this.terrainTiles.values())if(apron)aprons.set(collider.handle,apron);
    this.world.forEachCollider(collider=>this.#note(collider,aprons.get(collider.handle)));
    this.#refs.set(this.floorCollider.handle,{ref:{kind:'floor'}});
    for(const [id,pet] of this.pets)this.#refs.set(pet.collider.handle,{ref:{kind:'actor',id}});
    for(const [id,item] of this.props)this.#indexBody(id,item.body);
    for(const [id,tile] of this.terrainTiles)this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});
  }
  #note(collider,apron){this.#fields.note(collider,apron);this.#cylinders.note(collider);}
  #indexBody(id,body){
    for(let part=0;part<body.numColliders();part++){
      const collider=body.collider(part);
      this.#note(collider,this.props.get(id).apron);
      this.#refs.set(collider.handle,{ref:{kind:'body',id,part}});
      if(collider.activeEvents()&this.R.ActiveEvents.COLLISION_EVENTS)this.#queue??=new this.R.EventQueue(true);
    }
  }
  // A removed collider still ends its contacts at the next step: keep its
  // reference until those events have been read.
  #forget(handle){
    this.#cylinders.forget(handle);this.#fields.forget(handle);
    if(this.#queue)this.#departed.push(handle);
    else this.#refs.delete(handle);
  }
  #advance(tick){
    const lasts=this.world.timestep>0;
    this.contactsCurrent=lasts;
    const hooks=!lasts?undefined:this.#fields.refuses?this.#hooks:this.#cylinders.hooks;
    if(!this.#queue){this.world.step(hooks&&(this.#bare??=new this.R.EventQueue(true)),hooks);return;}
    // With a queue the backend asks its host as soon as a collider says so, a cylinder at rest included.
    this.world.step(this.#queue,hooks??UNASKED);
    const raw=[]; let begins=false;
    this.#queue.drainCollisionEvents((first,second,started)=>{
      begins||=started;
      raw.push(first<second?[first,second,started]:[second,first,started]);
    });
    // The force of the step, read only when a contact began during it or when
    // the account of the contacts is kept.
    let forces=null;
    const account=lasts?this.#account:null;
    if(begins||account){
      const rows=[];
      forces=new Map();
      this.#queue.drainContactForceEvents(event=>{
        const first=event.collider1(), second=event.collider2();
        if(begins)forces.set(first<second?first+':'+second:second+':'+first,event.totalForceMagnitude());
        if(account)rows.push([first,second,event.totalForce()]);
      });
      if(account){account.rows=rows;account.held=null;account.solved=true;}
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

  // Keep the account of the contacts from now on. Every dynamic body then
  // reports the force of each pair it is in: the backend tells impulses point
  // by point for a pair of convex shapes only. `solved`: this world comes from
  // a checkpoint whose backend still held the contacts of its last step.
  keepContacts(solved=false){
    this.#queue??=new this.R.EventQueue(true);
    this.#account={solved,rows:null,held:null};
    for(const {body} of this.props.values())this.#tellForces(body);
  }
  #tellForces(body){
    if(!body.isDynamic())return;
    for(let part=0;part<body.numColliders();part++){
      const collider=body.collider(part);
      collider.setActiveEvents(collider.activeEvents()|this.R.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(0);
    }
  }
  // Read them now if a birth or a departure is about to move the backend on.
  holdContacts(){
    if(this.#account?.solved)this.#account.held??=this.#readContacts();
  }
  // Null when the account is not kept or when nothing is known of the last step.
  contacts(){
    if(!this.#account)throw new TypeError('The contacts of this world are not kept');
    return this.#account.solved?this.#account.held??this.#readContacts():null;
  }
  // One row per pair of colliders that the solver had to consider: what it
  // applied to the second, and the points where they meet, on the first.
  #readContacts(){
    const {rows}=this.#account, sums=new Map(), done=new Map(), out=[];
    const note=(map,a,b,value)=>{let inner=map.get(a);if(!inner)map.set(a,inner=new Map());inner.set(b,value);};
    const find=(map,a,b)=>map.get(a)?.get(b);
    for(const [first,second,force] of rows??[])note(sums,first,second,force);
    const other={kind:'other'}, dt=this.world.timestep;
    for(const {body} of this.props.values()){
      if(!body.isDynamic())continue;
      for(let part=0;part<body.numColliders();part++){
        const own=body.collider(part);
        this.world.contactPairsWith(own,met=>{
          if(find(done,own.handle,met.handle)||find(done,met.handle,own.handle))return;
          note(done,own.handle,met.handle,true);
          const row=this.#readPair(own,met,find(sums,own.handle,met.handle),find(sums,met.handle,own.handle),dt);
          if(row)out.push({a:this.#refs.get(own.handle)?.ref??other,b:this.#refs.get(met.handle)?.ref??other,...row});
        });
      }
    }
    return out;
  }
  #readPair(own,met,force,back,dt){
    const mine=own.parent(), its=met.parent(), asleep=mine.isSleeping()&&(its?.isDynamic()!==true||its.isSleeping());
    const at=xyz(own.translation()), spin=own.rotation(), q=[spin.x,spin.y,spin.z,spin.w];
    const there=xyz(met.translation()), turn=met.rotation(), p=[turn.x,turn.y,turn.z,turn.w];
    const points=[], sum=[0,0,0], patches=[];
    let nearest=null, mesh=false;
    this.world.contactPair(own,met,(manifold,flipped)=>{
      const count=manifold.numContacts();
      if(!count)return;
      const distances=[], firsts=[];
      for(let i=0;i<count;i++){distances.push(manifold.contactDist(i));firsts.push(xyz(manifold.localContactPoint1(i)));}
      const n=manifold.normal(), sign=flipped?-1:1, normal=[n.x*sign,n.y*sign,n.z*sign];
      // Between two convex shapes the solver's impulses are told point by point. Against a mesh or a height
      // field there is one manifold per triangle, which the solver merges into patches it tells nothing of.
      const each=manifold.numSolverContacts()>0;
      if(!each){mesh=true;gather(patches,xyz(manifold.localNormal1()),distances,firsts);}
      for(const i of each?solvedPoints(manifold,distances,firsts):distances.keys()){
        const second=xyz(manifold.localContactPoint2(i)), [here,far]=flipped?[second,firsts[i]]:[firsts[i],second];
        const position=rotate(here,q).map((v,k)=>v+at[k]), facing=rotate(far,p).map((v,k)=>v+there[k]);
        // The two points where the backend left them, carried to the committed poses.
        const distance=normal.reduce((total,v,k)=>total+v*(facing[k]-position[k]),0), impulse=each&&!asleep?manifold.contactImpulse(i):0;
        const point={position,normal,distance,...(each?{impulse}:{})};
        for(let k=0;k<3;k++)sum[k]+=normal[k]*impulse;
        if(!nearest||distance<nearest.distance)nearest=point;
        if(distance>CONTACT_REACH&&!(impulse>0))continue;
        // Two equal faces tell each corner once for either, and neighbouring triangles the one they share.
        const twin=points.find(seen=>near(seen.position,position,1e-4)&&near(seen.normal,normal,1e-3));
        if(!twin)points.push(point);
        else if(each)twin.impulse+=impulse;
      }
    });
    if(!nearest)return null;
    let impulse=sum, exact=true;
    if(mesh&&!asleep){
      if(!this.#account.rows){impulse=null;exact=false;}
      else{
        impulse=force?[force.x*dt,force.y*dt,force.z*dt]:back?[-back.x*dt,-back.y*dt,-back.z*dt]:[0,0,0];
        // The total counts every point of a patch, the ones left out this time with what they had received before.
        exact=impulse.every(v=>v===0)||patches.every(({points:list})=>list.length<=4&&list.every(point=>point.distance<CONTACT_REACH));
      }
    }
    // Ahead of a fast body the solver acts before anything is near: its nearest point is told.
    if(!points.length&&impulse?.some(value=>value!==0))points.push(nearest);
    return points.length?{asleep,impulse,exact,points}:null;
  }

  /** Where a ray meets one collider: how far along `direction`, and the way the solid faces there. From inside a solid, where it leaves. */
  rayAt(collider,origin,direction,most){
    if(this.#fields.has(collider.handle))return this.#fields.ray(collider.handle,origin,direction,most);
    const hit=collider.castRayAndGetNormal(new this.R.Ray(point(origin),point(direction)),most,false);
    return hit&&{collider,distance:hit.timeOfImpact,normal:xyz(hit.normal)};
  }
  /** What a ray meets first, but for sensors, for the collider or the body given, and for what `skips` says. */
  firstOnRay(origin,direction,most,{collider:own,body,solid=false,skips}={}){
    const fields=this.#fields.size>0, leaves=fields||skips?collider=>!this.#fields.has(collider.handle)&&!skips?.(collider):undefined;
    const hit=this.world.castRayAndGetNormal(new this.R.Ray(point(origin),point(direction)),most,solid,this.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,own,body,leaves);
    const met=hit&&{collider:hit.collider,distance:hit.timeOfImpact,normal:xyz(hit.normal)};
    if(!fields)return met;
    const ground=this.#fields.firstOnRay(origin,direction,met?.distance??most,skips);
    return ground&&!(ground.distance>=met?.distance)?ground:met;
  }

  footContact=(id,x,z,sole=0)=>{
    const pet=this.pets.get(id),base=pet?pet.body.translation().y-pet.height:this.#ground(x,z);
    const y=base+Math.max(.5,sole+.26),length=y-base+.78;
    const hit=this.firstOnRay([x,y,z],[0,-1,0],length,{collider:pet?.collider});
    if(!hit||hit.normal[1]<.50)return null;
    const height=y-hit.distance,body=hit.collider.parent();
    return {height,relative:height-base,normal:point(hit.normal),body:body&&!body.isFixed()?body:null};
  }
  footSurface=(id,x,z,sole)=>{
    const hit=this.footContact(id,x,z,sole);
    return hit?hit.relative:null;
  }
  // Terrain is the creation-time floor and every tile added since.
  isTerrain=collider=>collider.handle===this.floorCollider.handle||this.terrainHandles.has(collider.handle);
  /** The actor a collider belongs to, if it is one's capsule. */
  petOf(collider){const ref=this.#refs.get(collider.handle)?.ref;return ref?.kind==='actor'?this.pets.get(ref.id):undefined;}
  get terrainTileCount(){return this.terrainTiles.size}
  hasTerrainTile(id){return this.terrainTiles.has(id)}
  #terrainCollider(spec){
    const {matrix,cells,size,origin,apron,friction,groups}=validateTerrainTile(spec);
    const desc=heightField(this.R,matrix,[cells,cells],[size,size],apron)
      .setTranslation(origin[0]+size/2,origin[1],origin[2]+size/2).setFriction(friction);
    if(groups!==undefined)desc.setCollisionGroups(groups);
    // Fixed and bodiless: a tile never moves; replace it to change it.
    return {collider:this.world.createCollider(desc),cells,size,origin:[...origin],...(apron?{apron}:{})};
  }
  // Static height-field terrain that can come and go after creation, keyed by
  // a host ID. Rays, sweeps and the character controller see the change at
  // the next refreshQueries(), advanceFrame() or step().
  addTerrainTile(id,spec){
    if(!['string','number'].includes(typeof id)||this.terrainTiles.has(id))throw new TypeError('Invalid or duplicate terrain tile ID');
    const tile=this.#terrainCollider(spec);
    this.terrainTiles.set(id,tile);this.terrainHandles.add(tile.collider.handle);
    this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});this.#note(tile.collider,tile.apron);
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
    this.#refs.set(tile.collider.handle,{ref:{kind:'terrain',id}});this.#note(tile.collider,tile.apron);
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
  addObstacle(id,x,y,z,w,h,d){const rb=this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x,y,z));this.#cylinders.note(this.world.createCollider(staticBox(this.R,[w,h,d]),rb));this.queriesStale=true;return rb}
  addPet(id,x,z,radius=.72,elevation=0){
    const [ox,oy,oz]=this.origin, highWater=elevation>this.maxElevation?this.waterAt(x+ox,z+oz):null;
    const ceiling=highWater?Math.max(this.maxElevation,highWater.surface-oy-this.#ground(x,z)):this.maxElevation;
    const spawnHeight=clamp(Number.isFinite(elevation)?elevation:0,this.minElevation,ceiling);
    return this.attachPetAtFeet(id,x,this.#ground(x,z)+spawnHeight,z,radius);
  }
  attachPetAtFeet(id,x,y,z,radius,halfHeight=.2){
    if(this.pets.has(id))throw new RangeError('Duplicate actor ID');
    if(![x,y,z,radius,halfHeight].every(Number.isFinite)||radius<=0||halfHeight<0)throw new RangeError('Invalid actor place or size');
    const height=(.02+halfHeight)+radius;
    const body=this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x,y+height,z));
    const collider=this.world.createCollider(this.R.ColliderDesc.capsule(halfHeight,radius).setFriction(.9),body);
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
  addCylinder(x,z,r,height=3){const rb=this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x,this.#ground(x,z)+height/2,z));this.world.createCollider(this.R.ColliderDesc.cylinder(height/2,r),rb);this.queriesStale=true;return rb}
  // Whether an actor stands: on ground it could climb, no more than 9 mm above
  // its standing height (docs/actor-locomotion.md).
  hasSupport(id,position,support){
    const pet=this.pets.get(id);if(!pet)return false;
    const filter=typeof support==='function'?support:support?collider=>collider.handle===support.handle:undefined;
    return isSupported(this,pet,position||pet.body.translation(),filter);
  }
  obstacleHeight(id,dx,dz){
    const pet=this.pets.get(id),speed=Math.hypot(dx,dz);
    if(!pet||!speed)return 0;
    const pos=pet.body.translation(),radius=pet.collider.radius(),base=pos.y-pet.height+.02;
    const direction=[dx/speed,0,dz/speed],origin=[pos.x,base+.09,pos.z];
    const hit=this.firstOnRay(origin,direction,radius+.58,{collider:pet.collider});
    if(!hit||hit.normal[1]>=Math.cos(this.controller.maxSlopeClimbAngle()))return 0;
    // Start the second ray just inside the hit face. Its upwards exit is the
    // actual top of this shape, even if a different structure hangs above it.
    const inside=origin.map((v,k)=>v+direction[k]*(hit.distance+.004));
    const rise=this.rayAt(hit.collider,inside,[0,1,0],1e6);
    if(!rise)return 0;
    const support=this.footContact(id,pos.x,pos.z);
    return Math.max(0,inside[1]+rise.distance-(support?.height??base));
  }
  movePet(id,dx,dz,elevation=0,underground=false){
    this.resolvePetMovement(id,dx,dz,{elevation,underground});
  }
  /** Where each actor is: read once for all those that move in one tick, since none is anywhere else before the step. */
  petPlaces(){return Array.from(this.pets,([id,pet])=>({id,pet,at:pet.body.translation()}));}
  movePetDelta(id,dx,dy,dz,{terrainPermeable=false,places}={}){
    return this.resolvePetMovement(id,dx,dz,{dy,underground:terrainPermeable===true,places});
  }
  resolvePetMovement(id,dx,dz,{dy,elevation,underground=false,places=this.petPlaces()}){
    const o=this.pets.get(id);if(!o)return;
    const p=o.body.translation(),[ox,,oz]=this.origin,mag=Math.hypot(p.x+ox+dx,p.z+oz+dz);
    if(mag>this.radius){const m=this.radius/mag;dx=(p.x+ox+dx)*m-ox-p.x;dz=(p.z+oz+dz)*m-oz-p.z}
    // In soft soil only the terrain plane is permeable; rock, trunks and
    // other creatures retain their ordinary collision shapes.
    // Existing overlaps can occur on old saves or a simultaneous realm arrival.
    // Allow only separating motion against those capsules, while keeping every other solid.
    let separating=null;
    for(const {id:otherId,pet:peer,at:q} of places){
      if(id===otherId)continue;
      const x=p.x-q.x,z=p.z-q.z;
      const vertical=Math.max(0,Math.abs(p.y-q.y)-(o.height-o.radius+peer.height-peer.radius-.04)),d2=x*x+z*z+vertical*vertical;
      if(d2>=(o.radius+peer.radius)**2||!((x*dx+z*dz)>0||d2<1e-8&&(dx||dz)))continue;
      (separating??=new Set()).add(peer.collider.handle);
    }
    const terrainFilter=underground||separating?collider=>(!underground||!this.isTerrain(collider))&&!separating?.has(collider.handle):undefined;
    if(dy!==undefined){
      const moved=resolveActorMotion(this,o,dx,dy,dz,terrainFilter);
      o.body.setNextKinematicTranslation(moved.position);
      return moved;
    }
    // The host's own height rule: to the ground it names plus an elevation, by
    // Rapier's controller. Its skin is thinner than the gap an actor stands at,
    // or every tick would start inside the skin and lose part of the walk.
    this.controller.computeColliderMovement(o.collider,{x:dx,y:this.#ground(p.x+dx,p.z+dz)+o.height+elevation-p.y,z:dz},
      this.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,terrainFilter);
    const c=this.controller.computedMovement();
    o.body.setNextKinematicTranslation({x:p.x+c.x,y:p.y+c.y,z:p.z+c.z});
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
    const {position, rotation=[0,0,0,1], velocity:authoredVelocity, spin, fixed=false, kinematic=false, shape,
      density=1, friction=.6, restitution=0, collisionGroups, sensor, contactEvents, canSleep}=spec;
    const velocity=authoredVelocity===undefined?[0,0,0]:authoredVelocity;
    const reach=fixed===true||kinematic===true?STATIC_POSITION_LIMIT:DYNAMIC_POSITION_LIMIT;
    validateLinearVelocity(velocity);
    if(spin!==undefined){validateAngularVelocity(spin);if(fixed||kinematic)throw new TypeError('body `spin` is that of a dynamic body');}
    if(contactEvents!==undefined&&contactEvents!==true)throw new TypeError('body `contactEvents` must be true when present');
    if(canSleep!==undefined&&(canSleep!==false||fixed||kinematic))throw new TypeError('body `canSleep` is false on a dynamic body, or absent');
    if(!tupleIn(position,3,-reach,reach)||!isRotation(rotation)||
       typeof fixed!=='boolean'||typeof kinematic!=='boolean'||(fixed&&kinematic)||
       !tupleIn([density],1,.01,25000)||!tupleIn([friction],1,0,1)||!tupleIn([restitution],1,0,1)){
      throw new TypeError('Invalid body parameters');
    }
    const groups=validateCollisionGroups(collisionGroups);
    if(sensor!==undefined&&(sensor!==true||!fixed||shape?.kind==='compound'))
      throw new TypeError('Sensor requires sensor:true on a fixed primitive body');
    const still=fixed&&!kinematic&&sensor===undefined&&authoredVelocity===undefined, R=this.R;
    // A surface comes read already (surfaces.js): typed arrays, its triangles within their vertices.
    const surface=still&&(shape?.kind==='mesh'||shape?.kind==='heights')&&(shape.vertices??shape.heights) instanceof Float32Array;
    const {parts,radius,kind=shape.kind}=surface?{parts:[{shape}],radius:reachOf(shape)}:validateRigidShape(shape,{fixedConvex:still});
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
    if(!fixed&&!kinematic)desc=(spin===undefined?desc:desc.setAngvel({x:spin[0],y:spin[1],z:spin[2]})).setLinvel(...velocity).setCcdEnabled(true).setCanSleep(canSleep!==false);
    const body=this.world.createRigidBody(desc);
    try{
      for(const collider of colliders)this.world.createCollider(collider,body);
    }catch(error){this.world.removeRigidBody(body);throw error;}
    this.props.set(id,{body,radius,kind,still:fixed,...(surface&&shape.apron?{apron:shape.apron}:{})});
    this.#indexBody(id,body);
    if(this.#account)this.#tellForces(body);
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
    this.#fields.start();
    const sweep=body=>{
      this.#sweep(body,again);
      if(body.isDynamic())this.#fields.watch(body);
      const {cylinders}=this.#swept.get(body);
      if(cylinders)this.#cylinders.watch(cylinders);
    };
    for(const body of this.#fresh.splice(0))if(body.isValid())sweep(body);
    this.world.forEachActiveRigidBody(sweep);
    this.#cylinders.start();
  }
  // `written`: the velocity was just written by the host, or the bounds were
  // recomputed without it.
  #sweep=(body,written=false)=>{
    let state=this.#swept.get(body);
    if(!state){
      // Thinnest half-dimension of its colliders; a restored body says itself
      // whether it was swept.
      state={thin:Infinity,on:body.softCcdPrediction()>0,cylinders:body.isDynamic()?this.#cylinders.take(body):null};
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
    if(fast)for(let part=0;part<body.numColliders();part++)resettle(body.collider(part));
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
  // `poses`: those of the two ends when the caller has already admitted the
  // joint with them. Read back from the backend they are in single precision,
  // and a joint admitted at the edge of a tolerance could then be refused.
  addRevoluteJoint(a,b,anchorA,anchorB,axisA,axisB,limits,poses){
    this.#rejectConvexJoint(a,b);
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first||!second||a===b||(!first.isDynamic()&&!second.isDynamic()))throw new TypeError('Invalid revolute joint endpoints');
    const pose=body=>{
      const position=xyz(body.translation()), {x,y,z,w}=body.rotation();
      return {position,rotation:[x,y,z,w]};
    };
    const [u,v]=validateRevoluteJoint(anchorA,anchorB,axisA,axisB,...(poses??[pose(first),pose(second)]));
    if(limits!==undefined)validateRevoluteLimits(limits);
    const joint=this.world.createImpulseJoint(
      this.R.JointData.revoluteWithAxes(point(anchorA),point(anchorB),point(u),point(v)),first,second,true);
    // Stops are solver constraints about the shared axis; zero is the assembly.
    if(limits!==undefined)joint.setLimits(limits[0],limits[1]);
    return joint;
  }
  addPrismaticJoint(a,b,anchorA,anchorB,axis,limits,poses){
    this.#rejectConvexJoint(a,b);
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first?.isFixed()||!second?.isDynamic())throw new TypeError('Invalid prismatic joint endpoints');
    const pose=body=>{
      const position=xyz(body.translation()), {x,y,z,w}=body.rotation();
      return {position,rotation:[x,y,z,w]};
    };
    const u=validatePrismaticJoint(anchorA,anchorB,axis,limits,...(poses??[pose(first),pose(second)]));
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
  #findsAnything(){
    let found=false;
    this.world.collidersWithAabbIntersectingAabb({x:0,y:0,z:0},{x:1e9,y:1e9,z:1e9},()=>{found=true;return false;});
    return found;
  }
  refreshQueries(){
    if(!this.queriesStale)return;
    const dt=this.world.timestep;
    this.holdContacts();
    this.world.timestep=0;
    try{
      this.#advance(this.tickCount);
      // The first settles what a timed step left under way, the second what the
      // first did. Before any timed step one is enough, and is kept so that
      // first ticks are unchanged.
      if(this.tickCount>0)this.#advance(this.tickCount);
      // Now and then the backend takes its tree of colliders apart to put it in
      // better order, and gives it back in the second half of a step: a step of
      // no duration has none. Until the next one nothing would be found
      // anywhere, not even the ground under an actor. Seen on every eighth step
      // after a few removals; the one after it has nothing to put in order.
      if(!this.#findsAnything())this.#advance(this.tickCount);
    }
    finally{this.world.timestep=dt;}
    this.#fields.moved();
    this.#unswept=true;
    this.queriesStale=false;
  }
  removeProp(id){
    const body=this.props.get(id)?.body;
    if(!body)return undefined;
    const {x,y,z}=body.translation();
    this.holdContacts();this.contactsCurrent=false;
    for(let part=0;part<body.numColliders();part++)this.#forget(body.collider(part).handle);
    this.world.removeRigidBody(body);
    this.props.delete(id);
    return [x,y,z];
  }
  step(){this.queriesStale=false;
    this.#sweepFastBodies();
    this.#advance(this.tickCount+1);this.tickCount++;
    if(this.#cylinders.hold()){this.queriesStale=true;this.refreshQueries();}
    const removed=[], [ox,oy,oz]=this.origin, lowest=this.belowWorld;
    for(const [id,item] of this.props){
      // What is fixed does not fall.
      if(item.still)continue;
      const p=item.body.translation();
      const reason=p.y+oy<lowest&&p.y+oy<this.groundHeight(p.x+ox,p.z+oz)+lowest?'below-world':
        Math.hypot(p.x+ox,p.z+oz)>this.radius+6?'outside-world':null;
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
  dispose(){this.#queue?.free();this.#bare?.free();this.world.free()}
}
