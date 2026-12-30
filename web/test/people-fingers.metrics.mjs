// Run with node test/people-fingers.metrics.mjs /path/to/exports > fingers.csv
// Probe the visible triangles of each finger, grouped by the first skin
// slot, preserving the original baseline after weight calibration. Boundaries shared between groups are excluded.
import {readFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Box3,PerspectiveCamera,Ray,Triangle,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createPeopleRig} from '../presentation/people-lead.js';

function intersects(a,b,ray,p){
  function edge(u,v){
    ray.origin.copy(u);
    ray.direction.subVectors(v,u).normalize();
    return ray.intersectTriangle(b.a,b.b,b.c,false,p)&&p.distanceToSquared(u)<u.distanceToSquared(v);
  }
  return edge(a.a,a.b)||edge(a.b,a.c)||edge(a.c,a.a);
}

function probe(mesh,side){
  const prefix=side+'Hand',v=()=>new Vector3();
  const names=['Palm','Thumb','Index','Middle','Ring','Pinky'];
  const {index,attributes:{skinIndex}}=mesh.geometry;
  const points=[],parts=names.map(()=>[]),tips=names.map(()=>[]);
  for(let i=0;i<skinIndex.count;i++){
    const name=mesh.skeleton.bones[skinIndex.getX(i)].name;
    if(!name.startsWith(prefix))continue;
    const k=names.indexOf(name.slice(prefix.length).replace(/\d+$/,'')||'Palm');
    if(k<0)continue;
    const point=points[i]={k,tip:name.endsWith('3'),i,p:v()};
    if(point.tip)tips[k].push(point.p);
  }
  for(let i=0;i<index.count;i+=3){
    const a=points[index.getX(i)],b=points[index.getX(i+1)],c=points[index.getX(i+2)];
    if(!a||!b||!c||a.k!==b.k||a.k!==c.k)continue;
    parts[a.k].push({tri:new Triangle(a.p,b.p,c.p),box:new Box3(),tip:a.tip||b.tip||c.tip});
  }
  const all=points.filter(Boolean),triangles=parts.flat(),ray=new Ray(),p=v();
  function count(a,b,distal=false){
    let n=0;
    for(const t of parts[a]){
      if(distal&&!t.tip)continue;
      for(const u of parts[b]){
        if(!t.box.intersectsBox(u.box))continue;
        if(intersects(t.tri,u.tri,ray,p)||intersects(u.tri,t.tri,ray,p))n++;
      }
    }
    return n;
  }
  function measure(){
    for(const a of all)mesh.getVertexPosition(a.i,a.p);
    let compressed=0,stretched=0,crossings=0;
    for(const t of triangles){
      t.box.makeEmpty().expandByPoint(t.tri.a).expandByPoint(t.tri.b).expandByPoint(t.tri.c);
      const area=t.tri.getArea();
      t.rest??=area;
      if(area<.35*t.rest)compressed++;
      if(area>2.5*t.rest)stretched++;
    }
    for(let i=2;i<=5;i++)crossings+=count(i,0,true);
    crossings+=count(1,2)+count(1,3);
    let gap=Infinity;
    // Distal vertices against the opposite pad's triangles, in both
    // directions. Vertex distances alone overestimate the remaining gap
    // on the compact, coarser pedestrian mesh.
    for(const k of [1,2]){
      for(const a of tips[k])for(const t of parts[3-k]){
        if(!t.tip||t.box.distanceToPoint(a)**2>=gap)continue;
        t.tri.closestPointToPoint(a,p);
        gap=Math.min(gap,p.distanceToSquared(a));
      }
    }
    return {side,triangles:triangles.length,compressed,stretched,crossings,padMm:Math.sqrt(gap)*1000};
  }
  function handle(socket){
    const local=socket.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const gaps=names.map(()=>Infinity);
    for(const a of all){
      const {x,y,z}=mesh.getVertexPosition(a.i,p).applyMatrix4(local).multiplyScalar(1000);
      const d=Math.max(Math.hypot(x,z)-(13+3*(y+87.5)/159),Math.abs(y+8)-79.5);
      gaps[a.k]=Math.min(gaps[a.k],d);
    }
    return gaps;
  }
  return {measure,handle};
}

export async function* fingerActors(dir){
  const mocks={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  const read=name=>readFileSync(join(dir,name));
  const camera=new PerspectiveCamera(35,1,.05,30);
  camera.position.set(-.35,1.66,1);
  try{
    const wasm=new WebAssembly.Module(read('people-live.wasm'));
    for(const file of ['lead','scene','variante/scene','extra/muscle/scene','extra/age/scene','extra/forte/scene']){
      if(file!=='lead'&&!existsSync(join(dir,file+'.glb')))continue;
      const bytes=read(file+'.glb'),data=read(file+'.anatomy.bin');
      const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
      const actor=await createPeopleRig(gltf,{anatomy:{wasm,data}});
      try{
        let body;
        actor.group.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')body=o;});
        yield {file,actor,body,camera};
      }finally{actor.dispose();}
    }
  }finally{Object.assign(globalThis,mocks);}
}

export async function* fingerMeasures(dir,steps=20){
  for await(const {file,actor,body,camera} of fingerActors(dir)){
    const hands=['Left','Right'].map(side=>probe(body,side));
    let tick=0;
    const pose=options=>actor.update(camera,800,tick++/30,undefined,false,options);
    for(const [name,action] of [
      ['closure',u=>({fingers:u})],
      ['transition',u=>({fingers:1,pinch:u})],
      ['pinch',u=>({pinch:1-u})],
    ]){
      for(let i=0;i<=steps;i++){
        const t=i/steps;
        pose(action(t));
        for(const h of hands)yield {file,name,t,...h.measure()};
      }
    }
    const socket=actor.group.getObjectByName('People grip');
    for(const tool of ['mic','lamp'])for(const lift of [0,.5,1]){
      pose({tool,lift});
      yield {file,name:tool,t:lift,...hands[1].measure(),gaps:hands[1].handle(socket)};
    }
  }
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log('fiche;cote;geste;phase;triangles;aire_inf_35;aire_sup_250;intersections;pouce_index_mm;manche_paume_mm;pouce_mm;index_mm;majeur_mm;annulaire_mm;auriculaire_mm');
  for await(const r of fingerMeasures(process.argv[2])){
    console.log([r.file,r.side,r.name,r.t,r.triangles,r.compressed,r.stretched,r.crossings,
      r.padMm.toFixed(3),...(r.gaps??Array(6).fill(null)).map(g=>g?.toFixed(3))].join(';'));
  }
}
