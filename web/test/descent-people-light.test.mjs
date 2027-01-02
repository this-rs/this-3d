import {test} from 'node:test';
import {equal,match,doesNotMatch,ok} from 'node:assert/strict';
import {BufferAttribute,Group,Mesh,MeshStandardMaterial,ShaderLib} from 'three';
import {lightPeople} from '../examples/descent/people-light.js';
import {createPeopleHair} from '../presentation/people-hair.js';
import {createDaylight} from '../src/daylight.js';

function site(){
  const {uniforms:day}=createDaylight();
  day.dayObscuration={value:0};
  day.lightMap.value={};
  return {day,map:{uniforms:{sunMap:{value:{}}}}};
}

function checkDisplay(fragment){
  match(fragment,/if\(cameraPosition.y>=0.\)gl_FragColor.rgb=dayDisplay\(gl_FragColor.rgb\)/);
  doesNotMatch(fragment,/#include <(tonemapping|colorspace)_fragment>/);
  match(fragment,/vec3 vis=dayVisibility\(p.xz\)/);
  match(fragment,/vis.r\*=mix\(1.,shade.x,shade.y\)/);
}

test('People uses landscape irradiance before direct scattering and rebinds live fields across sites',()=>{
  const group=new Group(),material=new MeshStandardMaterial();
  const socket=new Group();
  socket.name='People grip';
  group.add(new Mesh(undefined,material),new Mesh(undefined,material),socket);
  const first=site(),second=site(),lightMap={value:null},roughness={value:.5};
  lightPeople(group,first.map,first.day);
  const prop=new Mesh(undefined,new MeshStandardMaterial());
  socket.add(prop);
  const equipped={...ShaderLib.standard,uniforms:{}};
  prop.material.onBeforeCompile(equipped);
  checkDisplay(equipped.fragmentShader);
  const version=material.version;
  const shader={...ShaderLib.standard,uniforms:{lightMap,roughness}};
  material.onBeforeCompile(shader);
  const {fragmentShader:fragment,uniforms}=shader;
  checkDisplay(fragment);
  equal(fragment.split('peopleVisibility(vViewPosition)').length,2);
  match(fragment,/directLight.color=PI\*dayBeam\*peopleVis.r;[\s\S]*RE_Direct\( directLight/);
  match(fragment,/PI\*dayAmbient\(geometryNormal\*mat3\(viewMatrix\),peopleVis\)/);
  equal(uniforms.lightMap,lightMap);
  equal(uniforms.roughness,roughness);
  equal(uniforms.terrainLightMap.value,first.day.lightMap.value);
  lightPeople(group,second.map,second.day);
  equal(material.version,version);
  second.day.dayExposure.value=1.6;
  second.day.dayObscuration.value=.74;
  equal(uniforms.dayExposure.value,1.6);
  equal(equipped.uniforms.dayExposure.value,1.6);
  equal(uniforms.dayObscuration.value,.74);
  equal(uniforms.terrainLightMap.value,second.day.lightMap.value);
  equal(uniforms.sunMap.value,second.map.uniforms.sunMap.value);
  equal(uniforms.sun.value,second.day.sun.value);
});

test('draped strands receive the landscape beam and ambient in the fibre model',async()=>{
  const scene=new Group(),hair=new Mesh();
  hair.name='hair';
  scene.add(hair);
  const attrs=[new BufferAttribute(new Uint16Array(20),4,true),new BufferAttribute(new Uint8Array(4),4,true)];
  hair.userData.this={meches:[{noeuds:5,de:[0,0,0],grand:1,vaut:1,points:0,teintes:1}]};
  const strands=createPeopleHair({scene,parser:{getDependency:async(_,i)=>attrs[i]}});
  await strands.ready;
  const material=scene.getObjectByName('People strands 5').material;
  const {map,day}=site();
  lightPeople(scene,map,day);
  const shader={fragmentShader:material.fragmentShader,uniforms:material.uniforms};
  material.onBeforeCompile(shader);
  checkDisplay(shader.fragmentShader);
  ok(shader.fragmentShader.startsWith('#define NADIR_DAYLIGHT'));
  match(shader.fragmentShader,/peopleVisibility\(viewRay\)/);
  match(shader.fragmentShader,/PI\*dayAmbient\(n\*mat3\(viewMatrix\),vis\)/);
  match(shader.fragmentShader,/PI\*dayBeam\*vis.r\*fibreLight/);
  strands.dispose();
});
