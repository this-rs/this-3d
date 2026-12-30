import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Bone,BufferAttribute,BufferGeometry,Float32BufferAttribute,Group,Mesh,MeshStandardMaterial,Texture} from 'three';
import {skinProfile,createSkin} from '../presentation/people-skin.js';
import {skinVessels} from '../presentation/people-vessels.js';
import {dressSurface} from '../presentation/people-surface.js';

function setup(seed=41){
  const root=new Group();
  for(const name of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
    const bone=new Bone();bone.name=name;root.add(bone);
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([.24,.857,.022,.041,1.493,.016],3));
  const body=new Mesh(g,new MeshStandardMaterial({name:'body',normalMap:new Texture(),aoMap:new Texture()}));
  body.material.userData.this={age:57,teint:true,skinProfile:{version:1,seed,vessels:'sheet.b',
    skin:.22,blood:1.04,freckles:.71,fatMm:4.8,muscle:.97}};
  root.add(body);
  return {root,body};
}

test('the generated bed replaces the reference wrist and leaves other regions actor-specific',()=>{
  const {root,body}=setup(),skin=createSkin(root),other=createSkin(setup(99).root);
  equal(skin.profile.seed,41);
  equal(skin.profile.age,57);
  const a=skinVessels(body.geometry,'body',skin.profile);
  equal(a[0],0);
  ok(a[2]>0);
  deepEqual(a,skinVessels(body.geometry,'body',skinProfile(body)));
  notDeepEqual(a,skinVessels(body.geometry,'body',other.profile));
  notDeepEqual(skin.uniforms.skinOrigin.value,other.uniforms.skinOrigin.value);
  dressSurface(body,null,skin.uniforms,skin.profile);
  equal(body.material.defines.PEOPLE_VASCULAR,1);
});

test('unknown or absent export metadata never turns the metallic channel into a vascular map',()=>{
  const {body}=setup();
  body.material.userData.this.skinProfile.version=2;
  const p=skinProfile(body);
  equal(p.atlas,false);
  delete body.material.userData.this.skinProfile;
  deepEqual(skinProfile(body),p);
  body.geometry.attributes.position.setY(0,.87);
  ok(p.seed!==skinProfile(body).seed);
  dressSurface(body,null,{},p);
  equal(body.material.defines.PEOPLE_VASCULAR,undefined);
});

test('perfusion responds to each hand independently and recovers on the simulation clock',()=>{
  const {update,uniforms:{skinEffort:{value:v}}}=createSkin(setup().root);
  update(0,false);
  update(.1,false,[{grip:1},{elbow:.5}]);
  ok(v.x>.5&&v.w>0&&v.w<.5);
  equal(v.y+v.z,0);
  const previous=v.clone();
  update(.1,false);
  deepEqual(v,previous);
  update(.2,false);
  ok(v.x<previous.x&&v.x>.6*previous.x);
  update(0,false);
  deepEqual(v.toArray(),[0,0,0,0]);
});

import {refinePads} from '../presentation/people-pads.js';

test('a rounded terminal edge is shared by the adjacent faces and uses normalized cage weights',()=>{
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute([-.003,0,0,.003,0,0,0,.004,0,0,-.004,0],3));
  geometry.setAttribute('normal',new Float32BufferAttribute([-.6,0,.8,.6,0,.8,0,0,1,0,0,1],3));
  geometry.setAttribute('skinWeight',new BufferAttribute(new Uint8Array([255,0,0,0,255,0,0,0,255,0,0,0,255,0,0,0]),4,true));
  geometry.setAttribute('skinIndex',new BufferAttribute(new Uint16Array([1,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0]),4));
  geometry.setAttribute('digitChart',new Float32BufferAttribute(new Float32Array(16),4));
  geometry.morphAttributes.position=[new Float32BufferAttribute(new Float32Array(12),3)];
  geometry.setIndex([0,1,2,1,0,3]);
  const mesh={geometry,skeleton:{bones:[{name:'LeftHandIndex2'},{name:'LeftHandIndex3'}]}};
  const source=Uint16Array.of(0,1,2,255,1,2,3,255,0,1,2,255,0,1,2,255);
  const links=refinePads(mesh,source);
  deepEqual([...geometry.index.array],[0,4,2,4,1,2,1,4,3,4,0,3]);
  equal(links.length,20);
  deepEqual(links.slice(0,16),source);
  equal((links[19]>>8)+(links[19]&255),255);
  equal(geometry.morphAttributes.position[0].count,5);
  for(const a of Object.values(geometry.attributes))equal(a.count,5);
  const z=geometry.attributes.position.getZ(4);
  ok(z>0&&z<.000341);
  equal(geometry.attributes.skinWeight.getX(4),1);
});
