import {test} from 'node:test';
import {equal,ok,match,deepEqual} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,Mesh,MeshStandardMaterial,ShaderLib,Texture} from 'three';
import {createFoldResponse,createSkin} from '../presentation/people-skin.js';
import {dressSurface} from '../presentation/people-surface.js';

function pose(){
  const morphTargetDictionary={'mouth-smile':0,'brow-up':1,'eye-blink':2,'jaw-open':3,'mouth-close':4};
  return {morphTargetDictionary,morphTargetInfluences:[0,0,0,0,0]};
}

test('facial creases load faster than they relax, while lip admission tracks the actual pose',()=>{
  const face=pose(),w=face.morphTargetInfluences;
  const {update,brow,mouth,opening}=createFoldResponse(face);
  update(1);
  w[0]=w[1]=w[3]=1;
  update(1.05);
  equal(opening.value,1);
  ok(mouth.x>.75&&mouth.x<.85&&brow.z>0);
  equal(brow.x,mouth.x);
  const loaded=mouth.x;
  w.fill(0);
  update(1.05);
  equal(mouth.x,loaded);
  update(1.10);
  equal(opening.value,0);
  ok(mouth.x>loaded*.5&&mouth.x<loaded);
  w[2]=1;
  update(0);
  equal(mouth.x,0);
  ok(brow.z>.4);
  w[2]=0;
  update(5);
  deepEqual(brow.toArray(),[0,0,0,0]);
});

test('native age is not applied twice, a paused change and perfusion recovery are independent',()=>{
  const root=new Group();
  for(const name of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
    const bone=new Bone();bone.name=name;root.add(bone);
  }
  const face=Object.assign(new Mesh(),pose());
  face.material.name='face';
  face.material.userData.this={age:35};
  root.add(face);
  const {update,setSkin,uniforms:{softAge,softHead,skinState}}=createSkin(root,{age:35,veins:0});
  update(0,false);
  equal(softAge.value,0);
  equal(skinState.value.x,0);
  const before=softHead.value.y;
  setSkin({age:87,veins:3});
  update(0,false);
  equal(softAge.value,1);
  ok(softHead.value.y<before);
  equal(skinState.value.x,2);
  setSkin({age:NaN,veins:Infinity});
  update(4,true);
  ok(Math.abs(skinState.value.y-1+Math.exp(-1))<1e-8);
  update(18,false);
  ok(skinState.value.y<.24&&skinState.value.y>.22);
  equal(softAge.value,1);
  equal(skinState.value.x,2);
});

function compile(m,lib){
  const shader={uniforms:{},vertexShader:lib.vertexShader,fragmentShader:lib.fragmentShader};
  m.onBeforeCompile(shader);
  return shader;
}

test('shadow and surface passes use the same deformation on every exposed chart',()=>{
  const field={softAge:{value:.7}};
  for(const name of ['face','body','head']){
    const g=new BufferGeometry(),m=new MeshStandardMaterial({name,normalMap:new Texture(),aoMap:new Texture()});
    g.setAttribute('position',new Float32BufferAttribute([.24,.857,.022],3));
    g.setAttribute('_skinpath',new Float32BufferAttribute([1,0,0,1.8],4));
    m.userData.this={teint:{}};
    const mesh=new Mesh(g,m);
    dressSurface(mesh,null,field);
    equal(g.attributes.skinVessel.count,1);
    for(const [pass,lib] of [[m,ShaderLib.standard],[mesh.customDepthMaterial,ShaderLib.depth],
      [mesh.customDistanceMaterial,ShaderLib.distance]]){
      const shader=compile(pass,lib);
      equal(shader.uniforms.softAge,field.softAge);
      equal(!!pass.defines.PEOPLE_FACE,name==='face');
      equal(!!pass.defines.PEOPLE_BODY,name==='body');
      if(name==='face')match(shader.vertexShader,/<morphtarget_vertex>[\s\S]*lidLift\(transformed\+moved\)[\s\S]*<skinning_vertex>/);
      match(shader.vertexShader,/transformed\+=moved;[\s\S]*#include <skinning_vertex>/);
    }
  }
});

test('only an annotated mouth with its aperture and tissue data overrides standard light',()=>{
  const g=new BufferGeometry(),m=new MeshStandardMaterial();
  m.userData.this={bouche:true};
  const field={lipOpening:{value:0}},mesh=new Mesh(g,m),base=m.onBeforeCompile;
  dressSurface(mesh,null,field);
  equal(m.onBeforeCompile,base);
  g.setAttribute('_kind',new Float32BufferAttribute([3],1));
  g.setAttribute('color',new Float32BufferAttribute([1,1,1,.6],4));
  dressSurface(mesh,null,field);
  const shader=compile(m,ShaderLib.standard);
  equal(shader.uniforms.lipOpening,field.lipOpening);
  match(shader.vertexShader,/oralKind=_kind/);
  match(shader.vertexShader,/oralFrame\*=mat3\(skinMatrix\)/);
  match(shader.fragmentShader,/length\(intercept\)/);
  match(shader.fragmentShader,/faceSun\(n,light.direction\)/);
  match(shader.fragmentShader,/indirectDiffuse\*=aperture/);
  equal(m.defines.PEOPLE_DENTAL,undefined);
  g.setAttribute('_dental',new Float32BufferAttribute([11,.8,.58,.02],4));
  dressSurface(mesh,null,field);
  const tooth=compile(m,ShaderLib.standard);
  equal(m.defines.PEOPLE_DENTAL,1);
  match(tooth.vertexShader,/oralDental=_dental;[\s\S]*#else[\s\S]*transformed.xy/);
  match(tooth.fragmentShader,/scatter=.*oralDental.z/);
  match(tooth.fragmentShader,/roughnessFactor\+=.*oralDental.w/);
});

test('corneal shading tracks eye orientation while the pupils share the same response',()=>{
  const lid={value:.21},hippus={value:.061};
  for(const sign of [-1,1]){
    const g=new BufferGeometry(),m=new MeshStandardMaterial();
    g.setAttribute('_seen',new Float32BufferAttribute([1,1,1,1],4));
    m.userData.this={oeil:{iris:[.04,.02,.012]}};
    const mesh=new Mesh(g,m);
    mesh.position.x=sign*.031;
    dressSurface(mesh,lid,{hippus});
    const shader=compile(m,ShaderLib.standard);
    mesh.rotation.y=.1;
    equal(shader.uniforms.eyePose.value,mesh.quaternion);
    equal(shader.uniforms.eyeSide.value,sign);
    equal(shader.uniforms.hippus,hippus);
    equal(shader.uniforms.lid,lid);
    match(shader.vertexShader,/socket=.*cross\(eyePose/);
    match(shader.fragmentShader,/margin=socket.y/);
  }
});
