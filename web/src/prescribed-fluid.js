import {MOTION_STEP} from './motion.js';

const vector=(v,limit)=>Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>Number.isFinite(x)&&Math.abs(x)<=limit);
const scalar=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const inRange=(valid,label)=>{if(!valid)throw new RangeError('Invalid prescribed-fluid '+label)};
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,k)=>a.map(v=>v*k||0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]].map(v=>v||0);
const zero=()=>[0,0,0];
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);

function inertiaTensor(tensor){
  if(!Array.isArray(tensor)||tensor.length!==3||!Array.from(tensor).every(row=>vector(row,1e24)))return false;
  const [[a,b,c],[d,e,f],[g,h,i]]=tensor;
  if(b!==d||c!==g||f!==h||a<0||e<0||i<0)return false;
  // Compare each pair at its own scale. A zero diagonal forces its
  // entire row/column to zero, independent of the other principal axes.
  const correlation=(entry,first,second)=>{
    if(first===0||second===0)return entry===0?0:Infinity;
    return entry/(Math.sqrt(first)*Math.sqrt(second));
  };
  const B=correlation(b,a,e), C=correlation(c,a,i), F=correlation(f,e,i);
  // Rapier's effective inertia entries are f32; allow small near-singular
  // rounding in the normalized minors, not an absolute error in SI units.
  const eps=1e-6;
  if([B,C,F].some(value=>Math.abs(value)>1+eps))return false;
  return 1+2*B*C*F-B*B-C*C-F*F>=-4*eps;
}

function stableDragMagnitude(coefficient,limit,speed,direction,lever,body){
  const axis=cross(lever,direction);
  const inverseMass=1/body.mass+Math.max(0,dot(axis,body.worldInverseInertia.map(row=>dot(row,axis))));
  const fraction=coefficient*MOTION_STEP*inverseMass;
  // Backward Euler restricted to the initial slip direction. Keep 0.1% of
  // its projection even in the asymptotic limit to allow for f32 stepping.
  const cancelled=Math.min(.999,fraction/(1+fraction));
  return Math.min(limit,cancelled*speed/(MOTION_STEP*inverseMass));
}

// Standalone equilibrium-cap model: no DOM, Rapier state or clock access.
export function samplePrescribedFluid(medium,body){
  return sample(medium,body,false);
}

// Opt-in 60 Hz one-step model, using current trusted-host mass properties.
export function sampleStablePrescribedFluid(medium,body){
  inRange(scalar(body?.mass,1e-20,1e16),'mass');
  inRange(inertiaTensor(body.worldInverseInertia),'worldInverseInertia');
  inRange(vector(body.linearVelocity,1000)&&vector(body.angularVelocity,1000),'body velocities');
  return sample(medium,body,true);
}

function sample(medium,body,stable){
  const {surfaceY,density,gravity=9.81,current=[0,0,0],linearDrag=0,maxDragForce=100000}=medium??{};
  const {sphere,centerOfMass,linearVelocity=[0,0,0],angularVelocity=[0,0,0]}=body??{};
  const {center,radius}=sphere??{};
  inRange(scalar(surfaceY,-10000,10000),'surfaceY');
  inRange(scalar(density,0,20000),'density');
  inRange(scalar(gravity,0,100),'gravity');
  inRange(vector(current,1000),'current');
  inRange(scalar(linearDrag,0,100000),'linearDrag');
  inRange(scalar(maxDragForce,0,1000000),'maxDragForce');
  inRange(vector(center,10000)&&scalar(radius,.001,100),'sphere');
  inRange(vector(centerOfMass,10000),'centerOfMass');
  inRange(vector(linearVelocity,1000),'linearVelocity');
  inRange(vector(angularVelocity,1000),'angularVelocity');

  const signedDepth=surfaceY-center[1];
  if(signedDepth<=-radius)return {
    displacedVolume:0,submergedFraction:0,centerOfBuoyancy:null,
    buoyancy:zero(),drag:zero(),force:zero(),torque:zero(),
  };

  let displacedVolume, submergedFraction, centerOfBuoyancy;
  const totalVolume=4*Math.PI*radius**3/3;
  if(signedDepth>=radius){
    displacedVolume=totalVolume;
    submergedFraction=1;
    centerOfBuoyancy=[...center];
  }else{
    // At height u above the sphere's bottom, area is π(2Ru−u²).
    // Integrate area and first moment over the submerged spherical cap.
    const h=radius+signedDepth;
    displacedVolume=Math.PI*h*h*(radius-h/3);
    submergedFraction=displacedVolume/totalVolume;
    const centroidFromBottom=h*(8*radius-3*h)/(4*(3*radius-h));
    centerOfBuoyancy=[center[0],center[1]-radius+centroidFromBottom,center[2]];
  }

  const lever=subtract(centerOfBuoyancy,centerOfMass);
  const buoyancy=[0,density*gravity*displacedVolume,0];
  const relativeVelocity=subtract(add(linearVelocity,cross(angularVelocity,lever)),current);
  const speed=Math.hypot(...relativeVelocity);
  const effectiveDrag=linearDrag*submergedFraction;
  const dragMagnitude=!stable||speed===0?Math.min(maxDragForce,effectiveDrag*speed):
    stableDragMagnitude(effectiveDrag,maxDragForce,speed,relativeVelocity.map(value=>value/speed),lever,body);
  const drag=dragMagnitude===0?zero():scale(relativeVelocity,-dragMagnitude/speed);
  const force=add(buoyancy,drag);
  return {displacedVolume,submergedFraction,centerOfBuoyancy,buoyancy,drag,force,torque:cross(lever,force)};
}
