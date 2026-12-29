import {Quaternion,Vector3} from 'three';

// The lead's bind axes are parallel to the model axes. Sample a point
// away from each joint so rotations as well as translations load the skin.
// Integrate in world space, then undo the rotation that skinning will apply.
export function createSoftTissue(root){
  const uniforms={softAge:{value:0}};
  const point=new Vector3(),speed=new Vector3(),target=new Vector3(),inverse=new Quaternion();
  function tissue(name,x,y,z,rate,sagMM){
    const bone=root.getObjectByName(name);
    if(!bone)throw Error('Missing People joint '+name);
    const anchor=new Vector3(x,y,z),previous=new Vector3(),velocity=new Vector3();
    const offset=new Vector3(),derivative=new Vector3(),local=new Vector3();
    uniforms['soft'+name]={value:local};
    return (dt,age)=>{
      point.copy(anchor).applyMatrix4(bone.matrixWorld);
      speed.subVectors(point,previous);
      previous.copy(point);
      const sag=.001*sagMM*(.09+.91*age);
      if(!(dt>0&&dt<=.25)||speed.length()>dt*12+.08){
        // First pose, seek or teleport. Settle immediately at rest.
        velocity.setScalar(0);
        derivative.setScalar(0);
        offset.set(0,-sag,0);
      }else{
        speed.divideScalar(dt);
        const blend=1-Math.exp(-27*dt);
        // Oppose acceleration, not speed. Limit even a hard foot strike
        // to a fraction of the tissue's gravitational displacement.
        target.subVectors(velocity,speed).multiplyScalar(blend/dt).clampLength(0,12);
        velocity.lerp(speed,blend);
        target.multiplyScalar(.001*sagMM*(.022+.036*age));
        target.y-=sag;
        // Exact critically damped step towards this frame's equilibrium.
        const omega=rate*(1-.28*age),decay=Math.exp(-omega*dt);
        offset.sub(target);
        derivative.addScaledVector(offset,omega);
        offset.addScaledVector(derivative,dt).multiplyScalar(decay);
        derivative.multiplyScalar(decay).addScaledVector(offset,-omega);
        offset.add(target);
      }
      inverse.setFromRotationMatrix(bone.matrixWorld).normalize().invert();
      local.copy(offset).applyQuaternion(inverse);
    };
  }
  const regions=[
    tissue('Head',0,-.006,.082,40,3.8),
    tissue('Spine2',0,-.031,.15,31,3),
    ...['Left','Right'].flatMap((side,i)=>{
      const sign=i===0?1:-1;
      return [
        tissue(side+'Arm',sign*.012,-.15,-.012,33,4.2),
        tissue(side+'ForeArm',sign*.023,-.1,.036,45,1.9),
      ];
    }),
  ];
  let last;
  function update(seconds,age){
    const value=Math.min(1,Math.max(0,age));
    if(last===seconds&&uniforms.softAge.value===value)return;
    const dt=seconds-last;
    last=seconds;
    uniforms.softAge.value=value;
    for(const step of regions)step(dt,value);
  }
  return {uniforms,update};
}

// Rest-space distances in mm on the People lead. Use only position for
// displacements: duplicate vertices at UV/normal seams must stay together.
export const softTissueGLSL=/* glsl */`
uniform float softAge;
uniform vec3 softHead, softSpine2;
uniform vec3 softLeftArm, softRightArm, softLeftForeArm, softRightForeArm;
float softPad(vec3 delta,vec3 radius){
  vec3 d=delta/radius;
  float t=max(0.,1.-dot(d,d));
  return t*t;
}
vec3 softOffset(vec3 rest,vec3 restNormal){
  vec3 p=vec3(abs(rest.x),rest.yz)*1000.;
  float side=sign(rest.x);
  #ifdef PEOPLE_FACE
    // Feather to zero before the lids, lips, nostrils and neck seam.
    float cheek=softPad(p-vec3(43.,1603.,94.),vec3(30.,36.,48.));
    float jaw=softPad(p-vec3(36.,1572.,81.),vec3(24.,30.,44.));
    float clearMouth=smoothstep(26.,39.,p.x);
    float freeSkin=max(clearMouth,smoothstep(1591.,1606.,p.y))
                  *smoothstep(15.,26.,p.x)*(1.-smoothstep(1618.,1628.,p.y));
    // Fullness shifts from the malar pad towards the lower cheek.
    vec3 contour=vec3(.6*side,0.,.8)*(.0013*jaw-.0008*cheek)*softAge;
    vec3 shift=(softHead*(cheek+.88*jaw)+contour)*freeSkin;
    float chin=softPad(p-vec3(0.,1551.,98.),vec3(31.,16.,30.));
    float throat=softPad(p-vec3(0.,1517.,43.),vec3(48.,46.,26.))
                *smoothstep(26.,38.,p.z);
    return shift+softHead*(.34*chin+.43*throat);
  #elif defined(PEOPLE_BODY) && !defined(PEOPLE_DYNAMIC)
    // Keep the shoulder, elbow, wrist, waist band and hem pinned.
    vec3 arm=side>0.?softLeftArm:softRightArm;
    vec3 forearm=side>0.?softLeftForeArm:softRightForeArm;
    float upper=softPad(p-vec3(173.,1242.,-57.),vec3(65.,146.,90.))
               *smoothstep(135.,158.,p.x);
    float lower=softPad(p-vec3(186.,1005.,-36.),vec3(62.,104.,86.))
               *smoothstep(130.,158.,p.x);
    float belly=softPad(p-vec3(0.,1165.,99.),vec3(119.,30.,91.));
    return upper*arm+lower*forearm+belly*softSpine2;
  #else
    return vec3(0.);
  #endif
}
`;
