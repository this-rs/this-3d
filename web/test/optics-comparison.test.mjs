import test from 'node:test';
import {strict as assert} from 'node:assert';
import {readFile} from 'node:fs/promises';
import {createOpticsRenderer} from '@this-rs/3d/optics';
import {captureOpticsScene} from '@this-rs/3d/optics/three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {comparePixels,experiment,inspectFrame,locateDifferences} from '../examples/optics/compare.js';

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
  for(const shape of ['sphere','slab','cylinder','capsule']){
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
  assert.equal(shapes.size,4);
  assert.equal(original.materials[0].ior,1.52);
});

test('every changing channel counts once, including all band boundaries and background',()=>{
  const delta=Uint8Array.of(0,1,3,4,15,16,255);
  const scene={nodes:[{id:'z'},{id:'a',visible:false},{id:'lens'},{id:'b'}]};
  const ids=Uint32Array.of(2,2,1,2,3,0,2);
  assert.deepEqual(locateDifferences(delta,ids,scene),
    {small:2,moderate:2,large:2,onLens:3,outsideLens:3,lensTotal:4});
  scene.nodes[2].visible=false;
  assert.deepEqual(locateDifferences(delta,new Uint32Array(7),scene),
    {small:2,moderate:2,large:2,onLens:0,outsideLens:6,lensTotal:0});
  assert.throws(()=>locateDifferences(delta,ids,scene),/Unknown surface/);
  assert.throws(()=>locateDifferences(delta,ids.subarray(1),scene),/one surface ID/);
});

test('the 600 × 400 off-axis replay uses the actual centre-ray IDs, including glass',async t=>{
  const original=JSON.parse(await readFile(new URL('../examples/optics/scene.json',import.meta.url)));
  const scene=experiment(original,{shape:'sphere',ior:1.52,x:.8,transmission:true});
  const wasm=await readFile(new URL('../build/optics.wasm',import.meta.url));
  const a=await createOpticsRenderer(wasm), b=await createOpticsRenderer(wasm);
  const live=buildSceneV2(scene);
  t.after(()=>{a.dispose();b.dispose();live.dispose()});
  const opts={samples:4,historyWeight:0};
  const left=a.render(captureOpticsScene(live,scene),600,400,opts);
  const right=b.render(scene,600,400,opts);
  const {ids}=b.guides();
  const originalDiff=comparePixels(left,right);
  assert.equal(originalDiff.changed,0);
  const lensId=scene.nodes.map(n=>n.id).sort().indexOf('lens')+1;
  const center=200*600+400;
  assert.equal(ids[center],lensId);
  assert.notEqual(ids[0],lensId);
  const stats=locateDifferences(originalDiff.delta,ids,scene);
  assert.ok(stats.lensTotal>40000 && stats.lensTotal<80000);
  assert.equal(stats.onLens+stats.outsideLens,0);
  // A one-level alpha edit and two RGB edits on a single other pixel must
  // produce two differences, regardless of the diagnostic amplification.
  left[4*center+3]^=1;
  left[0]^=16;
  left[1]^=2;
  const diff=comparePixels(left,right);
  assert.equal(diff.changed,2);
  assert.deepEqual(locateDifferences(diff.delta,ids,scene),
    {small:1,moderate:0,large:1,onLens:1,outsideLens:1,lensTotal:stats.lensTotal});
});
