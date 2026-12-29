import {test} from 'node:test';
import {deepEqual,equal,match} from 'node:assert/strict';
import {Group,BufferGeometry,Float32BufferAttribute,MeshStandardMaterial,ShaderLib,SkinnedMesh} from 'three';
import {lightPeople} from '../examples/descent/people-light.js';
import {createLidEdges,dressLashes} from '../presentation/people-lashes.js';

function ribbon(){
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([-1,0,0,1,0,0,-.5,2,1,.5,2,1],3));
  g.setAttribute('uv',new Float32BufferAttribute([.96,.05,.96,.05,.96,.95,.96,.95],2));
  g.setIndex([0,1,2,1,3,2]);
  return new SkinnedMesh(g,new MeshStandardMaterial({alphaTest:.04}));
}

test('paired rims carry a common centreline step and opposite signed radii through Nadir',()=>{
  const mesh=ribbon(),{material,geometry}=mesh,faceBlend={value:1};
  dressLashes(mesh,material,{faceBlend});
  deepEqual([...geometry.attributes.lashStep.array],
    [0,2,1,-1,0,2,1,1,0,-2,-1,-.5,0,-2,-1,.5]);
  equal(material.alphaTest,0);
  lightPeople(mesh,{uniforms:{}},{});
  const shader={...ShaderLib.standard,uniforms:{}};
  material.onBeforeCompile(shader);
  equal(shader.uniforms.faceBlend,faceBlend);
  for(const height of [720,360]){
    material.onBeforeRender({getCurrentViewport:v=>v.set(0,0,640,height)});
    equal(shader.uniforms.lashViewport.value.w,height);
  }
  match(shader.vertexShader,/getMorph\(neighbour/);
  match(shader.vertexShader,/<morphtarget_vertex>[\s\S]*<skinning_vertex>[\s\S]*<project_vertex>[\s\S]*gl_Position.xy\+=/);
  match(shader.fragmentShader,/faceSun\(n,light.direction\)/);
  match(shader.fragmentShader,/peopleVisibility\(vViewPosition\)/);
});

test('other hair cards retain their original material and geometry',()=>{
  const mesh=ribbon();
  mesh.geometry.attributes.uv.setX(2,.5);
  dressLashes(mesh,mesh.material,{});
  equal(mesh.geometry.hasAttribute('lashStep'),false);
  equal(mesh.material.alphaTest,.04);
});

test('socket opening follows fitted lash roots and blink deltas independently of gaze',()=>{
  const head=new Group(),lash=ribbon(),eyes=[];
  head.name='Head';
  const position=[],offset=[],uv=[];
  for(const sign of [1,-1]){
    const eye=new Group();
    eye.name=sign===1?'eye_left':'eye_right';eye.position.x=.03*sign;
    eyes.push(eye);head.add(eye);
    for(const x of [-.9,-.6,-.3,0,.3,.6,.9])for(const side of [-1,1]){
      position.push(.03*sign+.01*x+side*.000055,(.00365-.003*x*x),.012);
      uv.push(.95,.05);
      offset.push(0,-.006,0);
    }
  }
  lash.material.name='hair';
  lash.geometry.setAttribute('position',new Float32BufferAttribute(position,3));
  lash.geometry.setAttribute('uv',new Float32BufferAttribute(uv,2));
  lash.geometry.morphAttributes.position=[new Float32BufferAttribute(offset,3)];
  lash.morphTargetInfluences=[0];
  head.add(lash);
  const {uniforms,update}=createLidEdges(head);
  const [upper,,right]=uniforms.lidEdges.value;
  update();
  equal(upper.x.toFixed(2),'3.50');equal(right.z.toFixed(2),'-3.00');
  eyes[0].rotation.x=.32;
  lash.morphTargetInfluences[0]=.5;
  update();update();
  equal(upper.x.toFixed(2),'0.50');equal(right.x.toFixed(2),'0.50');
});
