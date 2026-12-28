import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Group,PerspectiveCamera} from 'three';
import {bakeMeadow,createMeadow} from '../examples/descent/meadow.js';

test('mature fronds follow damp woodland, sharing roots with the broad fern band',t=>{
  const sun={x:.6,y:.8,z:0},height=(x,z)=>42+.12*z;
  const trees=[];
  for(let z=-36;z<=36;z+=6)for(let x=-36;x<=36;x+=6)
    trees.push(x,height(x,z),z,12,1,0,1,1,1,0,0,0,1,1,1,0);
  const forest={roots:Float32Array.from(trees)},shade={light:()=>1,stamp(){}};
  const habitat=wet=>({warmth:.55,moisture:()=>wet,grass:()=>1});
  const bake=wet=>bakeMeadow(height,shade,sun,forest,317,height,habitat(wet));
  function mature({data}){
    const roots=new Set();
    for(let k=0;k<data.length;k+=12)if(data[k+11]>20.4&&data[k+11]<21){
      ok(Math.max(Math.abs(data[k]),Math.abs(data[k+2]))<40);
      roots.add(data[k]);
    }
    return roots;
  }
  const wet=bake(.9),roots=mature(wet[1]);
  ok(roots.size>300&&roots.size>5*mature(bake(0)[1]).size);
  const camera=new PerspectiveCamera(65,1.8,.12,1200),group=new Group();
  const meadow=createMeadow(group,height,shade,sun,undefined,forest,317,height,habitat(.9),wet);
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const mesh=group.children.find(m=>m.material.uniforms.leaf),g=mesh.geometry;
  const {foot,normal,position}=g.attributes;
  ok(mesh.material.alphaToCoverage);
  equal(g.index.count,8*3*6);
  // Keep the entire rosette inside the broad card's existing radius.
  for(let i=0;i<position.count;i++){
    ok(Math.hypot(position.getX(i),position.getY(i),position.getZ(i))<1.25);
    ok(Math.abs(Math.hypot(normal.getX(i),normal.getY(i),normal.getZ(i))-1)<1e-5);
  }
  const frame=(x,cull=true)=>{
    camera.position.set(x,43.7,0);
    meadow.update(1.7,camera,cull);
    ok(g.instanceCount<=foot.count);
    for(let i=0;i<g.instanceCount;i++)ok(roots.has(foot.getX(i)));
    return foot.data.array.slice(0,g.instanceCount*foot.data.stride);
  };
  const all=frame(0,false),visible=frame(0),version=foot.data.version;
  ok(visible.length>0&&visible.length<all.length);
  deepEqual(frame(0),visible);
  equal(foot.data.version,version);
  equal(frame(200).length,0);
  deepEqual(frame(0),visible);
});
