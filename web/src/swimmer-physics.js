import {MOTION_STEP as dt} from './motion.js';
import {samplePrescribedFluid} from './prescribed-fluid.js';

// A reduced body: the controller owns horizontal motion and yaw. The three
// remaining degrees of freedom (heave, pitch, roll) receive actual force and
// torque from the engine's submerged spherical caps at each fixed step.
// Each sample represents a share of the total volume, not a collision shape.
// Litres, lateral and forward arms in metres, upright and prone elevations
// relative to the avatar's foot origin. +pitch raises the head.
const samples=[
  [19,-.17,.205,1.33,1.335],[19,.17,.205,1.33,1.335], // chest and arms
  [5.5,0,.585,1.65,1.45],                            // head
  [16,0,0,.99,1.28],                                 // abdomen
  [11.5,-.105,-.329,.55,1.158],[11.5,.105,-.329,.55,1.158], // legs
].map(([litres,x,z,stand,prone])=>({
  x,z,stand,prone,weight:litres/82.5,radius:Math.cbrt(.00075*litres/Math.PI),
}));
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
function smooth(a,b,x) {
  const t=clamp((x-a)/(b-a),0,1);
  return t*t*(3-2*t);
}

// Only the free surface is prescribed. Drag, weight and the displaced volume
// determine vertical acceleration. No target height or animation clock is
// used to restore the swimmer to the surface.
export function createSwimmerPhysics({mass=73,density=1000,gravity=9.81}={}) {
  if(![mass,density,gravity].every(Number.isFinite)||!(mass>=30&&mass<=180&&density>=500&&density<=1500&&gravity>0&&gravity<=20))
    throw new RangeError('Invalid swimmer mass, fluid density or gravity');
  const medium={density,gravity,current:[0,0,0]};
  const body={sphere:{center:[0,0,0]},centerOfMass:[0,0,0],
    linearVelocity:[0,0,0],angularVelocity:[0,0,0]};
  let previous,carry,base,velocity,pitch,roll,pitchRate,rollRate,planted,support;
  let displacedVolume,buoyancy,drag,pitchTorque,rollTorque;
  function reset(){
    previous=null;
    planted=false;
    support=0;
    carry=base=velocity=pitch=roll=pitchRate=rollRate=0;
    displacedVolume=buoyancy=drag=pitchTorque=rollTorque=0;
  }
  reset();

  function forces(wave,sx,sz,swim) {
    displacedVolume=buoyancy=drag=pitchTorque=rollTorque=0;
    const cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
    const com=base+1.27;
    body.centerOfMass[1]=com;
    body.linearVelocity[1]=velocity;
    body.angularVelocity[0]=-pitchRate;
    body.angularVelocity[2]=rollRate;
    // Linear skin drag with a velocity-dependent pressure term. Redistribute
    // damping near the free surface to account for wave radiation.
    const resistance=62+39*Math.abs(velocity)+175*smooth(-.52,-.13,com-wave);
    const center=body.sphere.center;
    for(const part of samples) {
      const y=part.stand+(part.prone-part.stand)*swim-1.27;
      const z=part.z*swim,yr=y*cr+part.x*sr;
      center[0]=part.x*cr-y*sr;
      center[1]=com+yr*cp+z*sp;
      center[2]=z*cp-yr*sp;
      body.sphere.radius=part.radius;
      medium.surfaceY=wave+sx*center[0]+sz*center[2];
      medium.linearDrag=part.weight*resistance;
      const cap=samplePrescribedFluid(medium,body);
      displacedVolume+=cap.displacedVolume;
      buoyancy+=cap.buoyancy[1];
      drag+=cap.drag[1];
      pitchTorque-=cap.torque[0];
      rollTorque+=cap.torque[2];
    }
  }

  function tick(floor,wave,sx,sz,effort,speed,distance,loads,carried,carrier) {
    const depth=wave-floor,swim=smooth(.94,1.49,depth);
    if(depth<=.02){
      planted=true;
      base=floor;
      velocity=pitch=roll=pitchRate=rollRate=0;
      displacedVolume=buoyancy=drag=0;
      support=1;
      return;
    }
    const available=smooth(1.48,2.1,depth);
    // Fade down thrust before touching the bed. The hard unilateral
    // contact below also handles a rising bottom during lateral movement.
    const rise=loads?smooth(.54,1.83,wave-base-1.42):smooth(.28,1.55,wave-base-1.42);
    const command=effort>0?effort*available*smooth(0,.35,base-floor):effort*swim*rise;
    if(loads){
      // The preceding skinning step supplies volume and pressure at each
      // moving limb. Keep only the residual linear and wave damping here.
      ({displacedVolume,buoyancy,drag,pitchTorque,rollTorque}=loads);
      drag-=velocity*(44+104*smooth(-.62,-.09,base+1.27-wave))*displacedVolume/.0825;
    }else forces(wave,sx,sz,swim);
    const pace=loads?0:smooth(0,1.6,speed)*swim;
    const stroke=2*Math.PI*distance/2.39;
    const propulsion=13*pace*Math.cos(2*stroke)-command*395;
    // Only the water lifted clear of the lake is carried by the body.
    const weight=(mass+carried)*gravity;
    const addedMass=carried+(loads?.24*density*displacedVolume:0);
    if(!carrier){
      velocity+=dt*(buoyancy+drag+propulsion-weight)/(mass+addedMass);
      base+=velocity*dt;
      // A planted foot continues down the bank while it still bears weight.
      // Release it once the water can support the body or the legs fold up.
      planted=base<=floor||(planted&&swim<1&&velocity<=0&&buoyancy<weight);
      if(planted){
        base=floor;
        velocity=Math.max(0,velocity);
      }
    }
    const reaction=planted?clamp(1-(buoyancy+drag+propulsion)/weight,0,1):0;
    support+=(reaction-support)*(1-Math.exp(-dt*12));
    // Core torques steer the dive and recover the neutral attitude. The
    // submerged moments remain active even with all controls released.
    const entry=clamp((wave-base-1.42)*2,0,1);
    const steer=-112*command+clamp(velocity,-1,1)*26*entry;
    pitchRate+=dt*(swim*pitchTorque+steer-190*pitch-82*pitchRate)/((mass+addedMass)*.18);
    rollRate+=dt*(swim*rollTorque+5*pace*Math.sin(stroke)-62*roll-18*rollRate)/((mass+addedMass)*.03);
    pitch+=pitchRate*dt;
    roll+=rollRate*dt;
  }

  // An external collision controller may own heave as well as horizontal
  // translation. It supplies the resolved foot origin and vertical speed
  // in the same frame as the surface. Keep solving pitch and roll here.
  function update({elapsed,floor,speed=0,distance=0,dive=0,wave=0,slopeX=0,slopeZ=0,yaw=0,loads,carried=0,body:carrier}) {
    if(![elapsed,floor,speed,distance,dive,wave,slopeX,slopeZ,yaw,carried].every(Number.isFinite)||
      (carrier!==undefined&&(!Number.isFinite(carrier?.base)||!Number.isFinite(carrier?.velocity)||typeof carrier?.grounded!=='boolean')))
      throw new RangeError('Invalid swimmer sample');
    const depth=Math.max(0,wave-floor),swim=smooth(.94,1.49,depth);
    const s=Math.sin(yaw),c=Math.cos(yaw);
    const sx=clamp(c*slopeX-s*slopeZ,-.6,.6),sz=clamp(-s*slopeX-c*slopeZ,-.6,.6);
    const current={elapsed,floor,wave,sx,sz,speed,distance,carrier:carrier&&{...carrier}};
    if(!previous||!!previous.carrier!==!!carrier||elapsed<previous.elapsed||elapsed-previous.elapsed>10||
       (elapsed===previous.elapsed&&floor!==previous.floor)){
      // A seek begins at hydrostatic rest or on a load-bearing bottom.
      reset();
      base=carrier?carrier.base:floor;
      if(carrier)velocity=carrier.velocity;
      if(depth>.02) {
        if(!carrier&&depth>1) {
          let low=Math.max(floor,wave-2),high=wave;
          for(let i=0;i<20;i++) {
            base=(low+high)*.5;
            forces(wave,sx,sz,swim);
            if(buoyancy>mass*gravity)low=base;
            else high=base;
          }
          base=low;
        }
        forces(wave,sx,sz,swim);
      }
      support=(carrier?carrier.grounded:base===floor)?clamp(1-buoyancy/(mass*gravity),0,1):0;
    } else {
      const duration=elapsed-previous.elapsed;
      const steps=Math.floor((carry+duration)/dt+1e-8);
      for(let i=1;i<=steps;i++){
        const f=clamp((i*dt-carry)/duration,0,1);
        const at=k=>previous[k]+(current[k]-previous[k])*f;
        if(carrier){
          const a=previous.carrier;
          base=a.base+(carrier.base-a.base)*f;
          velocity=a.velocity+(carrier.velocity-a.velocity)*f;
          planted=carrier.grounded;
        }
        tick(at('floor'),at('wave'),at('sx'),at('sz'),clamp(dive,-1,1),at('speed'),at('distance'),loads,Math.max(0,carried),carrier);
      }
      carry=Math.max(0,carry+duration-steps*dt);
    }
    previous=current;
    // At wading depth the feet follow the supporting triangles. Letting
    // gravity catch up with a descending bank would leave them in the air.
    if(carrier){
      base=carrier.base;velocity=carrier.velocity;planted=carrier.grounded;
    }else{
      if(planted||base<=floor+1e-9||swim===0){base=floor;velocity=0;}
      planted=base===floor;
    }
    const submersion=Math.max(0,wave-base-1.42);
    return {base,depth,wet:depth>.02,swimming:depth>=1.3,swim,
      dive:smooth(.025,.52,submersion),submersion,pitch,roll,velocity,
      displacedVolume,buoyancy,drag,grounded:planted,support,
      emerge:swim*smooth(.07,.46,velocity)*(1-smooth(.16,.88,submersion))};
  }
  return {update,reset};
}
