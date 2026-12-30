import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPasserby} from '../presentation/people-scene.js';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,Matrix3,Matrix4,PerspectiveCamera,
  Skeleton,SkinnedMesh,Uint8BufferAttribute,Vector3} from 'three';
import {bindElbows} from '../presentation/people-elbow.js';
import {createPeopleLead} from '../presentation/people-lead.js';

test('the arc uses the elbow pivot and preserves byte weights and hand anchors',()=>{
  const root=new Group(),arm=new Bone(),forearm=new Bone(),hand=new Bone();
  root.add(arm);arm.add(forearm);forearm.add(hand);
  forearm.position.y=hand.position.y=-.3;
  const g=new BufferGeometry(),mesh=new SkinnedMesh(g);
  root.add(mesh);
  g.setAttribute('position',new Float32BufferAttribute([0,-.3,.04,0,-.27,-.04,0,-.60,.01],3));
  g.setAttribute('skinIndex',new Uint8BufferAttribute([0,1,0,0,0,1,0,0,2,0,0,0],4));
  g.setAttribute('skinWeight',new Uint8BufferAttribute([127,128,0,0,180,75,0,0,255,0,0,0],4,true));
  root.updateMatrixWorld(true);
  const original=new Skeleton([arm,forearm,hand]);
  mesh.bind(original);
  const release=bindElbows([mesh],[{arm,forearm,hand,side:1}]);
  forearm.rotation.x=-1.98;
  root.updateMatrixWorld(true);
  const centre=forearm.getWorldPosition(new Vector3());
  const sample=mesh.getVertexPosition(0,new Vector3());
  ok(Math.abs(sample.distanceTo(centre)-.04)<1e-6);
  equal(g.attributes.skinIndex.getX(2),2);
  for(let i=0;i<3;i++)equal(g.attributes.skinWeight.getX(i)+g.attributes.skinWeight.getY(i),1);
  release();
  equal(mesh.skeleton,original);
  equal(arm.children.length,1);
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
const sleeve='extra/age/scene';
test('native elbows retain surface area during flexion, pronation and overhead curls',
  {skip:!dir},t=>checkElbows(t,false));
test('both sleeves preserve orientation at maximum elbow flexion and after release',
  {skip:!dir||!existsSync(join(dir,sleeve+'.glb'))},t=>checkElbows(t,true));

async function checkElbows(t,cloth){
  const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  t.after(()=>Object.assign(globalThis,saved));
  const read=name=>readFileSync(join(dir,name));
  const model=cloth?sleeve:'lead',bytes=read(model+'.glb');
  const anatomy={wasm:new WebAssembly.Module(read('people-live.wasm')),data:read(model+'.anatomy.bin')};
  const actor=cloth?await createPasserby(bytes,createHash('sha256').update(bytes).digest('hex'),{anatomy}):
    await createPeopleLead(bytes,{anatomy});
  t.after(()=>actor.dispose());
  const camera=new PerspectiveCamera(35,1,.05,30);
  camera.position.set(-.35,1.66,1);
  let mesh;
  actor.group.traverse(m=>{if(m.material?.name===(cloth?'sweater':'body'))mesh=m;});
  const {bones,boneInverses}=mesh.skeleton;
  mesh.skeleton.computeBoneTexture();
  ok(mesh.skeleton.boneTexture.image.data.length>=bones.length*16);
  const {index,attributes:{position,skinWeight,skinIndex}}=mesh.geometry;
  const normal=(a,b,c)=>new Vector3().subVectors(b,a).cross(new Vector3().subVectors(c,a));
  for(const side of (cloth?['Left','Right','garment']:['Left','Right'])){
    const centre=name=>new Vector3().setFromMatrixPosition(
      boneInverses[bones.findIndex(b=>b.name===side+name)].clone().invert());
    const full=side==='garment',elbow=full?new Vector3():centre('ForeArm');
    const radius=full?Infinity:.3*elbow.distanceTo(centre('Arm'));
    const bind=[],triangles=[];
    for(let i=0;i<position.count;i++){
      const p=new Vector3().fromBufferAttribute(position,i);
      if(p.distanceTo(elbow)<radius)bind[i]=p;
    }
    for(let i=0;i<index.count;i+=3){
      const ids=[index.getX(i),index.getX(i+1),index.getX(i+2)];
      if(!ids.every(j=>bind[j]))continue;
      const n=normal(...ids.map(j=>bind[j]));
      if(n.length()>1e-8)triangles.push({ids,n});
    }
    ok(triangles.length>(cloth?400:1000));
    if(full)equal(triangles.length,index.count/3);
    const actions=full?[{elbow:1},{reach:1},{reach:1,elbow:.97},{squat:1}]:cloth?[{elbow:1},{elbow:0},{elbow:1}]:
      [{elbow:1},{wrist:-1},{wrist:1},{elbow:1,wrist:1},{reach:1,elbow:.97}];
    for(const action of actions){
      actor.update(camera,800,0,undefined,false,action);
      mesh.skeleton.update();
      const poses=bind.map((_,i)=>mesh.getVertexPosition(i,new Vector3()));
      const rotations=bones.map((_,i)=>new Matrix3().setFromMatrix4(
        new Matrix4().fromArray(mesh.skeleton.boneMatrices,i*16)));
      let small=0,flipped=0,large=0;
      const reference=new Vector3(),sample=new Vector3();
      for(const {ids,n} of triangles){
        const moved=normal(...ids.map(j=>poses[j]));
        const ratio=moved.length()/n.length();
        ok(Number.isFinite(ratio));
        if(ratio<.35)small++;
        if(ratio>2.5)large++;
        reference.set(0,0,0);
        for(const i of ids)for(let k=0;k<4;k++){
          sample.copy(n).applyMatrix3(rotations[skinIndex.getComponent(i,k)]);
          reference.addScaledVector(sample,skinWeight.getComponent(i,k));
        }
        if(reference.dot(moved)<0)flipped++;
      }
      if(cloth){
        equal(small+large+flipped,0,JSON.stringify({side,action,small,flipped,large}));
        continue;
      }
      const limit=action.elbow?.032:.005;
      ok(small<limit*triangles.length&&flipped<.018*triangles.length&&large<.01*triangles.length,
        JSON.stringify({side,action,small,flipped,large}));
    }
  }
}
