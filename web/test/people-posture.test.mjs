import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {AnimationMixer,Bone,BufferGeometry,Float32BufferAttribute,Group,Quaternion,Ray,Skeleton,SkinnedMesh,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {bindWalker} from '../presentation/people-lead.js';
import {createPosture} from '../presentation/people-posture.js';

const xyz=bone=>bone.getWorldPosition(new Vector3());
const rotation=bone=>bone.getWorldQuaternion(new Quaternion());

test('independent diaphragm and rib expansion follows the garment, never the arm or the face',()=>{
  const root=new Group(),bones=[];
  for(const [name,y] of [['Hips',.964],['Spine',.019],['Spine1',.108],['Spine2',.106],['Spine3',.180],['LeftArm',0]]){
    const bone=new Bone();
    bone.name=name;
    bone.position.y=y;
    (bones.at(-1)??root).add(bone);
    bones.push(bone);
  }
  root.updateMatrixWorld(true);
  const skeleton=new Skeleton(bones);
  function layer(material){
    const g=new BufferGeometry(),mesh=new SkinnedMesh(g);
    mesh.material.name=material;
    if(material==='top')mesh.material.userData.this={toile:0};
    g.setAttribute('position',new Float32BufferAttribute([0,1.266,.10,0,1.09,.10,.17,1.26,.02],3));
    g.setAttribute('normal',new Float32BufferAttribute([0,0,1,0,0,1,1,0,0],3));
    g.setAttribute('skinIndex',new Float32BufferAttribute([3,0,0,0,2,0,0,0,5,0,0,0],4));
    g.setAttribute('skinWeight',new Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
    root.add(mesh);
    mesh.bind(skeleton);
    return mesh;
  }
  const body=layer('body'),top=layer('top'),face=layer('face');
  const posture=createPosture(root);
  const vertex=(mesh,i)=>mesh.getVertexPosition(i,new Vector3());
  posture.update(.75,false);
  const [chest,abdomen]=body.morphTargetInfluences;
  ok(abdomen>chest&&chest>0);
  equal(face.morphTargetInfluences,undefined);
  const sample=vertex(body,0);
  posture.update(1.64,false);
  const full=vertex(body,0);
  ok(full.z>.107&&full.y>1.269);
  deepEqual(vertex(top,0),full);
  ok(vertex(body,1).z>.106);
  const arm=vertex(body,2);
  posture.update(.75,false);
  deepEqual(vertex(body,0),sample);
  posture.update(1.64,false,0);
  deepEqual(vertex(body,2),arm);
  ok(full.z-vertex(body,0).z>.007);
  posture.dispose();
  posture.dispose();
  deepEqual(body.geometry.morphAttributes,{});
  equal(top.morphTargetInfluences,undefined);
});

test('idle arm correction fades into the walking pose and restores the raw sample',()=>{
  const rig=new Group();
  let end=rig;
  for(const [name,x,y,z] of [['Hips',0,.964,-.002],['Spine',0,.019,-.031],['Spine1',0,.108,.009],
    ['Spine2',0,.106,-.029],['Spine3',0,.180,.001],['LeftShoulder',.025,.060,.094],
    ['LeftArm',.124,-.043,-.090],['LeftForeArm',.024,-.296,-.024],['LeftHand',.054,-.254,.092]]){
    const bone=new Bone();
    bone.name=name;
    bone.position.set(x,y,z);
    end.add(bone);
    end=bone;
  }
  const posture=createPosture(rig),elbow=end.parent;
  const raw=xyz(elbow);
  posture.update(0,false,0);
  const idle=xyz(elbow);
  ok(idle.z>raw.z+.035);
  posture.update(0,.5,0);
  ok(xyz(elbow).z>raw.z&&xyz(elbow).z<idle.z);
  posture.update(0,true,0);
  ok(xyz(elbow).distanceTo(raw)<1e-8);
  posture.update(0,false,0);
  deepEqual(xyz(elbow),idle);
  posture.dispose();
  deepEqual(xyz(elbow),raw);
});

// Cast from the outside through actual skinned thumb samples. A hit on
// the leggings before reaching the thumb means it has entered the thigh.
function thumbClearance(body,leggings,side){
  const vertices=[];
  const joints=body.geometry.attributes.skinIndex,bones=body.skeleton.bones;
  for(let i=0;i<joints.count;i++){
    if(bones[joints.getX(i)].name.startsWith(side+'HandThumb'))
      vertices.push(body.getVertexPosition(i,new Vector3()));
  }
  ok(vertices.length);
  const x=side==='Left'?1:-1;
  const ray=new Ray(new Vector3(),new Vector3(-x,0,0)),hit=new Vector3();
  const index=leggings.geometry.index.array;
  const points=Array.from({length:leggings.geometry.attributes.position.count},
    (_,i)=>leggings.getVertexPosition(i,new Vector3()));
  const ymin=Math.min(...vertices.map(v=>v.y)),ymax=Math.max(...vertices.map(v=>v.y));
  for(let i=0;i<index.length;i+=3){
    const a=points[index[i]],b=points[index[i+1]],c=points[index[i+2]];
    if(Math.max(a.y,b.y,c.y)<ymin||Math.min(a.y,b.y,c.y)>ymax)continue;
    for(const v of vertices){
      ray.origin.set(x,v.y,v.z);
      if(ray.intersectTriangle(a,b,c,false,hit))ok(x*(v.x-hit.x)>.002,side+' thumb clears clothing');
    }
  }
}

// Generate with this-game/tools/people-banc and point THIS_3D_PEOPLE_GLB
// at its lead.glb. Geometry and animation are loaded without decoding JPEGs.
const lead=process.env.THIS_3D_PEOPLE_GLB??new URL('../../../out/lead.glb',import.meta.url);
test('People lead corrects relaxed shoulders without moving a planted foot or erasing the walking swing',
  {skip:!process.env.THIS_3D_PEOPLE_GLB&&!existsSync(lead)},async t=>{
    const bytes=readFileSync(lead);
    const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,original));
    const {scene:root,animations}=await new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    const get=name=>root.getObjectByName(name);
    const mixer=new AnimationMixer(root),walk=bindWalker(root),posture=createPosture(root);
    mixer.clipAction(animations.find(a=>a.name==='rest')).play();
    const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
    const actor=createAvatar({height:()=>0,sun,light});
    t.after(()=>{posture.dispose();actor.dispose();light.dispose();});
    const meshes={};
    root.traverse(m=>{if(m.isSkinnedMesh)meshes[m.material.name]=m;});
    for(const [name,j] of [['body',0],['sports top',0],['leggings',1]]){
      const shape=meshes[name].geometry.morphAttributes.position[j];
      let excursion=0;
      for(let i=0;i<shape.count;i++)excursion=Math.max(excursion,shape.getZ(i));
      ok(excursion>.005&&excursion<.009);
    }
    const raw=xyz(get('LeftForeArm'));
    posture.update(0,false);
    ok(xyz(get('LeftForeArm')).z-raw.z>.035);
    const relaxed=xyz(get('LeftArm'));
    posture.update(1.64,false);
    ok(xyz(get('LeftArm')).y-relaxed.y>.003);
    posture.restore();
    deepEqual(xyz(get('LeftForeArm')),raw);
    for(const moving of [false,true]){
      for(let i=0;i<32;i++){
        const time=i/16,speed=moving?1.6:0;
        posture.restore();
        mixer.setTime(time);
        actor.update({x:0,z:0,base:0,yaw:0,elapsed:time,distance:time*speed,speed,swim:0});
        walk(actor.mesh.material.uniforms.joints.value,actor.soles);
        const face=meshes.face.morphTargetInfluences.slice(),head=rotation(get('Head'));
        const sides=['Left','Right'].map(side=>({
          foot:get(side+'ToeBase'),hand:get(side+'Hand'),arm:get(side+'Arm'),elbow:get(side+'ForeArm'),
        }));
        const snapshots=sides.map(({foot,hand})=>[xyz(foot),xyz(hand),rotation(hand)]);
        posture.update(time,moving);
        sides.forEach(({foot,hand,arm,elbow},j)=>{
          const [toe,wrist,pose]=snapshots[j];
          deepEqual(xyz(foot),toe);
          ok(Math.abs(xyz(arm).distanceTo(xyz(elbow))-elbow.position.length())<1e-6);
          if(moving){
            ok(xyz(hand).distanceTo(wrist)<.005);
            ok(rotation(hand).angleTo(pose)<1e-6);
          }else{
            ok(Math.abs(xyz(elbow).z-xyz(arm).z)<.022);
            ok(Math.abs(xyz(hand).x-xyz(get('Hips')).x)>.216);
          }
        });
        ok(rotation(get('Head')).angleTo(head)<1e-6);
        deepEqual(meshes.face.morphTargetInfluences,face);
        if(!moving&&(i===0||i===24)){
          root.updateMatrixWorld(true);
          for(const side of ['Left','Right'])thumbClearance(meshes.body,meshes.leggings,side);
        }
        const hand=xyz(get('LeftHand'));
        posture.update(time,moving);
        deepEqual(xyz(get('LeftHand')),hand);
        posture.restore();
        deepEqual(xyz(get('LeftHand')),snapshots[0][1]);
      }
    }
  });
