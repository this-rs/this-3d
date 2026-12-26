// What a rigid body, its shape, its velocity and its joints must be, judged on
// plain data. No physics backend is imported here: an editor admits a document
// with the very checks that the world applies, and bundles none.
import {admitFixedConvexPoints} from './convex-admission.js';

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
export function validateLinearVelocity(velocity){
  if(!tupleIn(velocity,3,-LINEAR_VELOCITY_LIMIT,LINEAR_VELOCITY_LIMIT)||!(Math.hypot(...velocity)<=LINEAR_VELOCITY_LIMIT))
    throw new RangeError('body `velocity` must be [x, y, z] in m/s with a speed of at most '+LINEAR_VELOCITY_LIMIT+' m/s');
  return velocity;
}
// Turned so fast, a point a metre from the axis goes at a thousand metres a second.
export const ANGULAR_VELOCITY_LIMIT=1000;
export function validateAngularVelocity(spin){
  if(!tupleIn(spin,3,-ANGULAR_VELOCITY_LIMIT,ANGULAR_VELOCITY_LIMIT))throw new RangeError('body `spin` must be [x, y, z] in rad/s, each at most '+ANGULAR_VELOCITY_LIMIT);
  return spin;
}
export const tupleIn=(a,n,min,max)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(v=>Number.isFinite(v)&&v>=min&&v<=max);
// Shared by editor preflight and insertion (including bodies published later).
export function validateMaterial({density=1,friction=.6,restitution=0}){
  if(!tupleIn([density],1,.01,25000)||!tupleIn([friction,restitution],2,0,1))
    throw new TypeError('Invalid body parameters');
}
export function validateBodyMotion({velocity,spin,linearDamping,angularDamping},dynamic){
  if(velocity!==undefined)validateLinearVelocity(velocity);
  if(spin!==undefined){validateAngularVelocity(spin);if(!dynamic)throw new TypeError('body `spin` is that of a dynamic body');}
  for(const rate of [linearDamping,angularDamping]){
    if(rate!==undefined&&(!dynamic||!Number.isFinite(rate)||rate<0||rate>1000))
      throw new TypeError('Expected dynamic body damping in 0..1000 per second');
  }
}
export const isRotation=a=>tupleIn(a,4,-1,1)&&Math.abs(Math.hypot(...a)-1)<=1e-4;
// Rapier preserves the f32 magnitude it is given here, so normalize validated
// authored quaternions before handing either body or local collider poses to it.
export function unitRotation([x,y,z,w]){
  const n=Math.hypot(x,y,z,w);
  return {x:x/n,y:y/n,z:z/n,w:w/n};
}
export const hasFields=(v,allowed)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));

function checkPrimitive(shape,strict=false){
  if(shape?.kind==='sphere'&&(!strict||hasFields(shape,['kind','radius']))&&tupleIn([shape.radius],1,.001,100))return shape.radius;
  if(shape?.kind==='box'&&(!strict||hasFields(shape,['kind','halfExtents']))&&tupleIn(shape.halfExtents,3,.001,100))return Math.max(...shape.halfExtents);
  if(shape?.kind==='capsule'&&(!strict||hasFields(shape,['kind','radius','halfHeight']))&&tupleIn([shape.radius,shape.halfHeight],2,.001,100))return shape.radius;
  if(shape?.kind==='cylinder'&&hasFields(shape,['kind','radius','halfHeight'])&&
     tupleIn([shape.radius,shape.halfHeight],2,.001,100))return Math.hypot(shape.radius,shape.halfHeight);
  throw new TypeError('Invalid body shape: expected box, sphere, capsule or cylinder');
}

/** How far from the place of its body a solid reaches at most, whichever way it is turned. */
export function enclosingRadius(shape){
  if(shape.kind==='compound')return shape.parts.reduce((most,part)=>Math.max(most,Math.hypot(...(part.position??[0,0,0]))+enclosingRadius(part.shape)),0);
  if(shape.kind==='box')return Math.hypot(...shape.halfExtents);
  if(shape.kind==='capsule')return shape.radius+shape.halfHeight;
  if(shape.kind==='cylinder')return Math.hypot(shape.radius,shape.halfHeight);
  return shape.kind==='sphere'?shape.radius:Infinity;
}

/** The solid that a body is born with, when it is not that of its model: its shape, and what it is made of. */
export function readSolid(solid){
  if(!hasFields(solid,['shape','density','friction','restitution']))throw new TypeError('A solid of its own is a shape, a density, a friction and a restitution');
  const {density,friction,restitution}=solid;
  validateRigidShape(solid.shape);
  if((density!==undefined&&!tupleIn([density],1,.01,25000))||(friction!==undefined&&!tupleIn([friction],1,0,1))||(restitution!==undefined&&!tupleIn([restitution],1,0,1)))throw new TypeError('Invalid solid of its own');
  return structuredClone(solid);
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
  const parts=Array.from(shape.parts,part=>{
    if(!hasFields(part,['shape','position','rotation'])||
       (part.position!==undefined&&!tupleIn(part.position,3,-100,100))||
       (part.rotation!==undefined&&!isRotation(part.rotation)))throw new TypeError('Invalid compound part transform');
    checkPrimitive(part.shape,true);
    return part;
  });
  return {parts,radius:enclosingRadius({kind:'compound',parts})};
}

export function xyz({x,y,z}){return [x,y,z];}
export function point([x,y,z]){return {x,y,z};}
export function rotate(vector,rotation){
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

// Both ends of a ball joint are one point: what a body born on a joint must
// already satisfy, so that the solver has nothing to snap.
export function validateSphericalJoint(anchorA,anchorB,first,second){
  if(!tupleIn(anchorA,3,-100,100)||!tupleIn(anchorB,3,-100,100))throw new TypeError('Invalid spherical joint');
  const anchor=(pose,local)=>rotate(local,pose.rotation).map((value,i)=>value+pose.position[i]);
  if(l2(anchor(first,anchorA),anchor(second,anchorB))>1e-3)throw new TypeError('Spherical joint anchors must initially meet');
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
