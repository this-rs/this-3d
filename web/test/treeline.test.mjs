import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createFoliageLight} from '@this-rs/3d/three';
import * as THREE from 'three';
import {buildRings} from '../presentation/planet-rings.js';
import {createFooting} from '../examples/descent/footing.js';
import {createTreeline} from '../examples/descent/treeline.js';
import {elevation,grid,fov} from '../examples/descent/site.js';
import {grown,impostors,standing} from './support/grown-stand.mjs';

test('distant crowns follow the actual terrain and remain visible to both cameras',()=>{
  const data=buildRings({...grid,height:elevation});
  const height=createFooting(grid,data);
  const sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const layer=createTreeline(data,impostors,sun,{map:null,axis:new THREE.Vector2()});
  const camera=new THREE.PerspectiveCamera(fov,16/9,.12,103000);
  const g=layer.mesh.geometry;
  const roots=()=>g.attributes.root.data.array.subarray(0,g.instanceCount*8);
  layer.update(2,camera,false);
  const all=roots().slice(),lod={level:0,blend:1};
  ok(all.length>0 && all.every(Number.isFinite));
  let island=0;
  for(let i=0;i<all.length;i+=8) {
    const [x,y,z,h]=all.subarray(i,i+4);
    ok(h>0 && y>0);
    ok(Math.abs(y-height(x,z,lod))<.002,'Floating or buried root');
    if(z< -45 && Math.hypot(x,z)<350)island++;
  }
  ok(island>0,'Missing trees between the walking area and the distant forest');
  const clipped=new THREE.Frustum(),point=new THREE.Vector3();
  for(const [yaw,tilt] of [[.58,.16],[0,-.41],[Math.PI,0],[-1.58,.3]]) {
    camera.position.set(1,5,-11);
    camera.rotation.set(tilt,yaw,0,'YXZ');
    layer.update(2,camera,true);
    const visible=roots();
    ok(visible.length<all.length);
    clipped.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    let j=0;
    for(let i=0;i<all.length;i+=8){
      if(visible[j]===all[i] && visible[j+2]===all[i+2]){
        for(let k=0;k<8;k++)equal(visible[j++],all[i+k]);
        continue;
      }
      for(const sign of [-1,1]) {
        for(const y of [all[i+1],all[i+1]+all[i+3]]) {
          point.set(all[i],sign*y,all[i+2]);
          ok(!clipped.containsPoint(point),'Lost a visible crown or its reflection');
        }
      }
    }
    equal(j,visible.length);
  }
  layer.update(450,camera);
  equal(layer.mesh.visible,false);
  layer.update(2,camera,false);
  equal(layer.mesh.visible,true);
  equal(roots().length,all.length);
  layer.dispose();
});

test('porous canopies attenuate direct sunlight in depth order without self-shadow',()=>{
  const bake=createFoliageLight({x:0,y:2,z:0},{texel:.05,maxSide:128});
  const ground=bake.receiver(0,0,0);
  bake.cast(0,2,0,.5,Math.log(2));
  const upper=bake.receiver(0,2,0);
  const mid=bake.receiver(0,1.5,0);
  const gap=bake.receiver(1,0,0);
  const biased=bake.receiver(0,1.99,0,.02);
  bake.cast(0,1,0,.5,Math.log(2));
  const light=bake.bake();
  equal(light[upper],1);
  equal(light[mid],.5);
  equal(light[ground],.25);
  equal(light[gap],1);
  equal(light[biased],1);
  deepEqual(light,bake.bake());
});

test('projected shade follows the light direction and stays bounded across a large stand',()=>{
  const bake=createFoliageLight({x:1,y:1,z:0},{texel:.05,maxSide:64});
  bake.cast(0,2,0,.5,1);
  const direct=bake.receiver(-2,0,0),outside=bake.receiver(0,0,0);
  const lit=bake.bake();
  ok(Math.abs(lit[direct]-Math.exp(-1))<1e-5);
  equal(lit[outside],1);
  bake.cast(14000,0,1800,.5,1);
  ok(bake.bake().every(x=>x>=0&&x<=1));
  throws(()=>createFoliageLight({x:0,y:0,z:0}),RangeError);
  throws(()=>bake.cast(0,0,0,-1,1),RangeError);
  throws(()=>bake.receiver(0,NaN,0),RangeError);
});

test('walking to an island promotes the same root into the two forest batches and blocks the trunk',async t=>{
  const {createForest,treelineBudget}=await import('../examples/descent/forest.js');
  const {createWalker}=await import('../examples/descent/walk.js');
  const data=buildRings({...grid,height:elevation});
  const sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const forest=createForest(elevation,sun,0,undefined,undefined,undefined,grown),fixed=forest.obstacles.length;
  const layer=createTreeline(data,impostors,sun,{},forest);
  t.after(()=>{layer.dispose();forest.dispose();});
  const camera=new THREE.PerspectiveCamera(fov,16/9,.12,103000);
  layer.update(1.7,camera,false);
  const g=layer.mesh.geometry,roots=g.attributes.root;
  const obstacles=[];
  obstacles.nearby=layer.nearby;
  const walk=createWalker(()=>4,obstacles);
  const [far]=forest.mesh.children.map(m=>m.geometry);
  let checked=0;
  for(let i=0;i<g.instanceCount;i++){
    const x=roots.getX(i),y=roots.getY(i),z=roots.getZ(i),h=roots.getW(i);
    if(Math.hypot(x,z)>390||h<5)continue;
    const local=layer.nearby(x,z);
    ok(local.length<16);
    const trunk=local.find(q=>q.x===x&&q.z===z);
    ok(trunk);
    const pose={x,z:z+1,yaw:0};
    for(let j=0;j<3;j++)walk(pose,{forward:1,run:true},.1);
    ok(Math.hypot(pose.x-x,pose.z-z)>=trunk.radius+.25-1e-8);
    if(Math.abs(pose.z-z-trunk.radius-.25)>1e-6)continue;
    function alpha(distance){
      camera.position.set(x,y,z+distance);
      forest.update(1.7,camera,false);
      ok(far.instanceCount<=fixed+treelineBudget);
      const {root,shape}=far.attributes;
      const pictures=Array.from({length:far.instanceCount},(_,j)=>
        [root.getX(j),root.getY(j),root.getZ(j),root.getW(j),shape.getW(j)]);
      return [pictures,standing(forest)].map(rows=>{
        const tree=rows.find(r=>r[0]===x&&r[2]===z);
        if(!tree)return 0;
        deepEqual(tree.slice(0,4),[x,y,z,h]);
        return tree[4];
      });
    }
    const {x:inner,y:outer}=layer.mesh.material.uniforms.transfer.value;
    deepEqual(alpha(1),[0,1]);
    // The picture of the far stand hands over to that of the near one,
    // which has long become a tree when one stands beside it.
    const blend=alpha(Math.sqrt(.5*(inner+outer)));
    ok(blend[1]===0&&Math.abs(blend[0]-.5)<1e-5);
    deepEqual(alpha(Math.sqrt(inner)-1),[1,0]);
    deepEqual(alpha(Math.sqrt(outer)+1),[0,0]);
    if(++checked===5)break;
  }
  equal(checked,5);
  equal(forest.obstacles.length,fixed);
  equal(layer.nearby(0,0).length,0);
});
