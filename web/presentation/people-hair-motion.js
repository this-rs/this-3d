import {Quaternion,Vector3} from 'three';

// Modal displacements are integrated in world space. A turning head
// changes the frame in which lag is displayed, not its stored momentum.
function mode(rate,damping,limit){
  const x=new Vector3(),v=new Vector3(),local=new Vector3();
  return {local,x,reset(load){
    if(load)x.copy(load).multiplyScalar(1/(rate*rate)).clampLength(0,limit);
    else x.setScalar(0);
    v.setScalar(0);
  },advance(load,h){
    // Semi-implicit velocity, with the damping term centred on the step.
    const d=damping*rate*h;
    v.multiplyScalar(1-d).addScaledVector(load,h).addScaledVector(x,-rate*rate*h)
      .multiplyScalar(1/(1+d));
    x.addScaledVector(v,h);
    if(x.lengthSq()>limit*limit){
      x.setLength(limit);
      // Bound the strain without reflecting an impact into the next frame.
      v.addScaledVector(x,-Math.max(0,x.dot(v))/(limit*limit));
    }
  },project(inverse){
    local.copy(x).applyQuaternion(inverse);
  }};
}

export function createHairMotion(){
  const previous=new Vector3(),point=new Vector3(),speed=new Vector3(),velocity=new Vector3();
  const orientation=new Quaternion(),prior=new Quaternion(),delta=new Quaternion(),inverse=new Quaternion();
  const spin=new Vector3(),omega=new Vector3(),torque=new Vector3();
  const air=new Vector3(),force=new Vector3(),stride=new Vector3();
  const bend=mode(24,.60,.036),swing=mode(14,.46,.072),turn=mode(16,.58,.40);
  // A second stage transports movement from the middle of a lock
  // to its end. At constant drag both settle to the same displacement.
  const ends=mode(31,.52,.091),pull=new Vector3();
  let last,lastStride;
  function drag(wind){
    air.copy(velocity);
    if(wind)air.sub(wind);
    force.addScaledVector(air,-(.92+.17*air.length())).clampLength(0,19);
  }
  function update(head,time,avatar){
    const travel=Number.isFinite(avatar?.inPlaceSpeed)?avatar.inPlaceSpeed:0;
    if(time===last&&travel===lastStride)return;
    const dt=time-last;
    last=time;lastStride=travel;
    const wind=avatar?.wind;
    const breeze=wind&&Number.isFinite(wind.x+wind.y+wind.z)?wind:null;
    point.setFromMatrixPosition(head.matrixWorld);
    orientation.setFromRotationMatrix(head.matrixWorld).normalize();
    speed.subVectors(point,previous);
    // Relative quaternion over the short arc, expressed in world axes.
    delta.copy(orientation).multiply(prior.invert());
    previous.copy(point);
    prior.copy(orientation);
    inverse.copy(orientation).invert();
    // Only the treadmill removes the pilot's travel. The walker already
    // includes it in matrixWorld. Both retain vertical motion and sway.
    stride.set(0,0,travel);
    if(avatar?.mesh?.quaternion)stride.applyQuaternion(avatar.mesh.quaternion);
    if(!(dt>0&&dt<=.25)||speed.length()>dt*12+.08||Math.abs(delta.w)<.71){
      // A seek or a camera cut gives no acceleration history. A known
      // treadmill speed still has a well-defined equilibrium under drag.
      velocity.copy(stride);omega.setScalar(0);
      force.setScalar(0);drag(breeze);
      bend.reset(force);swing.reset(force);turn.reset();
      ends.reset(pull.copy(swing.x).multiplyScalar(31*31));
      bend.project(inverse);swing.project(inverse);turn.project(inverse);ends.project(inverse);
      return;
    }
    speed.multiplyScalar(1/dt).add(stride);
    spin.set(delta.x,delta.y,delta.z);
    const sine=spin.length();
    if(sine>1e-8)spin.multiplyScalar(2*Math.atan2(sine,Math.abs(delta.w))*(delta.w<0?-1:1)/(sine*dt));
    // Keep the filters and springs on the same small steps, including
    // slow frames. Differentiating the filtered velocities avoids a raw
    // second difference of noisy planted-foot corrections.
    const steps=Math.ceil(dt*180),h=dt/steps,blend=1-Math.exp(-25*h);
    for(let i=0;i<steps;i++){
      force.subVectors(velocity,speed).multiplyScalar(.29*blend/h);
      torque.subVectors(omega,spin).multiplyScalar(.51*blend/h);
      velocity.lerp(speed,blend);
      omega.lerp(spin,blend);
      force.y*=.63+Math.min(.43,.079*velocity.length());
      drag(breeze);
      torque.addScaledVector(omega,-2.4).clampLength(0,90);
      bend.advance(force,h);
      swing.advance(force,h);
      turn.advance(torque,h);
      ends.advance(pull.copy(swing.x).multiplyScalar(31*31),h);
    }
    bend.project(inverse);swing.project(inverse);turn.project(inverse);ends.project(inverse);
  }
  return {update,bend:bend.local,swing:swing.local,twist:turn.local,ends:ends.local};
}

// Arc length survives curls and is independent of the current pose.
// One byte per guide, shared by colour and depth, computed on upload.
export function guideFreedom(texels,nodes,count,span){
  const mobility=new Uint8Array(count),stride=nodes*4;
  for(let i=0;i<count;i++){
    let length=0;
    for(let k=i*stride+4;k<(i+1)*stride;k+=4){
      const x=texels[k]-texels[k-4],y=texels[k+1]-texels[k-3],z=texels[k+2]-texels[k-2];
      length+=Math.sqrt(x*x+y*y+z*z);
    }
    const t=Math.max(0,Math.min(1,(length*span/65535-.065)/.365));
    mobility[i]=Math.round(255*t*t*(3-2*t));
  }
  return mobility;
}
