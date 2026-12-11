const vector=(v,limit)=>Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>Number.isFinite(x)&&Math.abs(x)<=limit);
const scalar=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const inRange=(valid,label)=>{if(!valid)throw new RangeError('Invalid prescribed-fluid '+label)};
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,k)=>a.map(v=>v*k||0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]].map(v=>v||0);
const zero=()=>[0,0,0];

// Standalone equilibrium-cap model: no DOM, Rapier state or clock access.
export function samplePrescribedFluid(medium,body){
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
  const dragMagnitude=Math.min(maxDragForce,linearDrag*submergedFraction*speed);
  const drag=dragMagnitude===0?zero():scale(relativeVelocity,-dragMagnitude/speed);
  const force=add(buoyancy,drag);
  return {displacedVolume,submergedFraction,centerOfBuoyancy,buoyancy,drag,force,torque:cross(lever,force)};
}
