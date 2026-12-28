import {Matrix3,Matrix4,Quaternion,Vector3} from 'three';
import {radius} from './site.js';

// Camera-relative sphere at the actual perspective scale. East is image
// right, south is down. In units of the planet radius the camera starts
// at (0,d,0), and its unnormalised ray is (x,-1,z).
function surface(out,x,z,d){
  const r2=x*x+z*z,disc=1-(d*d-1)*r2;
  if(disc>=0){
    const t=(d-Math.sqrt(disc))/(1+r2);
    return out.set(t*x,d-t,t*z).normalize();
  }
  // Extend beyond the limb into the sky for drags that exit the disc.
  // Match the exact tangent there and keep rotating even on a wide screen.
  const angle=Math.acos(1/d)+Math.atan(.65*(Math.sqrt(1-disc)-1));
  const k=Math.sin(angle)/Math.sqrt(r2);
  return out.set(x*k,Math.cos(angle),z*k);
}

function orientation(frame){
  const basis=new Matrix4().setFromMatrix3(new Matrix3().fromArray(frame.basis));
  return new Quaternion().setFromRotationMatrix(basis);
}

export function createOrbit(origin){
  const pose=new Quaternion(),inverse=orientation(origin).invert();
  const previous=new Vector3(),next=new Vector3(),delta=new Quaternion();
  const spin=new Vector3(),axis=new Vector3();
  const dragRate=3.4,rest=.008;
  let d,sx,sy,sample,released,px,py,version=0;
  function project(camera){
    const {x,y,z}=camera.position;
    d=Math.hypot(x,y+radius,z)/radius;
    sx=camera.projectionMatrix.elements[0];
    sy=camera.projectionMatrix.elements[5];
    // Both ends of a drag increment must use the same lens and altitude.
    // A zoom or resize between samples is not an angular displacement.
    if(sample!==undefined)surface(previous,px/sx,-py/sy,d);
  }
  function stop(){
    sample=released=undefined;
    spin.setScalar(0);
  }
  function focus(frame=origin){
    stop();
    if(frame===origin)pose.identity();
    else pose.copy(inverse).multiply(orientation(frame)).normalize();
    version++;
  }
  function rotate(q){
    pose.multiply(q).normalize();
    version++;
  }
  function press(x,y,now){
    stop();
    px=x;py=y;
    surface(previous,x/sx,-y/sy,d);
    sample=now;
  }
  function move(x,y,now){
    if(sample===undefined||x===px&&y===py)return;
    px=x;py=y;
    surface(next,x/sx,-y/sy,d);
    // pose' * next = pose * previous, so the very same geographic
    // point stays under the cursor. Postmultiply in the camera frame.
    delta.setFromUnitVectors(next,previous);
    rotate(delta);
    previous.copy(next);
    const dt=Math.max(.001,(now-sample)*.001);
    sample=now;
    axis.set(delta.x,delta.y,delta.z);
    const rate=2*Math.atan2(axis.length(),delta.w)/dt;
    spin.lerp(axis.normalize().multiplyScalar(Math.min(5,rate)),-Math.expm1(-dt/.032));
  }
  function release(now){
    if(sample===undefined||now-sample>90||spin.length()<=rest){stop();return;}
    sample=undefined;
    released=now;
  }
  function tick(now){
    if(released===undefined||now<=released)return;
    const speed=spin.length(),remaining=Math.log(speed/rest)/dragRate;
    const dt=Math.min(remaining,(now-released)*.001);
    // Integrate exp(-kt) exactly, including the fractional terminal
    // interval. The final destination is independent of the frame rate.
    const loss=-Math.expm1(-dragRate*dt);
    rotate(delta.setFromAxisAngle(axis.copy(spin).normalize(),speed*loss/dragRate));
    spin.multiplyScalar(1-loss);
    released=now;
    if(dt>=remaining)stop();
  }
  function turn(east,north){
    stop();
    axis.set(-north,0,-east);
    const angle=axis.length();
    if(angle)rotate(delta.setFromAxisAngle(axis.normalize(),angle));
  }
  return {pose,project,press,move,release,tick,stop,turn,focus,
    get active(){return released!==undefined;},get version(){return version;}};
}
