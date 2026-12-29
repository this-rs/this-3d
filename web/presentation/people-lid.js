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
  if(r2>=100.||d.z<1.6||d.z>9.6)return 0.;
  // The tarsal plate distributes the corneal bulge into the surrounding
  // lid. Continue past the limbus with a broader paraboloid, then blend
  // back to the authored folds. A hard max here imprints a circular rim.
  float cap=8.08-r2*(.054+.00016*r2);
  float gap=cap-d.z;
  float ramp=clamp(.5+gap/2.8,0.,1.);
  float lift=max(gap,0.)+1.4*min(ramp,1.-ramp)*min(ramp,1.-ramp);
  return .001*lift*(1.-smoothstep(50.,100.,r2))*smoothstep(1.6,4.2,d.z);
}
`;
