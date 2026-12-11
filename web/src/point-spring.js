import {MOTION_STEP} from './motion.js';

const dot=(a,b)=>a.reduce((sum,value,i)=>sum+value*b[i],0);
const vector=(v,limit)=>Array.isArray(v)&&v.length===3&&Array.from(v).every(value=>Number.isFinite(value)&&Math.abs(value)<=limit);
const bounded=(v,max)=>Number.isFinite(v)&&v>=0&&v<=max;
const scale=(v,s)=>v.map(x=>x*s||0);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const zero=()=>[0,0,0];

export function validatePointSpring(spec){
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||Object.keys(spec).some(k=>
    !['body','localAnchor','target','targetVelocity','stiffness','damping','maxForce','maxTorque'].includes(k)))
    throw new TypeError('Invalid point spring');
  const {body,localAnchor,target,targetVelocity=[0,0,0],stiffness,damping,maxForce,maxTorque}=spec;
  if(typeof body!=='string'||!vector(localAnchor,100)||!vector(target,10000)||!vector(targetVelocity,1000)||
    !bounded(stiffness,100000)||!bounded(damping,100000)||!bounded(maxForce,1e6)||!bounded(maxTorque,1e6))
    throw new RangeError('Point spring input outside bounds');
  return {body,localAnchor:[...localAnchor],target:[...target],targetVelocity:[...targetVelocity],stiffness,damping,maxForce,maxTorque};
}

export function samplePointSpring(spec,state,pose){
  const {localAnchor,target,targetVelocity,stiffness,damping,maxForce,maxTorque}=spec;
  const wrench={body:state.id,atTick:state.tick,force:zero(),torque:zero()};
  if(!maxForce)return wrench;
  const xyz=pose.rotation.slice(0,3), twice=scale(cross(xyz,localAnchor),2);
  const position=add(pose.position,add(localAnchor,add(scale(twice,pose.rotation[3]),cross(xyz,twice))));
  const lever=subtract(position,state.centerOfMass);
  const error=subtract(target,position);
  const distance=Math.hypot(...error);
  const pointVelocity=add(state.linearVelocity,cross(state.angularVelocity,lever));
  const relativeVelocity=subtract(targetVelocity,pointVelocity);
  // A coincident point has no spring direction, but can still be damped
  // along its instantaneous slip direction.
  const extension=distance>1e-10?distance:0;
  const source=extension?error:relativeVelocity;
  const length=Math.hypot(...source);
  if(!length)return wrench;
  const direction=source.map(v=>v/length);
  const axis=cross(lever,direction);
  const response=1/state.mass+Math.max(0,dot(axis,state.worldInverseInertia.map(row=>dot(row,axis))));
  const derivative=damping+stiffness*MOTION_STEP;
  const raw=(stiffness*extension+derivative*dot(relativeVelocity,direction))/(1+derivative*MOTION_STEP*response);
  if(!Number.isFinite(raw))throw new RangeError('Non-finite point spring response');
  // Scale one physical force and its moment together. A tiny reserve keeps
  // the norm inside the hard World wrench limits after floating arithmetic.
  const momentPerNewton=Math.hypot(...axis);
  const cap=Math.min(maxForce,momentPerNewton?maxTorque/momentPerNewton:Infinity)*(1-1e-12);
  const force=Math.max(-cap,Math.min(cap,raw));
  wrench.force=scale(direction,force);
  wrench.torque=scale(axis,force);
  return wrench;
}
