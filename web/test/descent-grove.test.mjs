import {test} from 'node:test';
import {deepEqual, equal, notEqual, ok} from 'node:assert/strict';
import {PerspectiveCamera, Vector3} from 'three';
import {bakeGrove,createGrove} from '../examples/descent/grove.js';
import {elevation, fov, route} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';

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

test('lake boughs share bark rings, carry loaded tips down and grow into gaps',()=>{
  const flat=()=>5,sun=new Vector3(.748,.36,-.567).normalize();
  const {timber,branches,source}=bakeGrove(flat,sun);
  const {position,uv,tangentAxis}=timber.buffers;
  // Same eight lake spruces, live limbs, fans and triangles. The
  // outgoing and incoming spans no longer duplicate their joint.
  equal(branches.length/7,315);
  equal(source.length/15,4646);
  equal(timber.index.length,79224);
  ok(position.length/3<29000);
  const point=i=>new Vector3().fromArray(position,3*i);
  let count=0,long=0,hanging=0,short=0,rising=0;
  for(let i=0;i<position.length/3-1;i++){
    // Spruce limbs use consecutive rings with three or four faces.
    // Separate spars store the two ends of each edge consecutively.
    if(uv[i*2]!==0||uv[i*2+2]<.24||uv[i*2+2]>.34)continue;
    const sides=Math.round(1/uv[i*2+2]),nodes=sides===4?5:3;
    if(uv[i*2+4]===uv[i*2+2])continue;
    const line=[];
    for(let j=0;j<=nodes;j++){
      const k=i+j*(sides+1),centre=new Vector3();
      ok(point(k).distanceTo(point(k+sides))<1e-6);
      for(let edge=0;edge<sides;edge++){
        centre.add(point(k+edge));
        equal(uv[2*(k+edge)+1],uv[2*k+1]);
        ok(Math.abs(new Vector3().fromArray(tangentAxis,3*(k+edge)).length()-1)<1e-6);
      }
      centre.divideScalar(sides);
      if(j){
        const dv=uv[2*k+1]-uv[2*(k-sides-1)+1];
        ok(Math.abs(dv-1.3*centre.distanceTo(line[j-1]))<.00005);
      }
      line.push(centre);
    }
    const a=line[0],b=line[nodes],reach=Math.hypot(b.x-a.x,b.z-a.z);
    for(let j=1;j<nodes;j++){
      const chord=a.y+(b.y-a.y)*j/nodes;
      ok(chord-line[j].y<.05*reach);
    }
    if(reach>1.3){long++;if(b.y<a.y)hanging++;}
    if(reach<.5){short++;if(b.y>a.y)rising++;}
    count++;
    i+=(nodes+1)*(sides+1)-1;
  }
  equal(count,branches.length/7);
  ok(long>40&&hanging>.7*long);
  ok(short>70&&rising>.8*short);
  // A new direction of illumination may relight the wood but cannot
  // change its growth history or move a branch.
  const other=bakeGrove(flat,new Vector3(-.6,.7,.2).normalize());
  deepEqual(other.timber.buffers.position,position);
  deepEqual(other.branches,branches);
});

test('spruce fans and fractured rock faces survive the transition to walking and back', t=>{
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
  const fans=meshes.find(g=>g.attributes.along && g.attributes.across);
  const u=new Vector3(),v=new Vector3();
  for(let i=0;i<fans.instanceCount;i++) {
    u.fromBufferAttribute(fans.attributes.along,i);
    v.fromBufferAttribute(fans.attributes.across,i);
    ok(u.length()>0 && v.length()>0 && Math.abs(u.normalize().dot(v.normalize()))<1e-5);
  }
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
  const fullFans=fans.attributes.along.array.slice();
  const {y,clearance,pitch}=route(1);
  const camera=new PerspectiveCamera(fov,16/9,.1,1e5);
  camera.position.set(0,y,0);
  camera.rotation.set(pitch,Math.PI,0,'YXZ');
  grove.update(clearance,camera);
  ok(fans.instanceCount<fans.attributes.along.count);
  ok(wood.drawRange.count<fullWood.length);
  ok(rock.drawRange.count<fullRock.length);
  equal(copse.drawRange.count,0);
  camera.rotation.set(pitch,0,0,'YXZ');
  grove.update(clearance,camera);
  ok(copse.drawRange.count>0 && copse.drawRange.count<fullCopse.length);
  grove.update(500,camera);
  equal(fans.instanceCount,fans.attributes.along.count);
  deepEqual(fans.attributes.along.array,fullFans);
  deepEqual(wood.index.array,fullWood);
  deepEqual(rock.index.array,fullRock);
  deepEqual(copse.index.array,fullCopse);
  equal(grove.group.visible,false);
  // Neither rocks nor leaves should grow radially out of their roots
  // during the descent. They hand off coverage on the same ramp.
  const batches=grove.group.children.filter(m=>m.material?.uniforms?.growth);
  equal(batches.length,4);
  for(const [altitude,coverage] of [[260,0],[170,.5],[80,1],[1.7,1],[170,.5],[260,0]]){
    grove.update(altitude,camera);
    equal(grove.group.visible,coverage>0);
    for(const {material} of batches){
      equal(material.uniforms.growth.value,coverage);
      ok(material.alphaToCoverage);
    }
  }
});
