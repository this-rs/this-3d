import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {Bone,PerspectiveCamera,Vector3} from 'three';
import {bindShoulderSlide} from '../presentation/people-shoulder-slide.js';
import {createPeopleLead} from '../presentation/people-lead.js';
import {createPasserby} from '../presentation/people-scene.js';

test('shoulder patches blend independently through the arc and leave Live normals intact',()=>{
  const bones=[],fields=[];
  for(const [i,side] of ['Right','Left'].entries()){
    const collar=new Bone(),arm=new Bone(),forearm=new Bone();
    arm.name=side+'Arm';forearm.name=side+'ForeArm';
    collar.add(arm);arm.add(forearm);forearm.position.y=-.3;
    bones.push(arm,forearm);
    const k=8*i;
    fields.push({overhead:[k,.008,0,0],middle:[k,0,.006,0],forward:[k,0,0,.004]});
  }
  const slide=bindShoulderSlide({bones},fields);
  const values=new Float32Array(16),start=new Vector3(),end=new Vector3();
  for(let i=0;i<=300;i++){
    bones[0].rotation.z=-i*.01;
    values.fill(.5);
    slide(values);
    end.fromArray(values);
    if(i)ok(end.distanceTo(start)<.00025);
    else equal(end.distanceTo(new Vector3(.5,.5,.5)),0);
    start.copy(end);
    for(let k=3;k<values.length;k++)equal(values[k],.5);
  }
  ok(Math.abs(end.x-.508)<1e-6);
  bones[0].rotation.z=0;
  bones[2].rotation.x=-Math.PI/2;
  values.fill(0);slide(values);
  ok(Math.abs(values[10]-.004)<1e-6);
  for(let k=0;k<values.length;k++)if(k!==10)equal(values[k],0);
});

// Select the medial face of the upper arm in bind coordinates, including
// the adjoining rib panel. Hold the same triangles across the whole sweep.
function probe(mesh){
  const {bones,boneInverses}=mesh.skeleton;
  const centre=name=>new Vector3().setFromMatrixPosition(
    boneInverses[bones.findIndex(b=>b.name===name)].clone().invert());
  const {index,attributes:{position:p}}=mesh.geometry;
  const rest=[],samples=[],faces=[],ab=new Vector3(),ac=new Vector3();
  const area=(a,b,c)=>ab.subVectors(b,a).cross(ac.subVectors(c,a)).length();
  for(const side of ['Left','Right']){
    const socket=centre(side+'Arm'),axis=centre(side+'ForeArm').sub(socket);
    const length=axis.length(),sign=side==='Left'?1:-1;
    for(let i=0;i<p.count;i++){
      const t=(p.getY(i)-socket.y)/axis.y;
      if(t<=.065||t>=.49||Math.abs(sign*(p.getX(i)-socket.x-axis.x*t)+.1*length)>=.16*length||
          Math.abs(p.getZ(i)-socket.z-axis.z*t)>=.25*length)continue;
      rest[i]=new Vector3().fromBufferAttribute(p,i);
      samples[i]=new Vector3();
    }
  }
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    if(!rest[a]||!rest[b]||!rest[c])continue;
    const size=area(rest[a],rest[b],rest[c]);
    if(size>1e-8)faces.push({a,b,c,size});
  }
  if(!faces.length)return;
  const original=index.array.slice();
  return totals=>{
    deepEqual(mesh.geometry.index.array,original);
    samples.forEach((v,i)=>mesh.getVertexPosition(i,v));
    for(const {a,b,c,size} of faces){
      const ratio=area(samples[a],samples[b],samples[c])/size;
      ok(Number.isFinite(ratio));
      totals.count++;
      if(ratio>2.5)totals.stretched++;
      if(ratio<.35)totals.crushed++;
    }
  };
}

const dir=process.env.THIS_3D_ANATOMY_DIR;
for(const name of ['lead','scene','variante/scene','extra/age/scene','extra/muscle/scene','extra/forte/scene']){
  const file=dir&&join(dir,name);
  test('the moving axilla retains its surface through lift and descent, '+name,
    {skip:!file||!existsSync(file+'.glb')},async t=>{
      const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
      Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
      t.after(()=>Object.assign(globalThis,old));
      const bytes=readFileSync(file+'.glb');
      const anatomy={wasm:new WebAssembly.Module(readFileSync(join(dir,'people-live.wasm'))),
        data:readFileSync(file+'.anatomy.bin')};
      const actor=name==='lead'?await createPeopleLead(bytes,{anatomy}):
        await createPasserby(bytes,createHash('sha256').update(bytes).digest('hex'),{anatomy});
      t.after(()=>actor.dispose());
      const camera=new PerspectiveCamera(35,1,.05,30);
      camera.position.set(-.35,1.66,1);
      const surfaces=[];
      actor.group.traverse(m=>{if(m.geometry?.attributes.liveLink)surfaces.push(m);});
      const probes=surfaces.map(probe).filter(Boolean);
      ok(probes.length>0);
      const totals={count:0,stretched:0,crushed:0};
      for(let i=0;i<=16;i++){
        const reach=Math.sin(i*Math.PI/16);
        actor.update(camera,800,i/12,undefined,false,{reach,elbow:i<8?0:.45});
        for(const sample of probes)sample(totals);
      }
      t.diagnostic(JSON.stringify({name,...totals}));
      ok(totals.stretched<(name==='lead'?.025:.095)*totals.count);
      ok(totals.crushed<.01*totals.count);
    });
}
