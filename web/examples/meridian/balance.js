import * as T from 'three';
import {assembly,washer,torus,tau,plate,polygon,cap} from './metalwork.js';

// Ribbon between a fixed stud and a moving collet. Change the winding angle
// smoothly along its length, without reallocating the mesh.
function hairspring(material){
  const count=384,xyz=new T.BufferAttribute(new Float32Array((count+1)*12),3);
  xyz.setUsage(T.DynamicDrawUsage);
  const indices=[];
  for(let i=0;i<count;i++)for(let j=0;j<4;j++){
    const a=4*i+j,b=4*i+(j+1)%4;
    indices.push(a,b+4,b,a,a+4,b+4);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',xyz);
  geo.setIndex(indices);
  const mesh=new T.Mesh(geo,material);
  function update(angle){
    for(let i=0;i<=count;i++){
      const u=i/count,a=-1.36+tau*8*u+(1-u)*angle;
      const r=.67+3.99*u,c=Math.cos(a),s=Math.sin(a);
      for(let j=0;j<4;j++){
        const d=r+(j===0||j===3?-.047:.047);
        xyz.setXYZ(i*4+j,d*c,d*s,j<2?-.72:-.47);
      }
    }
    xyz.needsUpdate=true;
    geo.computeVertexNormals();
  }
  update(0);
  return {mesh,update};
}

export function balance(m){
  const {add,finish}=assembly();
  add(m.gold,washer(0,0,5.39,5.98,-1.69,-.20,.12,128));
  add(m.brass,torus(5.58,.075,-.21,96,6));
  add(m.brass,washer(0,0,0,.89,-1.85,-.91));
  add(m.blue,washer(0,0,.32,.71,-.92,-.42));
  for(let i=0;i<4;i++){
    add(m.brass,plate(polygon([[-.39,.45],[.39,.45],[.19,3],[.35,5.53],[-.35,5.53],[-.19,3]]),
      -1.54,-1.17,.064).rotateZ(i*tau/4));
  }
  for(let i=0;i<16;i++){
    const a=i*tau/16;
    add(m.copper,washer(0,0,0,.28,-.38,.006,.04,16).translate(5.72,0,0).rotateZ(a));
    add(m.steel,cap(0,0,.2,0,.045).translate(5.72,0,0).rotateZ(a));
  }
  const wheel=finish(),spring=hairspring(m.spring);
  const group=new T.Group();
  group.position.set(-7,-6.5,0);
  group.add(wheel,spring.mesh);
  return {group,setTime(seconds){
    const angle=1.28*Math.sin(tau*2.5*seconds);
    wheel.rotation.z=angle;
    spring.update(angle);
  }};
}
