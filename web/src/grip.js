import {validatePointSpring} from './point-spring.js';

const radius=.01;
const record=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).every(k=>keys.includes(k));
const unavailable=()=>({status:'unavailable',wrenches:[]});

const add=(a,b)=>a.map((v,i)=>v+b[i]);
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(v,s)=>v.map(x=>x*s||0);
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

// The point spring damps radial slip only. When the character stops moving,
// the load can keep orbiting the hand. A coincident, damping-only sample
// matching the radial point velocity damps the remaining tangential slip.
function carry(world,spring,body,position,target){
  const radial=world.pointSpring({...spring,body,target});
  const delta=subtract(target,position),length=Math.hypot(...delta);
  if(!spring.damping||length<=1e-10)return radial; // coincident already damps all slip
  const {linearVelocity,angularVelocity,centerOfMass}=world.rigidBodyKinematics(body);
  const velocity=add(linearVelocity,cross(angularVelocity,subtract(position,centerOfMass)));
  const axis=scale(delta,1/length);
  const targetVelocity=scale(axis,dot(axis,velocity));
  if(!targetVelocity.every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))return;
  const tangent=world.pointSpring({...spring,body,target:position,targetVelocity,stiffness:0});
  const force=add(radial.force,tangent.force),torque=add(radial.torque,tangent.torque);
  // Cap the sum as one force at the authored origin, preserving its moment.
  const norm=Math.hypot(...force),moment=Math.hypot(...torque);
  const factor=Math.min(1,norm?spring.maxForce/norm:1,moment?spring.maxTorque/moment:1)*(1-1e-12);
  return {body,atTick:radial.atTick,force:scale(force,factor),torque:scale(torque,factor)};
}

// A grip is a per-tick proposal. The host still owns arbitration, stepping
// and the decision to request the same grip again after a successful tick.
export function createGrip(world,options){
  if(!record(options,['actor','bodies','reach','stiffness','damping','maxForce','maxTorque']))
    throw new TypeError('Invalid grip options');
  const {actor,bodies,reach=2.5,stiffness=300,damping=30,maxForce=150,maxTorque=40}=options;
  const port=world.actor(actor);
  if(!Number.isFinite(reach)||reach<radius||reach>100||!Array.isArray(bodies)||bodies.length>256)
    throw new RangeError('Invalid grip reach or body list');
  const allowed=new Set();
  for(const id of bodies){
    // A restore after despawn can still use the original host permissions.
    if(typeof id!=='string'||allowed.has(id)||(!world.rigidBodyKinematics(id)&&!world.removal(id)))
      throw new TypeError('Grip requires distinct dynamic body IDs');
    allowed.add(id);
  }
  const spring={localAnchor:[0,0,0],stiffness,damping,maxForce,maxTorque};
  validatePointSpring({...spring,body:'grip',target:[0,0,0]});
  if(!stiffness||!maxForce)throw new RangeError('Grip requires positive stiffness and force cap');

  function sample(command){
    if(!record(command,['observedAt','body','offset'])||command.observedAt!==world.tick)
      throw new TypeError('Invalid or stale grip command');
    const {body,offset:input}=command;
    if(body===null&&input===undefined)return {status:'released',wrenches:[]};
    if(typeof body!=='string'||!body.length||body.length>64||!Array.isArray(input)||input.length!==3)
      throw new TypeError('Invalid grip body or offset');
    const offset=[input[0],input[1],input[2]];
    if(!offset.every(Number.isFinite))throw new TypeError('Invalid grip body or offset');
    const length=Math.hypot(...offset);
    if(length<radius||length>reach)throw new RangeError('Grip target out of reach');
    if(!allowed.has(body))return unavailable();

    const {self,visible}=port.observe();
    const held=visible.find(p=>p.id===body);
    if(!held)return unavailable();
    const origin=self.position;
    const delta=held.position.map((v,i)=>v-origin[i]);
    const distance=Math.hypot(...delta);
    if(distance<radius||distance>reach)return unavailable();

    // Seeing one compound part does not imply its origin is a real grip
    // point. Require a physical hit and clear access to both endpoints.
    const blocked=(direction,maxDistance)=>world.sweepSphere({
      center:origin,radius,direction,maxDistance,excludeBodyIds:[body],
    });
    if(world.raycast({origin,direction:delta,maxDistance:distance})?.id!==body||
       blocked(delta,distance)||blocked(offset,length))return unavailable();
    const wrench=carry(world,spring,body,held.position,add(origin,offset));
    return wrench?{status:'holding',wrenches:[wrench]}:unavailable();
  }
  return {sample};
}
