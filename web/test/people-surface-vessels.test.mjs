import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,Mesh,MeshStandardMaterial,Texture} from 'three';
import {createSkin,skinProfile} from '../presentation/people-skin.js';
import {dressSurface} from '../presentation/people-surface.js';
import {skinVessels,vascularWeights} from '../presentation/people-vessels.js';

function setup(name='body',version=1){
  const g=new BufferGeometry(),root=new Group();
  for(const key of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
    const b=new Bone();b.name=key;root.add(b);
  }
  g.setAttribute('position',new Float32BufferAttribute([.041,1.493,.016,.24,.857,.022,.081,.096,-.018],3));
  g.setAttribute('_skinpath',new Float32BufferAttribute(new Float32Array(12),4));
  const mesh=new Mesh(g,new MeshStandardMaterial({name,normalMap:new Texture(),aoMap:new Texture()}));
  mesh.material.userData.this={age:33,teint:true,vascularField:'surface-1',
    skinProfile:{version,seed:81,vessels:'sheet.b'}};
  root.add(mesh);
  return {mesh,root};
}

test('the three new skin charts replace all reference vessels but keep capillary warmth',()=>{
  const {root}=setup();
  const skin=createSkin(root,{vesselMap:true});
  equal(skin.uniforms.skinMapView.value,1);
  skin.setSkin({veins:.75});
  equal(skin.uniforms.skinMapView.value,1);
  skin.setSkin({vesselMap:false});
  equal(skin.uniforms.skinMapView.value,0);
  for(const part of ['face','head','body']){
    const {mesh}=setup(part);
    const values=skinVessels(mesh.geometry,part,skin.profile);
    for(let i=0;i<values.length;i+=2){
      equal(values[i],0);
      ok(values[i+1]>0);
    }
    dressSurface(mesh,null,skin.uniforms,skin.profile);
    equal(mesh.material.defines.PEOPLE_SURFACE_VESSELS,1);
    equal(mesh.geometry.attributes.skinVessel.itemSize,4);
  }
});

test('missing markers and unknown versions leave a legacy metallic channel disabled',()=>{
  for(const version of [1,9]){
    const {mesh,root}=setup('face',version);
    if(version===1)delete mesh.material.userData.this.vascularField;
    const skin=createSkin(root,{vesselMap:true});
    equal(skin.uniforms.skinMapView.value,0);
    dressSurface(mesh,null,skin.uniforms,skinProfile(setup().mesh));
    equal(mesh.material.defines.PEOPLE_SURFACE_VESSELS,undefined);
    ok(mesh.geometry.attributes.skinVessel.getX(0)>0);
  }
});

test('grip and elbow recruitment follow interpolated bone weights and stop outside the arm',()=>{
  const {mesh}=setup(),g=mesh.geometry;
  g.setAttribute('skinIndex',new Float32BufferAttribute([3,0,0,0,0,1,0,0,2,3,0,0],4));
  g.setAttribute('skinWeight',new Float32BufferAttribute([1,0,0,0,.5,.5,0,0,.2,.8,0,0],4));
  const skeleton={bones:['LeftHand','LeftForeArm','LeftArm','LeftLeg'].map(name=>({name}))};
  const data=vascularWeights({geometry:g,material:mesh.material,skeleton},g.attributes.position,skinProfile(mesh));
  deepEqual([...data.slice(2,4)],[0,0]);
  ok(Math.abs(data[6]-.87)<1e-6&&Math.abs(data[7]-.13)<1e-6);
  ok(Math.abs(data[10]+data[11]-.2)<1e-6);
});
