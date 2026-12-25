import * as T from 'three';
import {assembly,washer,torus,tau,plate,polygon,cap} from './metalwork.js';

// Inextensible centreline between the moving collet and the fixed stud.
// Give the spiral one radial breathing mode. For each trial amplitude,
// the rest length of each chord determines its new angle by the cosine law.
function hairspring(material){
  const count=384,turns=8*tau,dr=3.99/count;
  const radii=new Float64Array(count+1),mode=new Float64Array(count+1);
  const length2=new Float64Array(count+1),phase=new Float64Array(count+1);
  const x=new Float64Array(count+1),y=new Float64Array(count+1);
  for(let i=0;i<=count;i++){
    const u=i/count;
    radii[i]=.67+dr*i;
    // Let the larger coils move more. Clamp the first and last chords
    // to maintain the tangent of the ribbon at each attachment.
    if(i>1 && i<count-1)mode[i]=32*u**3*(1-u)**2;
    if(i)length2[i]=dr*dr+2*radii[i-1]*radii[i]*(1-Math.cos(turns/count));
  }
  function centreline(angle){
    let amplitude=0;
    // Newton closure on the outer stud. The derivative below is the
    // negative angular change per unit of radial amplitude.
    for(let iteration=0;iteration<5;iteration++){
      let derivative=0,r=radii[0];
      for(let i=1;i<=count;i++){
        const next=radii[i]+amplitude*mode[i],step=next-r;
        const k=(length2[i]-step*step)/(2*r*next); // 1 - cos(delta)
        phase[i]=phase[i-1]+Math.acos(1-k);
        derivative+=(step*(mode[i]-mode[i-1])+k*(r*mode[i]+next*mode[i-1]))
          /(r*next*Math.sqrt(k*(2-k)));
        r=next;
      }
      const error=phase[count]+angle-turns;
      if(Math.abs(error)<1e-10 || iteration===4)break;
      amplitude+=error/derivative;
    }
    for(let i=0;i<=count;i++){
      const r=radii[i]+amplitude*mode[i],a=phase[i]+angle-1.36;
      x[i]=r*Math.cos(a);
      y[i]=r*Math.sin(a);
    }
  }

  const attribute=()=>new T.BufferAttribute(new Float32Array((count+1)*12),3).setUsage(T.DynamicDrawUsage);
  const xyz=attribute(),normal=attribute();
  const indices=[];
  for(let i=0;i<count;i++)for(let j=0;j<4;j++){
    const a=4*i+j,b=4*i+(j+1)%4;
    indices.push(a,b+4,b,a,a+4,b+4);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',xyz);
  geo.setAttribute('normal',normal);
  geo.setIndex(indices);
  geo.boundingSphere=new T.Sphere(new T.Vector3(0,0,-.595),4.72);
  const mesh=new T.Mesh(geo,material);
  const halfWidth=.047,halfHeight=.125,diagonal=Math.hypot(halfWidth,halfHeight);
  function update(angle){
    centreline(angle);
    for(let i=0;i<=count;i++){
      const lo=Math.max(0,i-1),hi=Math.min(count,i+1);
      const dx=x[hi]-x[lo],dy=y[hi]-y[lo],inv=1/Math.sqrt(dx*dx+dy*dy);
      const nx=dy*inv,ny=-dx*inv;
      // Sweep a fixed-width section normal to the tangent. Weight each
      // corner normal by the two adjacent face widths.
      for(let j=0;j<4;j++){
        const side=j===0||j===3?-1:1,up=j<2?-1:1;
        xyz.setXYZ(i*4+j,x[i]+side*halfWidth*nx,y[i]+side*halfWidth*ny,-.595+up*halfHeight);
        normal.setXYZ(i*4+j,side*halfHeight*nx/diagonal,side*halfHeight*ny/diagonal,up*halfWidth/diagonal);
      }
    }
    xyz.needsUpdate=normal.needsUpdate=true;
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
  return {group,setAngle(angle){
    wheel.rotation.z=angle;
    spring.update(angle);
  }};
}
