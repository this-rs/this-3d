import {deepEqual, equal, throws} from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from 'three';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {scene} from '../examples/scene-v2/fixture.js';

test('builds arbitrary meshes, material/texture, lights and perspective camera without DOM', () => {
  const built=buildSceneV2(scene);
  const crystal=built.objects.get('crystal');
  equal(crystal.geometry.index.count,24);
  deepEqual([...crystal.geometry.index.array.slice(0,3)],[0,1,2]);
  equal(crystal.material.isMeshPhysicalMaterial,true);
  equal(built.objects.get('ground').material.map.image.width,128);
  equal(built.camera.fov,42);
  equal(built.scene.children.at(-1).children.filter(x=>x.isLight).length,2);
  let disposed=0;
  crystal.geometry.addEventListener('dispose',()=>disposed++);
  built.dispose();built.dispose();
  equal(disposed,1);equal(built.objects.size,0);
});
test('resolves children after their parents and supports orthographic framing', () => {
  const sample=structuredClone(scene);
  sample.nodes[1].parent='ground';sample.nodes.reverse();
  sample.nodes[1].position=[2,0,0];
  sample.camera={kind:'orthographic',position:[4,3,6],zoom:2};
  const b=buildSceneV2(sample);
  deepEqual(b.objects.get('crystal').getWorldPosition(new Vector3()).toArray(),[2,2.4,0]);
  equal(b.camera.isOrthographicCamera,true);equal(b.camera.zoom,2);
  b.dispose();
});
test('rejects broken meshes, cycles, and unsupported forms before rendering', () => {
  for(const [mutate,why] of [
    [s=>s.nodes[0].mesh.indices[0]=100,/indices/],
    [s=>{s.nodes[0].parent='crystal';s.nodes[1].parent='ground'},/cycle/],
    [s=>s.textures[0]={id:'floor-grid',kind:'image',image:{url:'https://example.test/t.png'}},/unsupported field|local procedural/],
    [s=>s.version='1',/version/],
    [s=>s.nodes[0].mesh.uvs=null,/uvs/],
    [s=>s.camera.target=s.camera.position,/degenerate/],
  ]){
    const sample=structuredClone(scene);mutate(sample);
    throws(()=>validateSceneV2(sample),why);
  }
});
