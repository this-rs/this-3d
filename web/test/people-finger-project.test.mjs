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
