import {test} from 'node:test';
import {deepEqual,equal,ok,match} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Matrix4,ShaderLib,Vector3} from 'three';
import {bindFingerProjection} from '../presentation/people-finger-project.js';
import {fingerActors} from './people-fingers.metrics.mjs';

const vec=()=>new Vector3();

test('the skin constraint preserves UV twins, orientation, the motion cap and the resting pose',()=>{
  const geometry=new BufferGeometry(),b=new Bone();
  b.name='RightHandRing2';
  b.rotation.z=.6;
  b.updateMatrixWorld(true);
  const position=new Float32BufferAttribute([0,0,0,.008,0,0,0,.001,0,0,0,0],3);
  geometry.setAttribute('position',position);
  geometry.setAttribute('skinIndex',new Float32BufferAttribute(new Float32Array(16),4));
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(Array(4).fill([1,0,0,0]).flat(),4));
  geometry.setAttribute('liveLink',new Float32BufferAttribute(new Float32Array(16),4));
  geometry.setIndex([0,1,2]);
  const mesh={geometry,skeleton:{bones:[b],boneInverses:[new Matrix4()]},
    bindMatrixInverse:new Matrix4(),bindMatrix:new Matrix4()};
  const sample=(_,i,delta,offset,out)=>i===2?out.copy(delta):out.set(0,0,0);
  const binding=bindFingerProjection(mesh,sample);
  const {fingerOffset:offset,fingerTurn:turn}=geometry.attributes;
  const displacement=i=>vec().fromBufferAttribute(offset,i);
  for(const delta of [vec().set(0,-.0012,.00015),vec().set(0,.002,.001)]){
    binding.update(delta);
    const [a,c,d]=[0,1,2].map(i=>{
      const u=displacement(i);
      ok(u.length()<=.00200001);
      return vec().fromBufferAttribute(position,i).add(sample(null,i,delta,0,vec())).applyMatrix4(b.matrixWorld).add(u);
    });
    const normal=c.sub(a).cross(d.sub(a));
    ok(normal.z>0&&normal.length()>8e-6*.35&&normal.length()<8e-6*2.5);
    ok(displacement(0).length()>0);
    deepEqual(displacement(0),displacement(3));
    ok(turn.array.some(x=>x!==0));
  }
  binding.update(vec().set(0,.02,0));
  const maximum=Math.max(...[0,1,2].map(i=>displacement(i).length()));
  ok(Math.abs(maximum-.002)<1e-8);
  b.quaternion.identity();
  binding.update(vec());
  ok(offset.array.every(x=>x===0)&&turn.array.every(x=>x===0));
  deepEqual([...geometry.index.array],[0,1,2]);
  binding.dispose();
  equal(geometry.hasAttribute('fingerOffset'),false);
  equal(geometry.hasAttribute('fingerTurn'),false);
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('projected skin follows the active hand between tissue ticks and in both shadow passes',
  {skip:!dir},async()=>{
    for await(const {body,camera,actor} of fingerActors(dir)){
      const {geometry,skeleton}=body;
      const {fingerOffset:offset,fingerTurn:turn,skinIndex,skinWeight}=geometry.attributes;
      const pose=(t,side,squeeze)=>actor.update(camera,800,t,undefined,false,{side,squeeze,tissueInterval:.2});
      pose(0,'right',1);
      const shader={...ShaderLib.standard,uniforms:{}};
      body.material.onBeforeCompile(shader);
      match(shader.vertexShader,/#include <skinnormal_vertex>\s+vec3 fingerSwing=cross\(fingerTurn,objectNormal\)/);
      for(const [material,source] of [[body.material,ShaderLib.standard],[body.customDepthMaterial,ShaderLib.depth],
        [body.customDistanceMaterial,ShaderLib.distance]]){
        const pass={...source,uniforms:{}};
        material.onBeforeCompile(pass);
        match(pass.vertexShader,/#include <skinning_vertex>\s*transformed\+=fingerOffset;/);
      }
      function check(side){
        let n=0;
        for(let i=0;i<offset.count;i++){
          const length=vec().fromBufferAttribute(offset,i).length();
          ok(length<=.00200001);
          if(!length)continue;
          const bone=skeleton.bones[skinIndex.getX(i)].name;
          if(bone===side+'ForeArm'){
            ok(length<=.00030001);
            ok([1,2,3].some(k=>skinWeight.getComponent(i,k)>0&&
              skeleton.bones[skinIndex.getComponent(i,k)].name.startsWith(side+'Hand')&&
              /[123]$/.test(skeleton.bones[skinIndex.getComponent(i,k)].name)));
          }else{
            ok(bone.startsWith(side+'Hand'));
            n++;
          }
        }
        ok(n>0&&turn.array.some(v=>v!==0));
      }
      check('Right');
      pose(1/60,'left',1);
      check('Left');
      pose(2/60,'left',0);
      ok(offset.array.every(x=>x===0)&&turn.array.every(x=>x===0));
      break;
    }
  });

test('palmar cushions and dorsal tendons follow their own chains in the moving wrist frame',()=>{
  const geometry=new BufferGeometry(),wrist=new Bone();
  wrist.name='LeftHand';
  const bones=[wrist];
  for(const [name,x,y] of [['Thumb',24,23],['Index',20,80],['Middle',0,79],['Ring',-19,72],['Pinky',-36,61]]){
    let parent=wrist;
    for(let i=1;i<=3;i++){
      const b=new Bone();
      b.name=wrist.name+name+i;
      if(i===1)b.position.set(x*.001,y*.001,0);
      else b.position.y=.033;
      parent.add(b);
      parent=b;
      bones.push(b);
    }
  }
  wrist.updateMatrixWorld(true);
  const position=[],normal=[],skinIndex=[],skinWeight=[],faces=[];
  for(const [x,z] of [[20,-16],[-28,-16],[-5,-16],[0,11]]){
    const j=position.length/3;
    for(const [dx,dy] of [[0,0],[3,0],[0,3]]){
      position.push(.001*(x+dx),.001*(34+dy),.001*z);
      normal.push(0,0,Math.sign(z));
      skinIndex.push(0,10,0,0);
      skinWeight.push(.96,.04,0,0);
    }
    faces.push(j,j+(z<0?2:1),j+(z<0?1:2));
  }
  geometry.setIndex(faces);
  for(const [name,data,k] of [['position',position,3],['normal',normal,3],['skinIndex',skinIndex,4],
    ['skinWeight',skinWeight,4],['liveLink',new Float32Array(skinWeight.length),4]]){
    geometry.setAttribute(name,new Float32BufferAttribute(data,k));
  }
  const skeleton={bones,boneInverses:bones.map(b=>b.matrixWorld.clone().invert())};
  const mesh={geometry,skeleton,bindMatrixInverse:new Matrix4(),bindMatrix:new Matrix4()};
  const projection=bindFingerProjection(mesh,(_,i,data,k,out)=>out.set(0,0,0));
  const pose=(thumb,little,middle)=>{
    bones[1].rotation.x=-thumb;
    bones[13].rotation.x=-little;
    bones[7].rotation.x=-middle;
    wrist.updateMatrixWorld(true);
    projection.update();
    return [0,3,6,9].map(i=>vec().fromBufferAttribute(geometry.attributes.fingerOffset,i)
      .applyQuaternion(wrist.quaternion.clone().invert()).z*1000);
  };
  const raised=pose(.7,0,0);
  ok(raised[0]<-.35&&Math.abs(raised[1])<.01&&raised[2]>.04&&Math.abs(raised[3])<.01);
  ok(pose(.3,0,0)[0]>raised[0]);
  // Bring the index pad to the thumb cushion. Tissue at this patch
  // must yield before the normal and area projections run.
  bones[4].rotation.x=-1.65;
  bones[5].rotation.x=-1.72;
  ok(Math.abs(pose(.7,0,0)[0])<.01);
  bones[4].rotation.x=bones[5].rotation.x=0;
  const full=pose(.7,.6,.6);
  ok(full[1]<-.35&&full[3]>.16&&full.every(mm=>Math.abs(mm)<=1.5));
  wrist.rotation.set(.7,-.3,1.2);
  wrist.position.set(5032,-6487,2488);
  const moved=pose(.7,.6,.6);
  ok(moved.every((mm,i)=>Math.abs(mm-full[i])<1e-5));
  ok(pose(0,0,0).every(mm=>mm===0));
  projection.dispose();
});
