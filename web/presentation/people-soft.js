import {BufferAttribute,MathUtils,Quaternion,Vector3} from 'three';

// Anatomical coordinates of the reference runner, in mm. Reuse the
// vascular and tissue fields on other People builds, including their
// different shoulder widths and forearm inclinations. Measure the bind
// skeleton, never a posed limb. Leave native vertices and normals intact.
const axial=[['LeftFoot',108,94,-40],['Hips',0,962,-2],['Spine2',0,1195,-53],
  ['Spine3',0,1376,-52],['LeftShoulder',25,1435,41],['Neck',0,1527,-32],['Head',0,1587,-13]];
const lateral=[['LeftHand',233,845,19],['LeftForeArm',173,1098,-72],['LeftArm',149,1394,-48]];
export function skinLandmarks(mesh){
  const {skeleton,geometry:{attributes:{position}}}=mesh;
  if(!skeleton?.boneInverses)return position;
  const locate=([name,x,y,z])=>{
    const inverse=skeleton.boneInverses[skeleton.bones.findIndex(b=>b.name===name)];
    if(!inverse)return null;
    const p=new Vector3().setFromMatrixPosition(inverse.clone().invert()).multiplyScalar(1000);
    return {p,x,y,z};
  };
  const trunk=axial.map(locate),arm=lateral.map(locate);
  const valid=row=>row.every((a,i)=>a&&(!i||a.p.y-row[i-1].p.y>8));
  if(!valid(trunk)||!valid(arm)||arm[2].p.x<60)return position;
  if([...trunk,...arm].every(({p,x,y,z})=>Math.max(Math.abs(p.x-x),Math.abs(p.y-y),Math.abs(p.z-z))<1))
    return position;
  for(const row of [trunk,arm])row.forEach((v,i)=>{
    const a=row[i-1]??v,b=row[i+1]??v;
    v.scale=MathUtils.clamp((b.y-a.y)/(b.p.y-a.p.y),.75,1.3);
  });
  const sample=new Vector3(),centre=new Vector3(),limb=new Vector3();
  function project(row,out,lateral){
    let i=1;
    while(i<row.length-1&&sample.y>row[i].p.y)i++;
    const a=row[i-1],b=row[i],t=(sample.y-a.p.y)/(b.p.y-a.p.y);
    const u=MathUtils.clamp(t,0,1);
    const s=MathUtils.lerp(a.scale,b.scale,u);
    const x=lateral?MathUtils.lerp(a.x,b.x,u)+(Math.abs(sample.x)-MathUtils.lerp(a.p.x,b.p.x,u))*s:
      Math.abs(sample.x)*s;
    const z=sample.z*s+MathUtils.lerp(a.z-a.p.z*s,b.z-b.p.z*s,u);
    return out.set(Math.sign(sample.x)*x,MathUtils.lerp(a.y,b.y,t),z);
  }
  const data=new BufferAttribute(new Float32Array(3*position.count),3);
  for(let i=0;i<position.count;i++){
    sample.fromBufferAttribute(position,i).multiplyScalar(1000);
    project(trunk,centre,false);
    const side=MathUtils.smoothstep(Math.abs(sample.x)/arm[2].p.x,.58,.9)*
      MathUtils.smoothstep(centre.y,655,765)*(1-MathUtils.smoothstep(centre.y,1400,1490));
    if(side>0)centre.lerp(project(arm,limb,true),side);
    data.setXYZ(i,centre.x*.001,centre.y*.001,centre.z*.001);
  }
  return data;
}

// The lead's bind axes are parallel to the model axes. Sample a point
// away from each joint so rotations as well as translations load the skin.
// Integrate in world space, then undo the rotation that skinning will apply.
export function createSoftTissue(root){
  const uniforms={softAge:{value:0},softMaturity:{value:0}};
  const point=new Vector3(),speed=new Vector3(),target=new Vector3(),inverse=new Quaternion();
  function tissue(name,x,y,z,rate,sagMM){
    const bone=root.getObjectByName(name);
    if(!bone)throw Error('Missing People joint '+name);
    const anchor=new Vector3(x,y,z),previous=new Vector3(),velocity=new Vector3();
    const offset=new Vector3(),derivative=new Vector3(),local=new Vector3();
    uniforms['soft'+name]={value:local};
    return (dt,extra,maturity)=>{
      point.copy(anchor).applyMatrix4(bone.matrixWorld);
      speed.subVectors(point,previous);
      previous.copy(point);
      const sag=.001*sagMM*(.09+.91*maturity);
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
        target.multiplyScalar(.001*sagMM*(.022+.036*maturity));
        target.y-=sag;
        // Exact critically damped step towards this frame's equilibrium.
        const omega=rate*(1-.28*maturity),decay=Math.exp(-omega*dt);
        offset.sub(target);
        derivative.addScaledVector(offset,omega);
        offset.addScaledVector(derivative,dt).multiplyScalar(decay);
        derivative.multiplyScalar(decay).addScaledVector(offset,-omega);
        offset.add(target);
      }
      inverse.setFromRotationMatrix(bone.matrixWorld).normalize().invert();
      local.copy(offset).applyQuaternion(inverse);
      // The neutral exported shape already includes its native sag.
      // Remove only that component in the bind frame. A tilted head
      // or raised arm still feels its full weight in world space.
      local.y+=.001*sagMM*.91*(maturity-extra);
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
  function update(seconds,extra,maturity=extra){
    extra=MathUtils.clamp(extra,0,1);
    maturity=MathUtils.clamp(maturity,0,1);
    if(last===seconds&&uniforms.softAge.value===extra&&uniforms.softMaturity.value===maturity)return;
    const dt=seconds-last;
    last=seconds;
    uniforms.softAge.value=extra;
    uniforms.softMaturity.value=maturity;
    for(const step of regions)step(dt,extra,maturity);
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
    // The submental fat pad settles beneath the jaw, tapering out
    // before the cervical junction. Do not protrude the larynx.
    float underside=softPad(p-vec3(0.,1530.,71.),vec3(43.,23.,39.));
    float throat=softPad(p-vec3(0.,1515.,46.),vec3(41.,41.,29.));
    float jowl=softPad(p-vec3(35.,1545.,83.),vec3(25.,29.,37.));
    vec3 drop=softHead*(.29*chin+1.12*underside+.47*throat+.94*jowl);
    return shift+drop+softAge*vec3(.00155*side*jowl,0.,.0018*throat+.00065*underside);
  #elif defined(PEOPLE_BODY) && !defined(PEOPLE_DYNAMIC)
    // Load the outer deltoid while keeping the clavicle, strap,
    // elbow, wrist, waist band and hem attached to the skeleton.
    vec3 arm=side>0.?softLeftArm:softRightArm;
    vec3 forearm=side>0.?softLeftForeArm:softRightForeArm;
    float upper=softPad(p-vec3(173.,1242.,-57.),vec3(65.,146.,90.))
               *smoothstep(135.,158.,p.x);
    float lower=softPad(p-vec3(186.,1005.,-36.),vec3(62.,104.,86.))
               *smoothstep(130.,158.,p.x);
    float belly=softPad(p-vec3(0.,1165.,99.),vec3(119.,30.,91.));
    float deltoid=softPad(p-vec3(186.,1372.,-39.),vec3(59.,75.,82.))
                  *smoothstep(133.,167.,p.x);
    float triceps=softPad(p-vec3(178.,1269.,-88.),vec3(56.,95.,52.))
                  *smoothstep(144.,164.,p.x);
    vec3 redistribution=vec3(side*.00078*(triceps-deltoid),0.,-.0015*triceps)*softAge;
    return (upper+.51*deltoid+.39*triceps)*arm+lower*forearm+belly*softSpine2+redistribution;
  #else
    return vec3(0.);
  #endif
}
`;
