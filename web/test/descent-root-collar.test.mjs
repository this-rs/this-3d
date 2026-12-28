import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {bakeForest,createForest,rootGradient} from '../examples/descent/forest.js';
import {worldFrame} from '../examples/descent/world.js';

const sun=new Vector3(.748,.36,-.567).normalize();

test('collars retain the bed under each stem when culling reassigns the instance slots',t=>{
  const origin=worldFrame(4,122);
  let probes=0;
  function height(x,z,n){
    probes++;
    n?.set([-.34*Math.cos(.1*x),1,.23*Math.sin(.1*z)]);
    return 40+3.4*Math.sin(.1*x)+2.3*Math.cos(.1*z);
  }
  const baked=structuredClone(bakeForest(height,sun,origin)),cost=probes;
  equal(baked.bed.length,baked.packed.length/8);
  const forest=createForest(height,sun,0,origin,baked);
  t.after(()=>forest.dispose());
  const [stand,branches]=forest.mesh.children;
  const {root,bedSlope}=branches.geometry.attributes;
  equal(stand.geometry.attributes.bedSlope,undefined);
  const camera=new PerspectiveCamera(65,1.5,.1,1200);
  const observed=new Set();
  for(const x of [0,18,37,-12,0]){
    camera.position.set(x,43,9);
    camera.lookAt(x,42,-10);
    forest.update(2,camera);
    for(let i=0;i<branches.geometry.instanceCount;i++){
      observed.add(root.getX(i));
      ok(Math.abs(bedSlope.getX(i)-.34*Math.cos(.1*root.getX(i)))<1e-6);
      ok(Math.abs(bedSlope.getY(i)+.23*Math.sin(.1*root.getZ(i)))<1e-6);
    }
    const revision=bedSlope.version;
    forest.update(2,camera);
    equal(bedSlope.version,revision);
  }
  ok(observed.size>10);
  equal(probes,cost);
  deepEqual(rootGradient([NaN,NaN,NaN]),[0,0]);
  ok(Math.hypot(...rootGradient([3,.01,4]))<=1.000001);
});

test('tapering lateral roots return below the soil on unequal runs, in the trunk batch',t=>{
  const forest=createForest(()=>-Infinity,sun);
  t.after(()=>forest.dispose());
  const {position,pattern,pine,broadleaf}=forest.mesh.children[1].geometry.attributes;
  const buried=new Set();
  let shoulder=0;
  for(let i=0;i<position.count;i++){
    if(pattern.getZ(i)!==3)continue;
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    for(const family of [pine,broadleaf]){
      equal(family.getX(i),x);
      equal(family.getY(i),y);
      equal(family.getZ(i),z);
    }
    const d=Math.hypot(x,z);
    if(d>.05&&y<0)buried.add(Math.round(d*100));
    if(d>.045&&y>0)shoulder++;
  }
  ok(buried.size>=3&&shoulder>=4);
});
