import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PerspectiveCamera,Ray,Triangle,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {createPeopleLead} from '../presentation/people-lead.js';

// Track the same skin samples through the pose. A ray at a fixed height
// in the posed mesh can hit the chin instead of the throat during flexion.
function neckProbe(root){
  root.updateMatrixWorld(true);
  const chest=root.getObjectByName('Spine3'),bind=chest.matrixWorld.clone();
  const triangles=[],layers=[];
  root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh||!['face','head','body'].includes(mesh.material.name))return;
    const {index,attributes:{position}}=mesh.geometry,points=[];
    for(let i=0;i<position.count;i++){
      const p=new Vector3().fromBufferAttribute(position,i).multiplyScalar(1000);
      if(Math.abs(p.x)<65&&p.y>1400&&p.y<1550&&p.z>0&&p.z<75)points[i]=p;
    }
    for(let i=0;i<index.count;i+=3){
      const a=points[index.getX(i)],b=points[index.getX(i+1)],c=points[index.getX(i+2)];
      if(a&&b&&c)triangles.push({a,b,c,body:mesh.material.name==='body'});
    }
    layers.push({mesh,points});
  });
  const ray=new Ray(new Vector3(),new Vector3(0,0,-1)),hit=new Vector3();
  function sample(x,y,track=false){
    ray.origin.set(x,y,120);
    let skin=false,body=false,front=-Infinity,point;
    for(const {a,b,c,body:torso} of triangles){
      if(y<Math.min(a.y,b.y,c.y)||y>Math.max(a.y,b.y,c.y))continue;
      if(!ray.intersectTriangle(a,b,c,false,hit)||hit.z<=0)continue;
      if(torso)body=true;else skin=true;
      if(track&&hit.z>front){
        front=hit.z;
        const w=Triangle.getBarycoord(hit,a,b,c,new Vector3());
        point=()=>a.clone().multiplyScalar(w.x).addScaledVector(b,w.y).addScaledVector(c,w.z);
      }
    }
    return {point,covered:skin||body,overlap:skin&&body};
  }
  // The interval is specific to the 1.72 m runner. Keep one sample
  // every half millimetre up to the underside of the jaw (1524 mm).
  const line=Array.from({length:107},(_,i)=>sample(0,1471+i*.5,true).point);
  ok(line.every(Boolean),'missing skin in the bind pose');
  return label=>{
    const inverse=chest.matrixWorld.clone().invert().premultiply(bind);
    for(const {mesh,points} of layers){
      const local=inverse.clone().multiply(mesh.matrixWorld);
      points.forEach((p,i)=>mesh.getVertexPosition(i,p).applyMatrix4(local).multiplyScalar(1000));
    }
    for(const x of [-30,-15,0,15,30]){
      let overlap=0;
      for(let y=1438;y<=1474;y++){
        const section=sample(x,y);
        ok(section.covered,label+' gap at '+x+', '+y+' mm');
        if(section.overlap)overlap++;
      }
      ok(overlap>=10,label+' insufficient overlap at '+x+' mm');
    }
    const a=line[0](),b=line.at(-1)(),dy=b.y-a.y,dz=b.z-a.z;
    const residual=line.map(at=>{
      const p=at();
      return (dy*(p.z-a.z)-dz*(p.y-a.y))/Math.hypot(dy,dz);
    });
    // Signed perpendicular distance in the sagittal plane. Leave room
    // for the shallow hollow as the runner tilts her head in stride.
    const low=Math.min(...residual),high=Math.max(...residual);
    ok(low>=-2.95&&high<=2.5,label+' neck deviations '+low+' to '+high+' mm');
  };
}

const file=process.env.THIS_3D_NECK_GLB;
test('quartier runner keeps a continuous neckline and a smooth throat after skinning',{skip:!file},async t=>{
  const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  t.after(()=>Object.assign(globalThis,original));
  const lead=await createPeopleLead(readFileSync(file)),camera=new PerspectiveCamera(35,1,.05,30);
  t.after(()=>lead.dispose());
  camera.position.set(0,1.66,1);
  const check=neckProbe(lead.group);
  let time=0;
  for(const name of [...lead.expressions,'rest']){
    lead.play(name);
    lead.update(camera,800,time+=.16);
    check(name+' onset');
    lead.update(camera,800,time+=1.34);
    check(name);
  }
  for(const breath of [0,1,2]){
    lead.update(camera,800,time+=.52,undefined,false,{breath});
    check('breath '+breath);
  }
  for(const text of ['a','o','b','f']){
    lead.update(camera,800,time+=.1,undefined,false,{text,elapsed:.055});
    check('speech '+text);
  }
  lead.update(camera,800,time+=.1,undefined,false,{jaw:1});
  check('open jaw');
  lead.update(camera,800,time+=.1,undefined,false,{tool:'mic',lift:1});
  check('mic');
  const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
  const actor=createAvatar({height:()=>0,sun,light});
  t.after(()=>{actor.dispose();light.dispose();});
  let distance=0;
  for(const speed of [1.4,4.7])for(let i=0;i<=30;i++){
    distance+=speed/30;
    actor.update({x:0,z:-distance,base:0,yaw:0,elapsed:time+=1/30,distance,speed,swim:0});
    lead.update(camera,800,time,actor,true);
    if(i%10===0)check('stride '+speed+' m/s '+i);
  }
});
