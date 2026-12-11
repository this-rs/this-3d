import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry, Group, Matrix4, Mesh, MeshBasicMaterial} from 'three';
import {instanceScenery, terrainMesh} from '@this-rs/3d/three';

test('batching preserves transforms and keeps distant and shadow-incompatible meshes separate', () => {
  const parent=new Group(), geometry=new BoxGeometry(), material=new MeshBasicMaterial();
  const parts=[0,5,50,53,8].map(x => {
    const item=new Mesh(geometry,material);item.position.set(x,1,1);parent.add(item);return item;
  });
  parts[4].castShadow=true;
  const batches=instanceScenery(parent,parts);
  assert.equal(parent.children.length,3);
  assert.deepEqual(batches.map(b=>b.count),[2,2]);
  assert.ok(parent.children.includes(parts[4]));
  assert.ok(batches[0].boundingSphere.radius<4);
  assert.ok(batches[1].boundingSphere.center.x>50);
  const local=new Matrix4();
  batches[1].getMatrixAt(1,local);
  assert.equal(local.elements[12],53);
});

test('terrain chunks retain the original winding and share position and normal buffers across seams', () => {
  const grid={vertices:new Float32Array(27),uv:new Float32Array(18),triangles:new Uint32Array(24),cells:2};
  for(let z=0;z<=2;z++)for(let x=0;x<=2;x++)grid.vertices.set([x,x===1?2:0,z],(z*3+x)*3);
  for(let z=0;z<2;z++)for(let x=0;x<2;x++){
    const i=z*3+x;grid.triangles.set([i,i+3,i+4,i,i+4,i+1],(z*2+x)*6);
  }
  const patches=terrainMesh(grid,new MeshBasicMaterial(),1).children;
  assert.equal(patches.length,4);
  const a=patches[0].geometry,b=patches[1].geometry;
  assert.equal(a.getAttribute('position'),b.getAttribute('position'));
  assert.equal(a.getAttribute('normal'),b.getAttribute('normal'));
  assert.deepEqual(patches.flatMap(p=>[...p.geometry.index.array]),[...grid.triangles]);
  assert.equal(a.boundingBox.max.x,b.boundingBox.min.x);
  assert.equal(a.boundingBox.max.y,2);
});
