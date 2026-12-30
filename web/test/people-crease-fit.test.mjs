import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,PerspectiveCamera,Skeleton,SkinnedMesh,
  Uint8BufferAttribute,Vector3} from 'three';
import {bindElbows} from '../presentation/people-elbow.js';
import {createPeopleLead} from '../presentation/people-lead.js';
import {createPasserby} from '../presentation/people-scene.js';

test('adjacent sleeve and rib panels keep separate attachments in deep flexion',()=>{
  const root=new Group(),bones=['Spine','LeftArm','LeftForeArm','LeftHand'].map(name=>{
    const b=new Bone();b.name=name;return b;
  });
  const [,arm,forearm,hand]=bones;
  bones.forEach((b,i)=>(i?bones[i-1]:root).add(b));
  forearm.position.y=hand.position.y=-.3;
  const p=[],w=[],j=[],tri=[];
  for(const sleeve of [false,true])for(let i=0;i<5;i++)for(let k=0;k<5;k++){
    const a=p.length/3;
    p.push(.02+i*.004+(sleeve?.001:0),-.30+k*.003,.025);
    const armWeight=i===2&&k===2?130:sleeve?255:0;
    w.push(255-armWeight,armWeight,0,0);
    j.push(0,1,2,0);
    if(k&&i)tri.push(a-6,a-5,a-1,a-5,a,a-1);
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('skinWeight',new Uint8BufferAttribute(w,4,true));
  g.setAttribute('skinIndex',new Uint8BufferAttribute(j,4));
  g.setIndex(tri);
  const cloth=new SkinnedMesh(g);
  root.add(cloth);root.updateMatrixWorld(true);
  cloth.bind(new Skeleton(bones));
  const release=bindElbows([cloth],[{arm,forearm,hand,side:1}]);
  forearm.rotation.x=-1.9;root.updateMatrixWorld(true);
  const delta=i=>cloth.getVertexPosition(i,new Vector3()).distanceTo(new Vector3().fromBufferAttribute(g.attributes.position,i));
  ok(delta(12)<1e-6);
  ok(delta(37)>.01);
  release();
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
for(const name of ['lead','scene','variante/scene','extra/age/scene','extra/muscle/scene','extra/forte/scene']){
  const file=dir&&join(dir,name);
  test('the neck stays open in rotation and overhead reach, '+name,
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
      const mesh=surfaces.find(m=>m.material.name==='body');
      const {bones,boneInverses}=mesh.skeleton;
      const centre=n=>new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(b=>b.name===n)].clone().invert());
      const neck=centre('Neck'),head=centre('Head');
      for(const {geometry} of surfaces){
        const w=geometry.attributes.skinWeight;
        for(let i=0;i<w.count;i++)ok(Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1)<1e-6);
      }
      const {index,attributes:{position:p}}=mesh.geometry,points=[],triangles=[];
      for(let i=0;i<p.count;i++){
        const a=new Vector3().fromBufferAttribute(p,i);
        if(Math.abs(a.x-neck.x)<.085&&a.y>neck.y-.045&&a.y<head.y&&a.z<neck.z+.02)points[i]=a;
      }
      const ab=new Vector3(),ac=new Vector3();
      const area=(a,b,c)=>ab.subVectors(b,a).cross(ac.subVectors(c,a)).length();
      for(let j=0;j<index.count;j+=3){
        const a=index.getX(j),b=index.getX(j+1),c=index.getX(j+2);
        if(!points[a]||!points[b]||!points[c])continue;
        const size=area(points[a],points[b],points[c]);
        if(size>1e-8)triangles.push({a,b,c,size});
      }
      ok(triangles.length>50);
      for(const pose of [{reach:1},{neck:-1},{neck:1},{nod:1}]){
        actor.update(camera,800,0,undefined,false,pose);
        const sample=points.map((_,i)=>mesh.getVertexPosition(i,new Vector3()));
        let compressed=0;
        for(const {a,b,c,size} of triangles){
          const ratio=area(sample[a],sample[b],sample[c])/size;
          ok(Number.isFinite(ratio));
          if(ratio<.35)compressed++;
        }
        t.diagnostic(JSON.stringify({name,pose,compressed,faces:triangles.length}));
        if(pose.reach)equal(compressed,0);
        else ok(compressed<=1);
      }
    });
}
