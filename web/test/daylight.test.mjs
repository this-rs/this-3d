import test from 'node:test';
import {ok,equal,deepEqual,throws} from 'node:assert/strict';
import {BoxGeometry,BufferAttribute,Box3,Vector3,MeshBasicMaterial} from 'three';
import {createDaylight,daylightGLSL,terrainMesh} from '@this-rs/3d/three';
import {terrainBatches} from '../src/terrain-batches.js';

test('terrain uses daylight by default while explicit materials retain their own render path',()=>{
  const grid={vertices:new Float32Array([0,0,0, 1,0,0, 0,0,1, 1,0,1]),cells:1,
    triangles:new Uint32Array([0,2,3,0,3,1]),uv:new Float32Array(8)};
  const patch=terrainMesh(grid).children[0];
  ok(patch.material.isShaderMaterial);
  ok(patch.material.fragmentShader.startsWith(daylightGLSL));
  equal(patch.material.uniforms.lightMap.value,null);
  equal(patch.material.uniforms.axis.value.length(),0);
  const supplied=new MeshBasicMaterial();
  equal(terrainMesh(grid,supplied).children[0].material,supplied);
});

test('outdoor uniforms are coherent, owned by the field and shared by each patch',()=>{
  const sun=new Vector3(3,4,0);
  const light=createDaylight({height:()=>2,size:4,step:5,sun,centerX:6,centerZ:-3,roughness:.65});
  const u=light.uniforms;
  sun.set(0,0,0);
  ok(u.sun.value.distanceTo(new Vector3(.6,.8,0))<1e-10);
  equal(u.roughness.value,.65);
  deepEqual(u.dayCenter.value.toArray(),[6,-3]);
  deepEqual(u.axis.value.toArray(),[.05,0]);
  equal(light.material.uniforms,u);
  const map=u.lightMap.value;
  equal(map.colorSpace,'');
  equal(map.generateMipmaps,true);
  deepEqual([...map.image.data.slice(0,4)],[255,255,0,255]);
  const disposed=[];
  for(const item of [map,light.material])item.addEventListener('dispose',()=>disposed.push(item));
  light.dispose();
  deepEqual(disposed,[map,light.material]);
});

test('invalid daylight, exposure and roughness fail before allocating textures',()=>{
  for(const config of [{roughness:1.1},{roughness:-.01},{exposure:0},{sun:{x:0,y:-1,z:0}},
    {sun:{x:NaN,y:1,z:0}},{centerX:Infinity},{sun:{x:0,y:0,z:0}}])
    throws(()=>createDaylight(config),RangeError);
});

test('static terrain batches preserve winding, draw ranges and unchanged uploads',()=>{
  const g=new BoxGeometry(),a=g.getAttribute('position'),index=g.index;
  const anchor=new Float32Array(a.count*3);
  for(let i=0;i<a.count;i++) {
    const x=10*Math.floor(i/4);
    a.setX(i,a.getX(i)+x);
    anchor[3*i]=x;
  }
  g.setAttribute('anchor',new BufferAttribute(anchor,3));
  const all=index.array.slice(),update=terrainBatches(g);
  const visible=new Box3(new Vector3(9,-1,-1),new Vector3(11,1,1));
  update(visible);
  equal(g.drawRange.count,6);
  deepEqual(index.array.slice(0,6),all.slice(6,12));
  const version=index.version;
  update(visible);
  equal(index.version,version);
  update(new Box3());
  equal(g.drawRange.count,0);
  update(null);
  equal(g.drawRange.count,all.length);
  deepEqual(index.array,all);
  g.dispose();
});
