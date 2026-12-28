import {test} from 'node:test';
import {deepEqual, equal, notEqual, ok} from 'node:assert/strict';
import {PerspectiveCamera, Vector3} from 'three';
import {bakeGrove,createGrove} from '../examples/descent/grove.js';
import {elevation, fov, grid, route} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';
import {createFooting} from '../examples/descent/footing.js';
import {buildRings} from '../presentation/planet-rings.js';
import {treadSurface} from '../examples/descent/tread.js';

test('remote scree surrounds the landing, while tree, copse and grass distributions respect the ice cap',()=>{
  const height=()=>46,sun=new Vector3(.748,.36,-.567).normalize();
  function sample(lat,lon){
    const grove=createGrove(height,sun,undefined,undefined,{},123,height,worldFrame(lat,lon));
    try{
      grove.update(1.7,null,false);
      const meshes=grove.group.children.map(m=>m.geometry);
      const stones=meshes.find(g=>g.attributes.normal&&!g.attributes.open).attributes.anchor;
      const quadrants=new Set();
      for(let i=0;i<stones.count;i++){
        quadrants.add(Math.sign(stones.getX(i))+','+Math.sign(stones.getZ(i)));
        equal(stones.getY(i),46);
      }
      equal(quadrants.size,4);
      for(const {x,z,radius} of grove.obstacles)ok(Math.hypot(x,z)>radius+.25);
      const trees=meshes.find(g=>g.attributes.tangentAxis).attributes.anchor;
      const copse=meshes.find(g=>g.attributes.open).attributes.anchor;
      const grass=meshes.find(g=>g.attributes.foot);
      if(lat===90){
        equal(trees.count+copse.count+grass.instanceCount,0);
        return;
      }
      ok(trees.count&&copse.count&&grass.instanceCount);
      return [stones.getX(0),trees.getX(0),copse.getX(0),grass.attributes.foot.getX(0)];
    }finally{grove.dispose();}
  }
  const lowland=sample(0,90),other=sample(0,90.0001);
  for(let i=0;i<lowland.length;i++)notEqual(lowland[i],other[i]);
  sample(90,0);
});

test('alpine scree stays embedded across the moving tread and shares normals at the crown',()=>{
  const origin=worldFrame(-49.19686,-29.55858),sun=new Vector3(.748,.36,-.567).normalize();
  const local={...grid,levels:7,height:origin.height},lod={level:0,blend:1};
  const footing=createFooting(local,buildRings(local));
  const bed=(x,z)=>footing(x,z,lod),detail=treadSurface(bed,origin.seed).height;
  const {stones:{buffers:{position},cells,index}}=bakeGrove(bed,sun,null,origin.seed,detail,origin);
  let start=0,flakes=0,blocks=0;
  for(let i=0;i<cells.length;i+=7){
    const end=cells[i],triangles=(end-start)/3;
    const points=new Set(index.subarray(start,end));
    let sunk=0;
    for(const id of points){
      const x=position[3*id],y=position[3*id+1],z=position[3*id+2];
      if(y<Math.min(bed(x,z),detail(x,z))-.001)sunk++;
    }
    if(triangles<=7){
      // A single shared tip and a buried rim, even when the tread
      // changes from full relief to the bare underlying ring.
      equal(points.size,triangles+1);
      ok(sunk>=triangles);
      flakes++;
    }else{
      // The closed shell has one normal at each joint. No extra faces
      // or duplicate vertices are needed to round the exposed bevels.
      ok([20,80,320].includes(triangles));
      equal(points.size,triangles/2+2);
      ok(sunk>0);
      blocks++;
    }
    start=end;
  }
  equal(start,index.length);
  ok(flakes>100&&blocks>10);
});

test('the lakeside trees are grown ones, with a record each and a trunk to walk around',()=>{
  const flat=()=>5,sun=new Vector3(.748,.36,-.567).normalize();
  const {stand,obstacles}=bakeGrove(flat,sun);
  equal(stand.length%16,0);
  const families=[0,0,0];
  for(let k=0;k<stand.length;k+=16){
    const [x,y,z,h,c,s,gain,opacity,width,,,code]=stand.subarray(k,k+16);
    equal(y,5);
    ok(h>4&&h<19&&Math.abs(c*c+s*s-1)<1e-6&&gain>.8&&opacity===1&&width>.85&&width<1.2);
    families[Math.round(.5*code)]++;
    ok(obstacles.some(o=>Math.hypot(o.x-x,o.z-z)<1e-4&&o.radius>.012*h&&o.radius<.04*h));
  }
  // The eight spruces and ten aspens of the inlet stand where they did.
  deepEqual(families,[8,10,0]);
  ok(Array.from({length:18},(_,i)=>stand[16*i]).includes(Math.fround(-4.2)));
  const other=bakeGrove(flat,new Vector3(-.6,.7,.2).normalize());
  deepEqual(other.stand,stand);
});

test('thickets and fractured rock faces survive the transition to walking and back', t=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  const baked=structuredClone(bakeGrove(elevation,sun));
  const grove=createGrove(elevation,sun,undefined,undefined,{},0,elevation,undefined,baked);
  t.after(()=>grove.dispose());
  const meshes=grove.group.children.map(mesh=>mesh.geometry);
  const wood=meshes.find(g=>g.attributes.tangentAxis);
  const rock=meshes.find(g=>g.attributes.normal && g.attributes.anchor && !g.attributes.open);
  const copse=meshes.find(g=>g.attributes.open);
  ok(grove.obstacles.some(({x,z,radius})=>x===14.8&&z===-9.6&&radius>0));
  const exposure=copse.attributes.open;
  ok(exposure.count>0 && exposure.count===copse.attributes.position.count);
  for(let i=0;i<exposure.count;i++)ok(exposure.getX(i)>=0 && exposure.getX(i)<=1);
  const u=new Vector3();
  for(const g of [wood,rock,copse]){
    const restored=g.boundingSphere.clone();
    g.computeBoundingSphere();
    deepEqual(restored,g.boundingSphere);
    ok(g.index.array.every(i=>i<g.attributes.position.count));
    ok(g.attributes.tint.array.every(Number.isFinite));
  }
  for(const g of [rock,copse])for(let i=0;i<g.attributes.normal.count;i++)
    ok(Math.abs(u.fromBufferAttribute(g.attributes.normal,i).length()-1)<1e-5);

  const fullWood=wood.index.array.slice(),fullRock=rock.index.array.slice();
  const fullCopse=copse.index.array.slice();
  const {y,clearance,pitch}=route(1);
  const camera=new PerspectiveCamera(fov,16/9,.1,1e5);
  camera.position.set(0,y,0);
  camera.rotation.set(pitch,Math.PI,0,'YXZ');
  grove.update(clearance,camera);
  ok(wood.drawRange.count<fullWood.length);
  ok(rock.drawRange.count<fullRock.length);
  equal(copse.drawRange.count,0);
  camera.rotation.set(pitch,0,0,'YXZ');
  grove.update(clearance,camera);
  ok(copse.drawRange.count>0 && copse.drawRange.count<fullCopse.length);
  grove.update(500,camera);
  deepEqual(wood.index.array,fullWood);
  deepEqual(rock.index.array,fullRock);
  deepEqual(copse.index.array,fullCopse);
  equal(grove.group.visible,false);
  // Neither rocks nor leaves should grow radially out of their roots
  // during the descent. They hand off coverage on the same ramp.
  const batches=grove.group.children.filter(m=>m.material?.uniforms?.growth);
  equal(batches.length,3);
  for(const [altitude,coverage] of [[260,0],[170,.5],[80,1],[1.7,1],[170,.5],[260,0]]){
    grove.update(altitude,camera);
    equal(grove.group.visible,coverage>0);
    for(const {material} of batches){
      equal(material.uniforms.growth.value,coverage);
      ok(material.alphaToCoverage);
    }
  }
});
