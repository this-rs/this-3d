import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {delimiter} from 'node:path';
import {readFileSync} from 'node:fs';
import {Bone,BufferAttribute,CylinderGeometry,Group,Skeleton,SkinnedMesh,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {sleeveFit} from '../presentation/people-sleeves.js';
import {createPosture} from '../presentation/people-posture.js';

function tubes(){
  const root=new Group(),arm=new Bone(),forearm=new Bone(),hand=new Bone(),collar=new Bone();
  root.add(collar);collar.add(arm);arm.add(forearm);forearm.add(hand);
  hand.position.y=forearm.position.y=-.25;
  root.updateMatrixWorld(true);
  const skeleton=new Skeleton([arm,forearm,hand,collar]);
  function tube(length,name,angle=Math.PI*2){
    const g=new CylinderGeometry(.04,.04,length,24,80,true,0,angle).translate(0,-length/2,0);
    g.clearGroups();
    const p=g.attributes.position;
    const j=new BufferAttribute(new Uint16Array(p.count*4),4);
    const w=new BufferAttribute(new Float32Array(p.count*4),4);
    for(let i=0;i<p.count;i++){
      j.setX(i,Math.floor(-p.getY(i)/.25));
      w.setX(i,1);
    }
    g.setAttribute('skinIndex',j).setAttribute('skinWeight',w);
    const mesh=new SkinnedMesh(g);
    mesh.material.name=name;
    mesh.bind(skeleton);
    return mesh;
  }
  return {tube,limb:{arm,forearm,hand,collar}};
}

test('sleeve coverage distinguishes a strap, short sleeve and full cuff without removing skin samples',()=>{
  const {tube,limb}=tubes(),body=tube(.59,'body');
  for(const [length,arc,end] of [[.5,Math.PI,0],[.16,2*Math.PI,.16],[.50,2*Math.PI,.50]]){
    const cloth=tube(length,'fabric',arc),source=body.geometry,g=source.clone();
    sleeveFit([body,cloth],[limb]).mask(body,g);
    const covered=-Math.max(...Array.from(g.index.array,i=>g.attributes.position.getY(i)));
    ok(Math.abs(covered-end)<.025);
    equal(g.attributes.position.count,source.attributes.position.count);
    ok(g.index.array.some(i=>g.attributes.position.getY(i)<-.55));
    equal(source.index.count,24*80*6);
  }
});

// THIS_3D_SLEEVE_GLB=corps/scene.glb:corps/variante/scene.glb
for(const file of process.env.THIS_3D_SLEEVE_GLB?.split(delimiter)??[]){
  test('both forearms match the clothing of '+file,async t=>{
    const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,saved));
    const data=readFileSync(file);
    const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    const meshes={};
    scene.traverse(m=>{if(m.isSkinnedMesh)meshes[m.material.name]=m;});
    const {body,sweater}=meshes;
    ok(sweater||meshes['t-shirt']);
    const source=body.geometry,original=body.skeleton.bones.slice();
    const {skinIndex:j,skinWeight:w,position:p}=source.attributes;
    for(const options of [{},{native:true},{native:true,redistribute:false}]){
      const posture=createPosture(scene,options);
      const visible=new Set(body.geometry.index.array);
      equal(body.geometry.attributes.position.count,p.count);
      equal(body.geometry.morphAttributes.position.length,2);
      equal(original.length,53);
      deepEqual(body.skeleton.bones.slice(0,53),original);
      const helpers=body.skeleton.bones.slice(53);
      equal(helpers.filter(b=>b.name.includes('ArmSocket')).length,options.redistribute===false?0:14);
      equal(helpers.filter(b=>b.name.includes('ElbowArc')).length,options.redistribute===false?0:22);
      for(const side of ['Left','Right']){
        const bone=scene.getObjectByName(side+'ForeArm'),joint=body.skeleton.bones.indexOf(bone);
        const elbow=bone.getWorldPosition(new Vector3());
        const axis=scene.getObjectByName(side+'Hand').getWorldPosition(new Vector3()).sub(elbow);
        const mid=[],digits=[],v=new Vector3();
        for(let i=0;i<p.count;i++){
          if(j.getX(i)===joint&&w.getX(i)>.99){
            const along=v.fromBufferAttribute(p,i).sub(elbow).dot(axis)/axis.lengthSq();
            if(along>.15&&along<.85)mid.push(i);
          }
          if(body.skeleton.bones[j.getX(i)].name.startsWith(side+'HandIndex'))digits.push(i);
        }
        ok(mid.length>50&&digits.length>10);
        equal(mid.filter(i=>visible.has(i)).length,sweater?0:mid.length);
        ok(digits.every(i=>visible.has(i)));
      }
      for(const reach of [0,.66,1]){
        posture.update(1,false,1.55,reach);
        scene.updateMatrixWorld(true);
        ok(Number.isFinite(body.getVertexPosition(body.geometry.index.getX(0),new Vector3()).length()));
      }
      posture.dispose();
      equal(body.geometry,source);
    }
  });
}
