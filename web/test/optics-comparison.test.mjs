import test from 'node:test';
import {strict as assert} from 'node:assert';
import {readFile} from 'node:fs/promises';
import {createOpticsRenderer} from '@this-rs/3d/optics';
import {captureOpticsScene} from '@this-rs/3d/optics/three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {comparePixels,experiment,inspectFrame} from '../examples/optics/compare.js';

test('parity counts even one level and one alpha change, never hides errors',()=>{
  const black=Uint8Array.of(0,0,0,255,0,0,0,255);
  const diff=comparePixels(black,Uint8Array.of(0,0,0,254,1,2,3,255));
  assert.equal(diff.changed,2);
  assert.equal(diff.maximum,3);
  assert.equal(diff.mae,7/8);
  assert.deepEqual(diff.delta,Uint8Array.of(1,3));
  assert.throws(()=>comparePixels(black,black.subarray(0,4)));
  assert.equal(inspectFrame('delta',{rgba:black,depth:[1,1]},diff).changed,2);
});

test('each lens shape survives an independent live Three snapshot with 4-sample AA',async t=>{
  const original=JSON.parse(await readFile(new URL('../examples/optics/scene.json',import.meta.url)));
  const wasm=await readFile(new URL('../build/optics.wasm',import.meta.url));
  const a=await createOpticsRenderer(wasm), b=await createOpticsRenderer(wasm);
  t.after(()=>{a.dispose();b.dispose()});
  const shapes=new Set();
  for(const shape of ['sphere','slab','cylinder']){
    const scene=experiment(original,{shape,x:.09,ior:2.11,transmission:true});
    const live=buildSceneV2(scene);
    try {
      const fromThree=captureOpticsScene(live,scene);
      const opts={samples:4,historyWeight:.65};
      const left=a.render(fromThree,132,88,opts);
      const right=b.render(scene,132,88,opts);
      assert.equal(comparePixels(left,right).changed,0);
      shapes.add(Buffer.from(left).toString('base64'));
      live.objects.get('lens').position.x+=.21;
      const moved=a.render(captureOpticsScene(live,scene),132,88,opts);
      assert.ok(comparePixels(moved,right).changed>100);
    } finally { live.dispose(); }
  }
  assert.equal(shapes.size,3);
  assert.equal(original.materials[0].ior,1.52);
});
