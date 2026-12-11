import {ridersClearOfStep,clearsRiders} from './support-transport.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {assertPhysicsCheckpointProducer, bindCheckpoint, capturePhysics} from './physics-checkpoint.js';
import {CHECKPOINT_RAPIER_VERSION} from './checkpoint-producer-generated.js';

const MAX_COMPOUND_PARTS=16;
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
  throw new TypeError('Invalid body shape: expected box, sphere or capsule');
}

// Validate pure authored data before creating any Rapier objects. All parts
// are attached to a single body and in fixed input order (including on replay).
export function validateRigidShape(shape){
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

// Rapier 0.21 builds a prismatic joint from one local axis shared by both
// bodies and locks their relative rotation, so a slider also needs both bodies
// to start with the same orientation. Returns the unit axis.
export function validatePrismaticJoint(anchorA,anchorB,axis,first,second){
  let unit;
  try{[unit]=validateRevoluteJoint(anchorA,anchorB,axis,axis,first,second);}
  catch(error){throw new TypeError(error.message.replace(/[Rr]evolute/,m=>m[0]==='R'?'Prismatic':'prismatic'));}
  const q=first.rotation, r=second.rotation;
  if(Math.min(l2(q,r),l2(q,r.map(value=>-value)))>1e-4)
    throw new TypeError('Prismatic joint bodies must initially share one orientation');
  return unit;
}

// Optional stops and motor of a hinge or slider, validated before any joint
// exists. Limits and targets are radians for a revolute joint, metres for a
// prismatic one. A motor targets either a velocity or a position.
const JOINT_OPTION_KEYS=['limits','motor','contacts'];
export function validateJointOptions(options){
  if(options===undefined)return {};
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!JOINT_OPTION_KEYS.includes(k)))
    throw new TypeError('Invalid joint options');
  const {limits,motor,contacts=true}=options;
  if(limits!==undefined&&!(tupleIn(limits,2,-1e4,1e4)&&limits[0]<=limits[1]))throw new TypeError('Invalid joint limits');
  if(typeof contacts!=='boolean')throw new TypeError('Invalid joint options');
  if(motor!==undefined){
    if(!motor||typeof motor!=='object'||Array.isArray(motor))throw new TypeError('Invalid joint motor');
    const velocity=motor.velocity!==undefined, position=motor.position!==undefined;
    const keys=velocity?['velocity','damping','maxForce']:['position','stiffness','damping','maxForce'];
    if(velocity===position||Object.keys(motor).some(k=>!keys.includes(k)))
      throw new TypeError('A joint motor targets either a velocity or a position');
    const gain=(value,max)=>Number.isFinite(value)&&value>=0&&value<=max;
    if(!tupleIn([velocity?motor.velocity:motor.position],1,-1e4,1e4)||!gain(motor.damping,1e6)||
       (position&&!gain(motor.stiffness,1e6))||(motor.maxForce!==undefined&&!gain(motor.maxForce,1e9)))
      throw new TypeError('Invalid joint motor');
  }
  return {limits:limits&&[limits[0],limits[1]],motor:motor&&{...motor},contacts};
}

function configureJoint(R,joint,{limits,motor,contacts}){
  if(limits)joint.setLimits(limits[0],limits[1]);
  if(motor){
    // Force based: stiffness and damping keep physical units whatever the mass.
    joint.configureMotorModel(R.MotorModel.ForceBased);
    if(motor.velocity!==undefined)joint.configureMotorVelocity(motor.velocity,motor.damping);
    else joint.configureMotorPosition(motor.position,motor.stiffness,motor.damping);
    if(motor.maxForce!==undefined)joint.setMotorMaxForce(motor.maxForce);
  }
  if(contacts===false)joint.setContactsEnabled(false);
  return joint;
}

function bodyPose(body){
  const position=xyz(body.translation()), {x,y,z,w}=body.rotation();
  return {position,rotation:[x,y,z,w]};
}

function primitiveCollider(R,shape){
  if(shape.kind==='sphere')return R.ColliderDesc.ball(shape.radius);
  if(shape.kind==='box')return R.ColliderDesc.cuboid(...shape.halfExtents);
  return R.ColliderDesc.capsule(shape.halfHeight,shape.radius);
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

export class PhysicsWorld{
  static async create(options){await RAPIER.init();assertRapierVersion();return new PhysicsWorld(options)}
  // Also used by owners of JSON envelopes before copying encoded bytes.
  static assertCheckpointProducer(checkpoint){assertPhysicsCheckpointProducer(checkpoint)}
  static async restore(checkpoint, options) {
    assertPhysicsCheckpointProducer(checkpoint);
    await RAPIER.init();
    return new PhysicsWorld(options, checkpoint);
  }

  constructor({
    terrain, groundHeight=zero, radius=Infinity, gravity={x:0,y:-9.81,z:0},
    waterAt=()=>null, minElevation=-Infinity, maxElevation=Infinity,
  }={}, checkpoint) {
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
    this.constraints = [];
    this.tickCount = 0;
    // Colliders added since the last step are invisible to shape casts.
    this.queriesStale = !checkpoint;
    if(checkpoint!==undefined){
      // Check again after initialization and guard the direct JS constructor.
      assertPhysicsCheckpointProducer(checkpoint);
      assertRapierVersion();
      const bytes=checkpoint.bytes;
      if(!(bytes instanceof Uint8Array))throw new TypeError('Expected Uint8Array physics checkpoint bytes');
      this.world=RAPIER.World.restoreSnapshot(bytes);
    }else this.world=new RAPIER.World(gravity);
    try {
      if (checkpoint) bindCheckpoint(this, checkpoint);
      else {
        this.world.timestep = 1/60;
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
    } catch (error) {
      this.world.free();
      throw error;
    }
  }

  checkpoint() { assertRapierVersion(); return capturePhysics(this); }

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
    this.pets.set(id,{body,collider,height,radius});this.queriesStale=true;return body;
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
      support?collider=>collider.handle===support.handle:undefined);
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
    const terrainFilter=underground||separating?collider=>(!underground||collider.handle!==this.floorCollider.handle)&&!separating?.has(collider.handle):undefined;
    const filter=riders?collider=>!riders.has(collider.handle)&&(!terrainFilter||terrainFilter(collider)):terrainFilter;
    const flags=dy===undefined?undefined:this.R.QueryFilterFlags.EXCLUDE_SENSORS;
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
    // every original contact is this upward floor and still check all geometry.
    if(dy<0&&grounded&&!riders&&!underground&&!this.controller.applyImpulsesToDynamicBodies()&&obstructed(c)){
      const count=this.controller.numComputedCollisions();
      let floorOnly=count>0;
      for(let i=0;floorOnly&&i<count;i++){
        const contact=this.controller.computedCollision(i);
        floorOnly=contact?.toi===0&&contact.collider?.handle===this.floorCollider.handle&&contact.normal1.y>=.9999;
      }
      if(floorOnly){
        this.controller.computeColliderMovement(o.collider,{x:dx,y:0,z:dz},flags,undefined,filter);
        const tangent=this.controller.computedMovement();
        const landed={x:p.x+tangent.x,y:p.y+tangent.y,z:p.z+tangent.z};
        if(!obstructed(tangent)&&this.hasSupport(id,landed,this.floorCollider)){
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
    this.props.set(id,{body:rb,radius,kind});this.queriesStale=true;return rb;
  }
  // Render-neutral rigid bodies; snapshots persist their Rapier handles.
  addRigidBody(id, spec) {
    if (!['string','number'].includes(typeof id) || this.props.has(id)) throw new TypeError('Invalid or duplicate body ID');
    const {position, rotation=[0,0,0,1], velocity=[0,0,0], fixed=false, kinematic=false, shape,
      density=1, friction=.6, restitution=0, canSleep=true}=spec;
    if(!tupleIn(position,3,-1000,1000)||!tupleIn(velocity,3,-100,100)||!isRotation(rotation)||
       typeof fixed!=='boolean'||typeof kinematic!=='boolean'||(fixed&&kinematic)||typeof canSleep!=='boolean'||
       !tupleIn([density],1,.01,25000)||!tupleIn([friction],1,0,1)||!tupleIn([restitution],1,0,1)){
      throw new TypeError('Invalid body parameters');
    }
    const R=this.R, {parts,radius}=validateRigidShape(shape);
    const colliders=parts.map(part=>{
      const collider=(part.shape.kind==='box'&&(fixed||kinematic)
        ?staticBox(R,part.shape.halfExtents):primitiveCollider(R,part.shape))
        .setDensity(density).setFriction(friction).setRestitution(restitution);
      if(part.position)collider.setTranslation(...part.position);
      if(part.rotation)collider.setRotation(unitRotation(part.rotation));
      return collider;
    });
    let desc=(fixed?R.RigidBodyDesc.fixed():kinematic?R.RigidBodyDesc.kinematicPositionBased():R.RigidBodyDesc.dynamic())
      .setTranslation(...position).setRotation(unitRotation(rotation));
    // Rapier sleeps a body under 0.4 m/s and 2 rad/s after half a second and a
    // joint motor never wakes it: a slow motor-driven body needs canSleep false.
    if(!fixed&&!kinematic)desc=desc.setLinvel(...velocity).setCcdEnabled(true).setCanSleep(canSleep);
    const body=this.world.createRigidBody(desc);
    try{
      for(const collider of colliders)this.world.createCollider(collider,body);
    }catch(error){this.world.removeRigidBody(body);throw error;}
    this.props.set(id,{body,radius,kind:shape.kind});
    this.queriesStale=true;
    return body;
  }
  addSphericalJoint(a,b,anchorA,anchorB){
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    const vec=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(n=>Number.isFinite(n)&&Math.abs(n)<=100);
    if(!first||!second||a===b||!vec(anchorA)||!vec(anchorB))throw new TypeError('Invalid spherical joint');
    const point=([x,y,z])=>({x,y,z});
    return this.world.createImpulseJoint(this.R.JointData.spherical(point(anchorA),point(anchorB)),first,second,true);
  }
  // Optional `options` {limits, motor, contacts}: stops in radians, motor
  // targets a velocity (rad/s) or a position (rad). Rapier keeps them in the
  // checkpoint; the returned joint accepts configureMotorVelocity() later.
  addRevoluteJoint(a,b,anchorA,anchorB,axisA,axisB,options){
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first||!second||a===b||(!first.isDynamic()&&!second.isDynamic()))throw new TypeError('Invalid revolute joint endpoints');
    const [u,v]=validateRevoluteJoint(anchorA,anchorB,axisA,axisB,bodyPose(first),bodyPose(second));
    const extra=validateJointOptions(options);
    return configureJoint(this.R,this.world.createImpulseJoint(
      this.R.JointData.revoluteWithAxes(point(anchorA),point(anchorB),point(u),point(v)),first,second,true),extra);
  }
  // Slider: one translation along `axis` (local to both bodies, see
  // validatePrismaticJoint), position 0 at creation; limits and motor in metres.
  addPrismaticJoint(a,b,anchorA,anchorB,axis,options){
    const first=this.props.get(a)?.body, second=this.props.get(b)?.body;
    if(!first||!second||a===b||(!first.isDynamic()&&!second.isDynamic()))throw new TypeError('Invalid prismatic joint endpoints');
    const u=validatePrismaticJoint(anchorA,anchorB,axis,bodyPose(first),bodyPose(second));
    const extra=validateJointOptions(options);
    return configureJoint(this.R,this.world.createImpulseJoint(
      this.R.JointData.prismatic(point(anchorA),point(anchorB),point(u)),first,second,true),extra);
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
    try{this.world.step();}
    finally{this.world.timestep=dt;}
    this.queriesStale=false;
  }
  step(){this.queriesStale=false;
    this.world.step();this.tickCount++;
    const removed=[];
    for(const [id,item] of this.props){
      const p=item.body.translation();
      const reason=p.y<-4&&p.y<this.groundHeight(p.x,p.z)-4?'below-world':
        Math.hypot(p.x,p.z)>this.radius+6?'outside-world':null;
      if(reason){
        this.world.removeRigidBody(item.body);this.props.delete(id);
        removed.push({id,reason,position:[p.x,p.y,p.z]});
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
  dispose(){this.world.free()}
}
