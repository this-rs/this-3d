import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,Group,Matrix4,PerspectiveCamera,Vector2,Vector4} from 'three';
import {bindHandLight,linkHandLight} from '../presentation/people-hand-light.js';

function setup(){
  const rig=new Group(),bones=[],rows=[],start=new Vector2();
  for(const [side,name] of ['Left','Right'].entries()){
    const wrist=new Bone();
    wrist.name=name+'Hand';
    wrist.position.x=side?.1:-.1;
    bones.push(wrist);
    rig.add(wrist);
    start.setComponent(side,bones.length);
    for(let i=0;i<5;i++){
      let parent=wrist;
      for(let j=0;j<3;j++){
        const joint=new Bone();
        joint.position.set(j?0:.018*i,j?.020:.076,0);
        parent.add(joint);
        bones.push(joint);
        rows.push(new Vector4(.33,18,8,.45));
        parent=joint;
      }
    }
  }
  rig.updateMatrixWorld(true);
  const inverse=bones.map(b=>new Matrix4().copy(b.matrixWorld).invert());
  const mesh={skeleton:{bones,boneInverses:inverse},material:{}};
  const field=bindHandLight(mesh,{digitAxes:{value:rows},digitStart:{value:start},
    palmScale:{value:new Vector2(1,1)}});
  const camera=new PerspectiveCamera(60,1,.01,100);
  function draw(distance=1,material=mesh.material){
    rig.updateMatrixWorld(true);
    camera.position.z=distance;
    camera.updateMatrixWorld();
    material.onBeforeRender(null,null,camera);
    return field.uniform.value.map(v=>v.clone());
  }
  return {draw,rig,mesh,field};
}

test('finger light follows the distal bone in camera millimetres and is shared with the nail',()=>{
  const {draw,mesh,field}=setup();
  const nail={};
  equal(linkHandLight(nail,mesh.material),field);
  const rest=draw();
  equal(rest.length,42);
  ok(rest.every(v=>v.w>0 && v.z===-1000));
  const tip=4;
  ok(Math.abs(rest[tip].y-(116+18-.91*8*.86))<1e-5);
  mesh.skeleton.bones[3].rotation.x=Math.PI/2;
  const bent=draw(1,nail);
  ok(bent[tip].z>-990);
  ok(Math.abs(bent[tip].y-116)<1e-6);
  deepEqual(bent.slice(5),rest.slice(5));
  deepEqual(draw(),bent);
});

test('both hands release the distant light field and recover after world motion',()=>{
  const {draw,rig}=setup();
  const near=draw(),far=draw(45);
  equal(far[0].w,0);
  equal(far[21].w,0);
  rig.scale.setScalar(1.25);
  rig.position.z=.2;
  const moved=draw(1.2);
  for(const i of [0,4,21,41]){
    ok(Math.abs(moved[i].w-1.25*near[i].w)<1e-6);
    ok(Math.abs(moved[i].z-near[i].z)<1e-6);
  }
  equal(linkHandLight({},{}),undefined);
});
