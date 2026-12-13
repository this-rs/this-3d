import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {buildSceneV2,buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {runTrial,replayTrial} from '@this-rs/3d/lab';
import {createWorld} from '@this-rs/3d/world';

function model(id,width=1){
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Marker',mesh:0}],
    buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteLength:36}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[width,1,0]}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
  };
  const raw=Buffer.from(JSON.stringify(doc)), jsonLength=(raw.length+3)&~3;
  const bytes=Buffer.alloc(28+jsonLength+36);
  bytes.writeUInt32LE(0x46546c67,0);bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
  bytes.writeUInt32LE(jsonLength,12);bytes.writeUInt32LE(0x4e4f534a,16);
  bytes.fill(32,20,20+jsonLength);raw.copy(bytes,20);
  bytes.writeUInt32LE(36,20+jsonLength);bytes.writeUInt32LE(0x004e4942,24+jsonLength);
  [0,0,0,width,0,0,0,1,0].forEach((value,i)=>bytes.writeFloatLE(value,28+jsonLength+4*i));
  return {id,bytes,sha256:createHash('sha256').update(bytes).digest('hex'),
    license:'CC0-1.0',provenance:'Original synthetic triangle in scene-assets.test.mjs'};
}

const scene={version:'2',nodes:[
  {id:'gate',asset:'marker',position:[.375,0,0],castsShadow:true},
  {id:'decor',asset:'marker',parent:'gate',position:[0,1,0],visible:false},
  {id:'walker',position:[-2,0,.9],primitive:{kind:'sphere'}},
]};
const shape={kind:'compound',parts:[
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,-.9]},
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,.9]},
]};
const worldDocument={format:'this.world/1',scene,
  simulation:{actors:[{id:'walker',speed:2}],bodies:[{id:'gate',mode:'fixed',shape}]}};
const run=(world,n)=>Array.from({length:n},()=>world.step([world.actor('walker').intent([1,0],world.tick)]));

test('headless scene schema validates IDs, trusted catalog, exclusivity and per-instance budget',async()=>{
  const assetCatalog=await createAssetCatalog([model('marker')]);
  const options={assetCatalog};
  equal(validateSceneV2(scene,options),scene);
  throws(()=>validateSceneV2(scene),/approved host asset catalog required/);
  throws(()=>validateSceneV2(scene,{assetCatalog:{...assetCatalog}}),/approved host asset catalog required/);
  const edit=(asset,extra)=>({version:'2',nodes:[{id:'a',asset,...extra}]});
  throws(()=>validateSceneV2(edit('https://example.test/asset.glb'),options),/invalid catalog ID/);
  throws(()=>validateSceneV2(edit('missing'),options),/unknown catalog ID/);
  throws(()=>validateSceneV2(edit('marker',{primitive:{kind:'box'}}),options),/expected exactly one/);
  throws(()=>validateSceneV2(edit('marker',{uri:'marker.glb'}),options),/unsupported field/);
  throws(()=>validateSceneV2({...scene,assetCatalog},options),/unsupported field/);
  throws(()=>validateSceneV2({version:'2',nodes:Array.from({length:33},(_,i)=>({id:'m-'+i,asset:'marker'}))},options),
    /asset instance budget/);
  throws(()=>buildSceneV2(scene),/approved host asset catalog required/);
  await rejects(buildSceneV2WithAssets(scene),/approved host asset catalog required/);
});

test('async scene adds isolated loaded children to authoritative transforms and disposes resources',async()=>{
  const assetCatalog=await createAssetCatalog([model('marker')]);
  const input=structuredClone(scene);
  const pending=buildSceneV2WithAssets(input,{assetCatalog});
  input.nodes[0].position[0]=10;
  const built=await pending;
  let geometryDisposals=0;
  try{
    const gate=built.objects.get('gate');
    const decor=built.objects.get('decor');
    const a=built.assets.get('gate'),b=built.assets.get('decor');
    equal(gate.isGroup,true);
    equal(gate.position.x,.375);
    equal(decor.parent,gate);equal(decor.visible,false);
    equal(a.root.parent,gate);
    equal(b.root.parent,decor);
    const first=a.root.getObjectByName('Marker'),second=b.root.getObjectByName('Marker');
    ok(first.isMesh);ok(second.isMesh);
    equal(first.castShadow,true);equal(second.castShadow,false);
    ok(first.geometry!==second.geometry);
    for(const mesh of [first,second])mesh.geometry.addEventListener('dispose',()=>geometryDisposals++);
    a.root.position.x=2;
    equal(b.root.position.x,0);equal(gate.position.x,.375);
    equal(built.objects.get('walker').isMesh,true);
  }finally{built.dispose();built.dispose();}
  equal(geometryDisposals,2);
  equal(built.objects.size,0);
});

test('world uses explicit compound proxies, snapshots pin used digests, and lab replays headless',async t=>{
  const catalog=await createAssetCatalog([model('marker')]);
  const catalogWithOtherArt=await createAssetCatalog([model('marker',2)]);
  const catalogWithExtra=await createAssetCatalog([model('spare'),model('marker')]);
  await rejects(createWorld(worldDocument),/approved host asset catalog required/);
  const world=await createWorld(worldDocument,{assetCatalog:catalog});
  const altered=await createWorld(worldDocument,{assetCatalog:catalogWithOtherArt});
  const noProxy=structuredClone(worldDocument);
  noProxy.simulation.bodies=[];
  const passThrough=await createWorld(noProxy,{assetCatalog:catalog});
  t.after(()=>{world.dispose();altered.dispose();passThrough.dispose();});
  const receipts=run(world,120);
  deepEqual(receipts,run(altered,120)); // visual changes do not feed physics
  ok(receipts.some(r=>r.events.some(e=>e.blocked)));
  ok(world.pose('walker').position[0]<0);
  run(passThrough,120);
  ok(passThrough.pose('walker').position[0]>1);
  const snapshot=world.checkpoint();
  await rejects(createWorld(worldDocument,{snapshot,assetCatalog:catalogWithOtherArt}),/does not match world document or asset catalog/);
  const resumed=await createWorld(worldDocument,{snapshot,assetCatalog:catalogWithExtra});
  t.after(()=>resumed.dispose());
  deepEqual(run(resumed,3),run(world,3)); // unused IDs do not affect restore
  const trial=await runTrial({source:worldDocument,assetCatalog:catalog,actor:'walker',seed:7,ticks:20,
    policy:()=>()=>[1,0]},{capture:true});
  deepEqual(await replayTrial(worldDocument,trial,{assetCatalog:catalog}),{matched:true,tick:20});
});

test('a saved editor transform reaches the real catalog-backed renderer without changing the model',async()=>{
  const assetCatalog=await createAssetCatalog([model('marker')]);
  const editor=createSceneEditor(scene,{assetCatalog});
  const metadata=assetCatalog.metadata('marker');
  editor.apply(0,[{id:'gate',position:[3,0,0]}]);
  const saved=JSON.parse(JSON.stringify(editor.snapshot()));
  const built=await buildSceneV2WithAssets(saved,{assetCatalog});
  try {
    deepEqual(built.objects.get('gate').position.toArray(),[3,0,0]);
    deepEqual(built.objects.get('decor').position.toArray(),[0,1,0]);
    deepEqual(assetCatalog.metadata('marker'),metadata);
    editor.undo(1);
    deepEqual(editor.snapshot(),scene);
    deepEqual(built.objects.get('gate').position.toArray(),[3,0,0]);
  } finally {built.dispose();}
});
