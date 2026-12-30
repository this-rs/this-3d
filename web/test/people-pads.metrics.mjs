// node test/people-pads.metrics.mjs /path/to/exports [previous-pads.mjs] > pads.csv
// Compare convex silhouette turns in the bind pose, independent of lighting
// and vertex normals. Each view records the largest exterior angle in the
// last 38% of the distal phalanx. The sections include edge intersections,
// not just vertices close to the cutting plane.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {readAnatomy} from '../presentation/people-live.js';
import {bindKnuckles} from '../presentation/people-knuckles.js';
import {refinePads} from '../presentation/people-pads.js';

function turns(a,b,c){return (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);}
function hull(points,valid=()=>true){
  function half(list){
    const chain=[];
    for(const p of list){
      while(chain.length>1&&turns(chain.at(-2),chain.at(-1),p)<=1.e-13)chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  }
  points.sort((a,b)=>a.x-b.x||a.y-b.y);
  const poly=[...half(points),...half(points.reverse())];
  assert.ok(poly.length>=3);
  let angle=0,area=0;
  for(let i=0;i<poly.length;i++){
    const a=poly[(i+poly.length-1)%poly.length],b=poly[i],c=poly[(i+1)%poly.length];
    if(valid(b)){
      const r=Math.atan2(turns(a,b,c),(b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y));
      angle=Math.max(angle,r*180/Math.PI);
    }
    area+=b.x*c.y-c.x*b.y;
  }
  assert.ok(angle>0&&area>0);
  return {angle,area:.5*area};
}

function measure(body,id){
  const {boneInverses}=body.skeleton;
  const {index,attributes:{skinIndex:j,position:p}}=body.geometry;
  const at=i=>new Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
  const points=[],tip=[],edges=[];
  for(let i=0;i<p.count;i++){
    const k=j.getX(i);
    if(k<id-2||k>id)continue;
    const a=new Vector3().fromBufferAttribute(p,i);
    points[i]=a;
    if(k===id)tip.push(a);
  }
  for(let i=0;i<index.count;i+=3){
    const a=points[index.getX(i)],b=points[index.getX(i+1)],c=points[index.getX(i+2)];
    if(!a||!b||!c)continue;
    edges.push([a,b],[b,c],[c,a]);
  }
  function frame(origin,axis){
    axis.normalize();
    const x=axis.clone().cross(new Vector3(0,0,1)).normalize(),z=axis.clone().cross(x);
    return p=>{
      const a=p.clone().sub(origin).multiplyScalar(1000);
      return new Vector3(a.dot(x),a.dot(axis),a.dot(z));
    };
  }
  const project=frame(at(id),at(id).sub(at(id-1)));
  const pad=tip.map(project),end=Math.max(...pad.map(p=>p.y)),angles=[];
  for(let i=0;i<16;i++){
    const a=Math.PI*i/16;
    const view=pad.map(p=>({x:p.x*Math.cos(a)+p.z*Math.sin(a),y:p.y}));
    angles.push(hull(view,p=>p.y>.62*end).angle);
  }
  function section(transform,y){
    const pts=[];
    for(const [u,v] of edges){
      const a=transform(u),b=transform(v);
      if((a.y>y)===(b.y>y))continue;
      const r=(y-a.y)/(b.y-a.y);
      pts.push({x:a.x+(b.x-a.x)*r,y:a.z+(b.z-a.z)*r});
    }
    return hull(pts);
  }
  const cuts=[id-2,id-1].map(k=>{
    const axis=at(k+1).sub(at(k));
    return section(frame(at(k),axis.clone()),500*axis.length());
  });
  for(const t of [.5,.85])cuts.push(section(project,t*end));
  return [pad.length,end,angles.reduce((x,y)=>x+y)/16,Math.max(...angles),
    ...cuts.map(c=>c.angle),...cuts.map(c=>c.area)];
}

const paths=['lead','scene','variante/scene','extra/muscle/scene','extra/age/scene','extra/forte/scene'];
Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
const previous=process.argv[3]?(await import(pathToFileURL(resolve(process.argv[3])))).refinePads:(_,links)=>links;
const sections=['prox50','mid50','dist50','dist85'];
console.log(['actor','digit','version','tip_vertices','length_mm','turn_mean_deg','turn_max_deg',
  ...sections.map(s=>s+'_deg'),...sections.map(s=>s+'_mm2'),'max_shift_mesh_mm'].join(';'));
for(const path of paths){
  const base=resolve(process.argv[2],path);
  const data=readAnatomy(readFileSync(base+'.anatomy.bin'));
  const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(base+'.glb')).buffer,'');
  let body;
  gltf.scene.traverse(m=>{if(m.isSkinnedMesh&&m.material.name==='body')body=m;});
  const links=data.links[gltf.parser.associations.get(body).primitives];
  bindKnuckles(body);
  const source=body.geometry;
  for(const [version,run] of [[process.argv[3]?'before':'native',previous],['after',refinePads]]){
    body.geometry=source.clone();
    const correspondence=run(body,links);
    const {position:p}=body.geometry.attributes,rest=source.attributes.position;
    assert.equal(correspondence.length,4*p.count);
    assert.deepEqual(correspondence.subarray(0,links.length),links);
    for(const key of ['uv','skinIndex','skinWeight','digitChart','digitPad']){
      const original=source.attributes[key].array;
      assert.deepEqual(body.geometry.attributes[key].array.subarray(0,original.length),original);
    }
    let peak=0;
    const a=new Vector3(),b=new Vector3();
    for(let i=0;i<rest.count;i++)peak=Math.max(peak,a.fromBufferAttribute(p,i).distanceTo(b.fromBufferAttribute(rest,i)));
    assert.ok(peak<.00051);
    for(const [id,bone] of body.skeleton.bones.entries())if(/^(Left|Right)Hand\w+3$/.test(bone.name)){
      const values=[...measure(body,id),peak*1000];
      console.log([path,bone.name,version,...values.map(x=>+x.toFixed(5))].join(';'));
    }
  }
}
