import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {delimiter} from 'node:path';
import {CylinderGeometry,Float32BufferAttribute,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

// Inspect the exported body in bind space, before any shoulder correction
// or shader. A triangle boundary can be a UV split. Weld to 0.01 mm and
// count incidence on the whole mesh before restricting to the forearm.
function topology({index,attributes:{position:p,skinIndex,skinWeight}}){
  const ids=new Map(),edges=new Map(),n=p.count;
  const dominant=skinIndex&&skinWeight&&Array.from({length:n},(_,i)=>{
    let main=0;
    for(let k=1;k<4;k++)
      if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,main))main=k;
    return skinIndex.getComponent(i,main);
  });
  const snap=x=>Math.round(x*1e5);
  const weld=Array.from({length:n},(_,i)=>{
    const key=[snap(p.getX(i)),snap(p.getY(i)),snap(p.getZ(i))].join();
    if(!ids.has(key))ids.set(key,i);
    return ids.get(key);
  });
  function edge(a,b){
    const key=Math.min(a,b)*n+Math.max(a,b);
    edges.set(key,(edges.get(key)??0)+1);
  }
  const vertex=i=>weld[index?index.getX(i):i];
  for(let i=0;i+2<(index?.count??n);i+=3){
    const a=vertex(i),b=vertex(i+1),c=vertex(i+2);
    if(a===b||a===c||b===c)continue;
    edge(a,b);edge(b,c);edge(c,a);
  }
  return (elbow,wrist,joint)=>{
    const axis=wrist.clone().sub(elbow),length=axis.length();
    ok(length>.05);
    const a=new Vector3(),b=new Vector3(),mid=new Vector3();
    let total=0,open=0,extra=0,mm=0;
    for(const [key,count] of edges){
      const i=Math.floor(key/n),j=key%n;
      // In the standing bind pose, pelvis and thigh samples can lie
      // inside the forearm cylinder. Those belong to a different shell.
      if(dominant&&dominant[i]!==joint&&dominant[j]!==joint)continue;
      a.fromBufferAttribute(p,i);
      b.fromBufferAttribute(p,j);
      mid.addVectors(a,b).multiplyScalar(.5).sub(elbow);
      const t=mid.dot(axis)/(length*length);
      // Exclude the two joint caps and the nearby torso.
      if(t<.055||t>.945||mid.addScaledVector(axis,-t).length()>.30*length)continue;
      total++;
      if(count===1){open++;mm+=a.distanceTo(b)*1000;}
      if(count>2)extra++;
    }
    return {total,open,extra,mm:Math.round(mm)};
  };
}

test('forearm probe joins UV splits but detects a missing quad inside the sleeve',()=>{
  const g=new CylinderGeometry(.04,.04,.28,12,6,true);
  const check=joint=>topology(g)(new Vector3(0,.14,0),new Vector3(0,-.14,0),joint);
  equal(check().open,0);
  const index=Array.from(g.index.array);
  index.splice(6*3,6);
  g.setIndex(index);
  equal(check().open,4);
  const repeat=values=>new Float32BufferAttribute(Array(g.attributes.position.count).fill(values).flat(),4);
  g.setAttribute('skinIndex',repeat([2,4,0,0]));
  g.setAttribute('skinWeight',repeat([.2,.8,0,0]));
  equal(check(4).open,4);
  equal(check(2).total,0);
});

// THIS_3D_FOREARM_GLB=lead.glb:scene.glb:other/scene.glb node test/people-forearm.test.mjs
const files=process.env.THIS_3D_FOREARM_GLB?.split(delimiter)??[];
for(const file of files)test('continuous skin on both forearms of '+file,async t=>{
  const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  t.after(()=>Object.assign(globalThis,saved));
  const data=readFileSync(file);
  const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
  let mesh;
  scene.traverse(m=>{if(m.isSkinnedMesh&&m.material.name==='body')mesh=m;});
  ok(mesh,'missing body');
  ok(mesh.geometry.attributes.skinIndex&&mesh.geometry.attributes.skinWeight,'missing skin weights');
  const {bones,boneInverses}=mesh.skeleton;
  const joint=name=>new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(b=>b.name===name)].clone().invert());
  const check=topology(mesh.geometry);
  const reports=['Left','Right'].map(side=>({side,...check(joint(side+'ForeArm'),joint(side+'Hand'),
    bones.findIndex(b=>b.name===side+'ForeArm'))}));
  t.diagnostic(JSON.stringify(reports));
  for(const {side,total,open,extra} of reports){
    ok(total>0,side+' has no skin');
    equal(open,0,side+' boundary edges');
    equal(extra,0,side+' non-manifold edges');
  }
});
