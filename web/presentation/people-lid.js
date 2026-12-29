import {Vector3} from 'three';

// In the People bind pose the face and the lash roots share the same
// coordinates. Keep the centre of curvature of each cornea in that frame,
// including the small retraction during a blink. See eyes::relief (mm).
export function cornealContact(root,eyes){
  const sockets=eyes.map(eye=>root.worldToLocal(eye.getWorldPosition(new Vector3())));
  const centres=eyes.map(()=>new Vector3()),rest=eyes.map(eye=>eye.position.z);
  function update(){
    for(let i=0;i<eyes.length;i++){
      const eye=eyes[i];
      centres[i].set(0,0,.00535).applyQuaternion(eye.quaternion).add(sockets[i]);
      centres[i].z+=eye.position.z-rest[i];
    }
  }
  update();
  const absent=new Vector3(0,0,-1);
  return {update,uniforms:{corneaLeft:{value:centres[0]??absent},corneaRight:{value:centres[1]??absent}}};
}

// Project the moving margin over the corneal cap. A linear blend of
// the open and shut poses otherwise cuts a chord through the iris.
// The small allowance covers the chord between neighbouring vertices.
// The limbus blends into the sclera, with no step at the cap's edge.
export const lidContact=/* glsl */`
uniform vec3 corneaLeft,corneaRight;
float lidLift(vec3 p){
  vec3 d=(p-(p.x>0.?corneaLeft:corneaRight))*1000.;
  float r2=dot(d.xy,d.xy);
  if(r2>=43.56||d.z<2.8||d.z>8.2)return 0.;
  float gap=sqrt(60.84-r2)+.23-d.z;
  return .001*max(0.,gap)*(1.-smoothstep(27.04,43.56,r2))*smoothstep(2.8,4.2,d.z);
}
`;
