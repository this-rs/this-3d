// node test/people-papillae.metrics.mjs /path/to/exports > papillae.csv
// Validate tessellation in the bind pose, before the final GPU shifts.
// Each new vertex has an uncurved reference in the same control face.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {strict as assert} from 'node:assert';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Vector3} from 'three';
import {bindKnuckles} from '../presentation/people-knuckles.js';
import {readAnatomy} from '../presentation/people-live.js';
import {refinePads} from '../presentation/people-pads.js';
import {tessellatePad} from '../presentation/people-papillae.js';

function measure({geometry:g,a,b,source,step}){
  const {attributes:{position:p,digitPad:d,digitChart:chart},index:ix}=g;
  const ref=new Float64Array(3*p.count);
  const x=new Vector3(),u=new Vector3(),v=new Vector3(),r=new Vector3();
  let flips=0,min=Infinity,max=0,peak=0;
  for(let i=0;i<p.count;i++){
    if(i<source.length)x.fromBufferAttribute(p,i).toArray(ref,3*i);
    else for(let j=0;j<3;j++)ref[3*i+j]=.5*(ref[3*a[i]+j]+ref[3*b[i]+j]);
    peak=Math.max(peak,x.fromArray(ref,3*i).distanceTo(u.fromBufferAttribute(p,i))*1000);
  }
  for(let t=0;t<ix.count;t+=3){
    const i=ix.getX(t),j=ix.getX(t+1),k=ix.getX(t+2);
    x.fromArray(ref,3*i);
    r.crossVectors(u.fromArray(ref,3*j).sub(x),v.fromArray(ref,3*k).sub(x));
    x.fromBufferAttribute(p,i);
    u.fromBufferAttribute(p,j).sub(x);
    v.fromBufferAttribute(p,k).sub(x);
    // Inspect edges in the high-resolution zone of the pulp, excluding
    // both the nail and the taper connecting to the skin of the hinge.
    if(d.getX(i)>.99&&chart.getZ(i)>.2)max=Math.max(max,u.length()*1000,v.length()*1000);
    const ratio=u.cross(v).dot(r)/r.lengthSq();
    assert(Number.isFinite(ratio));
    min=Math.min(min,ratio);
    flips+=Number(ratio<=0);
  }
  assert.equal(flips,0);
  return [p.count,ix.count/3,step,flips,...[min,max,peak].map(x=>x.toFixed(5))];
}

Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
console.log('profile;digit;vertices;triangles;spacing_mm;flips;min_signed_ratio;max_central_edge_mm;peak_arc_mm');
for(const type of ['lead','scene','extra/age/scene','extra/forte/scene','extra/muscle/scene','variante/scene']){
  const base=resolve(process.argv[2],type);
  const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(base+'.glb')).buffer,'');
  let body;
  gltf.scene.traverse(m=>{if(m.isSkinnedMesh&&m.material.name==='body')body=m;});
  bindKnuckles(body);
  const data=readAnatomy(readFileSync(base+'.anatomy.bin'));
  refinePads(body,data.links[gltf.parser.associations.get(body).primitives]);
  const {bones}=body.skeleton;
  for(const [id,bone] of bones.entries()){
    if(!/^(Left|Right)Hand(\w+3)?$/.test(bone.name))continue;
    const hand=bone.name.endsWith('Hand');
    const chart=hand?new Set(bones.flatMap((b,i)=>b.name.startsWith(bone.name)?[i]:[])):id;
    const part=tessellatePad(body.geometry,chart,hand?1.06:.105);
    assert.ok(part,bone.name);
    console.log([type,bone.name,...measure(part)].join(';'));
    part.geometry.dispose();
  }
}
