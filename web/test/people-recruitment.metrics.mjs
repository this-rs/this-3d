// Run with node test/people-recruitment.metrics.mjs /path/to/exports [surface.json] > relief.csv
// Compare at the exact same bone transforms. Subtract the static tissue
// solution without recruitment from the equilibrium actually read by the
// renderer. Hold the cloth correction fixed in the two evaluations.
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';
import {Mesh,PerspectiveCamera,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createPeopleRig} from '../presentation/people-lead.js';
import {liveSolver,linkDelta} from '../presentation/people-live.js';

const dir=process.argv[2],read=name=>readFileSync(join(dir,name));
const wasm=new WebAssembly.Module(read('people-live.wasm'));
const v=()=>new Vector3();
const camera=new PerspectiveCamera(35,1,.05,30);
camera.position.set(-.35,1.66,1);
Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});

// Optionally record the same material points in every right forearm pose
// for the inspection tool. Keep signed micrometres and unscaled geometry.
const surfaces=Object.create(null);
function relief(mesh,side,arm,reference,active,surface){
  const {geometry:{index,attributes:{position:p,skinIndex,liveLink,clothContact,jointOffset}},skeleton:{bones,boneInverses}}=mesh;
  const bone=name=>v().setFromMatrixPosition(boneInverses[bones.findIndex(b=>b.name===side+name)].clone().invert());
  const base=bone(arm?'Arm':'ForeArm'),axis=bone(arm?'ForeArm':'Hand').sub(base);
  const positions=[],delta=[],normal=[],q=v();
  const names=arm?['Arm','ElbowArc','ShoulderArc']:['ForeArm','ElbowArc'];
  const selected=bones.map(b=>names.some(n=>b.name.startsWith(side+n)));
  function sample(i,solution){
    const s=Mesh.prototype.getVertexPosition.call(mesh,i,v());
    mesh.applyBoneTransform(i,s.add(linkDelta(liveLink.array,i,solution,0,q)));
    if(clothContact)s.add(q.fromBufferAttribute(clothContact,i));
    if(jointOffset)s.add(q.fromBufferAttribute(jointOffset,i));
    return s;
  }
  for(let i=0;i<p.count;i++){
    if(!selected[skinIndex.getX(i)])continue;
    const t=q.fromBufferAttribute(p,i).sub(base).dot(axis)/axis.lengthSq();
    if(t<.2||t>.8)continue;
    const posed=mesh.getVertexPosition(i,v());
    // Catch a reader that stopped using the activated solution.
    assert.ok(posed.distanceTo(sample(i,active))<1e-6);
    positions[i]=sample(i,reference);
    delta[i]=posed.sub(positions[i]);
    normal[i]=v();
  }
  const u=v(),w=v();
  const visible=surface?[]:null;
  let area0=0,area1=0;
  for(let j=0;j<index.count;j+=3){
    const a=index.getX(j),b=index.getX(j+1),c=index.getX(j+2);
    if(!normal[a]||!normal[b]||!normal[c])continue;
    const n=u.subVectors(positions[b],positions[a]).cross(w.subVectors(positions[c],positions[a]));
    if(n.lengthSq()>1e-16)visible?.push(a,b,c);
    for(const i of [a,b,c])normal[i].add(n);
    area0+=n.length();
    u.subVectors(positions[b],positions[a]).add(delta[b]).sub(delta[a]);
    w.subVectors(positions[c],positions[a]).add(delta[c]).sub(delta[a]);
    area1+=u.cross(w).length();
  }
  const radial=[];
  normal.forEach((n,i)=>{if(n.lengthSq()>1e-16)radial.push(1000*delta[i].dot(n.normalize()));});
  if(!radial.length)return;
  if(surface){
    const map=new Map();
    for(const i of visible){
      if(!map.has(i)){
        map.set(i,surface.um.length);
        const point=q.copy(positions[i]).add(delta[i]);
        for(const x of point.toArray())surface.positions.push(Math.round(1e5*x));
        surface.um.push(Math.round(1e6*delta[i].dot(normal[i])));
      }
      surface.triangles.push(map.get(i));
    }
  }
  radial.sort((a,b)=>a-b);
  const percentile=t=>radial[Math.floor(t*(radial.length-1))];
  const values=[percentile(0),percentile(.05),percentile(.95),percentile(1),100*(area1/area0-1)];
  assert.ok(values.every(Number.isFinite));
  return [radial.length,...values.map(x=>+x.toPrecision(6))];
}

console.log('fiche;cote;matiere;geste;zone;sommets;min_mm;p05_mm;p95_mm;max_mm;variation_aire_pct');
for(const file of ['lead','scene','variante/scene','extra/muscle/scene','extra/age/scene','extra/forte/scene']){
  if(file!=='lead'&&!existsSync(join(dir,file+'.glb')))continue;
  const data=read(file+'.anatomy.bin'),solver=liveSolver(wasm,data);
  assert.ok(solver.dynamic,'This measurement requires People Live step()');
  const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(read(file+'.glb')).buffer,'');
  const actor=await createPeopleRig(gltf,{anatomy:{wasm,data}});
  try{
    const meshes=[];
    actor.group.traverse(m=>{if(m.geometry?.attributes.liveLink)meshes.push(m);});
    for(const [name,pose] of Object.entries({
      repos:{},index:{digits:{index:1}},auriculaire:{digits:{pinky:1}},quatre:{fingers:1,digits:{thumb:0}},
      poing:{fingers:1},pince:{pinch:1},coude:{elbow:1},
    })){
      actor.update(camera,800,0,undefined,false,pose);
      const arm=name==='coude';
      meshes[0].skeleton.bones.slice(0,53).forEach((b,i)=>b.quaternion.toArray(solver.input,i*4));
      const reference=solver.sample().slice(),active=solver.sample(0);
      for(const side of ['Left','Right']){
        let surface;
        if(process.argv[3]&&side==='Right'&&!arm){
          surfaces[file]??={};
          surface=surfaces[file][name]={positions:[],triangles:[],um:[]};
        }
        let max=-Infinity;
        for(const m of meshes){
          const row=relief(m,side,arm,reference,active,surface);
          if(!row)continue;
          max=Math.max(max,row[4]);
          console.log([file,side,m.material.name,name,arm?'bras':'avant-bras',...row].join(';'));
        }
        if(name==='quatre'||name==='coude')assert.ok(max>.01,[file,side,name,max].join(' '));
      }
    }
  }finally{actor.dispose();}
}
if(process.argv[3])writeFileSync(process.argv[3],JSON.stringify(surfaces));
