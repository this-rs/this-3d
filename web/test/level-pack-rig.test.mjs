import {deepEqual,equal,notEqual,ok,rejects,throws} from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from 'three';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadAssetGlb} from '@this-rs/3d/assets/three';
import {createAssetAnimator, setAssetMorphWeights} from '@this-rs/3d/asset-animation';
import {createAssetCatalog, POSITION_MORPH_PROFILE} from '@this-rs/3d/assets';
import {createIncrementalLevelPackCooker,loadPackedLevel,POSITION_MORPH_LEVEL_PACK_FORMAT} from '@this-rs/3d/level-pack';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

import {leafAsset} from './fixtures/rig-glb.mjs';

const fixture=()=>['gallery','relay','untouched'].map(id=>({id,document:{format:'this.world/1',
  scene:{version:'2',nodes:[
    ...(id==='untouched'?[]:[{id:'flex-sheet',asset:'leaf',position:[3,0,0]}]),
    {id:'ball',position:[0,2,0],primitive:{kind:'sphere'}}
  ]},simulation:{bodies:[{id:'ball',mode:'dynamic',shape:{kind:'sphere',radius:.25}}]}}}));
const close=(actual,expected)=>actual.forEach((v,i)=>ok(Math.abs(v-expected[i])<1e-6,`${actual} ≠ ${expected}`));

test('packed skin follows the exact clock at a known vertex and leaves World unchanged',async()=>{
 const cooker=createIncrementalLevelPackCooker(),levels=fixture();
 const one=await createAssetCatalog([leafAsset(2)]),two=await createAssetCatalog([leafAsset(4)]);
 const first=await cooker.cook(levels,{assetCatalog:one});
 const repeat=await cooker.cook(levels,{assetCatalog:one});
 equal(first.text,repeat.text);deepEqual(repeat.reused,['gallery','relay','untouched']);
 const next=await cooker.cook(levels,{assetCatalog:two});
 deepEqual(next.validated,['gallery','relay']);deepEqual(next.reused,['untouched']);
 notEqual(JSON.parse(first.text).assets[0].sha256,JSON.parse(next.text).assets[0].sha256);
 for(const [text,atHalf] of [[first.text,2],[next.text,3]]){
  const level=await loadPackedLevel(text,'gallery');
  const built=await buildSceneV2WithAssets(level.document.scene,{assetCatalog:level.assetCatalog});
  const world=await createWorld(level.document,{assetCatalog:level.assetCatalog});
  try {
   const asset=built.assets.get('flex-sheet'),root=asset.root,mesh=root.getObjectByName('Sheet');
   ok(mesh.isSkinnedMesh);equal(mesh.skeleton.bones.length,2);
   const animator=createAssetAnimator(root,asset.clips,{approvedNames:['flex']});
   const before=world.checkpoint(), point=new Vector3();
   animator.play('flex',{atTick:30});
   function take(tick){
     animator.sample(tick);built.scene.updateMatrixWorld(true);
     return mesh.getVertexPosition(1,point).toArray();
   }
   close(take(30),[1,0,0]);close(take(60),[atHalf,0,0]);close(take(90),[2*atHalf-1,0,0]);
   close(take(60),[atHalf,0,0]); // reversible based on the explicit clock
   deepEqual(world.checkpoint(),before);
   equal(world.tick,0);
  } finally {built.dispose();world.dispose();}
 }
});

test('a standard morph fixture is refused at catalog admission rather than silently flattened',async()=>{
 await rejects(createAssetCatalog([leafAsset(2,true)]),/without morph targets/);
});

// This position is independent of Three: pivot (1,0,0), source offset (-1,1,0).
// The tip turns 90° at t=.5 -> offset (-1,-1,0), then 180° -> (+1,-1,0).
// A 1/4 root + 3/4 tip partition gives heights 1, -.5, -.5.
test('a packed rotating joint preserves its pivot and blends two nonzero weights',async()=>{
 const catalog=await createAssetCatalog([leafAsset(0,false,true)]), cooker=createIncrementalLevelPackCooker();
 const packed=await cooker.cook(fixture(),{assetCatalog:catalog});
 const level=await loadPackedLevel(packed.text,'gallery');
 const built=await buildSceneV2WithAssets(level.document.scene,{assetCatalog:level.assetCatalog});
 try {
   const asset=built.assets.get('flex-sheet'),root=asset.root,mesh=root.getObjectByName('Sheet');
   const animator=createAssetAnimator(root,asset.clips,{approvedNames:['flex']});
   animator.play('flex',{atTick:30});
   const sample=tick=>{
     animator.sample(tick);built.scene.updateMatrixWorld(true);
     close(mesh.getVertexPosition(1,new Vector3()).toArray(),[1,0,0]);
     return mesh.getVertexPosition(2,new Vector3()).toArray();
   };
   close(sample(30),[0,1,0]);close(sample(60),[0,-.5,0]);close(sample(90),[1.5,-.5,0]);
   close(sample(60),[0,-.5,0]);
 } finally {built.dispose();}
});

const morphFormat = {format:POSITION_MORPH_LEVEL_PACK_FORMAT};
const staticMorph = (edit) => leafAsset(2,true,false,{animatedMorph:false,edit});
function pairFixture(){
 const out=fixture();
 const nodes=out[0].document.scene.nodes;
 nodes.push({id:'sister',asset:'leaf',position:[-3,0,0]});
 return out;
}

test('opt-in pack keeps a named static morph and independent skinned instances; not physics',async()=>{
 const cooker=createIncrementalLevelPackCooker(),levels=pairFixture();
 const catalog=await createAssetCatalog([staticMorph()],{},POSITION_MORPH_PROFILE);
 await rejects(cooker.cook(levels,{assetCatalog:catalog}),/catalog profile does not match/);
 await rejects(loadAssetGlb({metadata:id=>catalog.metadata(id),read:id=>catalog.read(id)},'leaf'),/without morph targets/);
 const first=await cooker.cook(levels,{assetCatalog:catalog,...morphFormat});
 const repeat=await cooker.cook(levels,{assetCatalog:catalog,...morphFormat});
 equal(first.text,repeat.text);deepEqual(repeat.reused,['gallery','relay','untouched']);
 await rejects(loadPackedLevel(first.text,'gallery'),/unsupported format/);
 const level=await loadPackedLevel(first.text,'gallery',morphFormat);
 const built=await buildSceneV2WithAssets(level.document.scene,{assetCatalog:level.assetCatalog});
 const world=await createWorld(level.document,{assetCatalog:level.assetCatalog});
 try {
   const read=id=>{
     const asset=built.assets.get(id), root=asset.root, mesh=root.getObjectByName('Sheet');
     const anim=createAssetAnimator(root,asset.clips,{approvedNames:['flex']});
     anim.play('flex',{atTick:30});anim.sample(60);
     return {root,mesh,read(){built.scene.updateMatrixWorld(true);return mesh.getVertexPosition(1,new Vector3()).toArray();}};
   };
   const a=read('flex-sheet'), b=read('sister'), before=world.checkpoint();
   ok(a.mesh.isSkinnedMesh&&b.mesh.isSkinnedMesh);
   equal(a.mesh.skeleton.bones.length,2);
   notEqual(a.mesh.skeleton.bones[0],b.mesh.skeleton.bones[0]);
   notEqual(a.mesh.morphTargetInfluences,b.mesh.morphTargetInfluences);
   setAssetMorphWeights(a.root,{bow:.25});setAssetMorphWeights(b.root,{bow:.75});
   close(a.read(),[2,0,.5]);close(b.read(),[2,0,1.5]);
   assertThrowsAtomic(a,b);
   setAssetMorphWeights(a.root,{bow:0}); close(a.read(),[2,0,0]);close(b.read(),[2,0,1.5]);
   setAssetMorphWeights(a.root,{bow:.25});close(a.read(),[2,0,.5]);
   deepEqual(world.checkpoint(),before);equal(world.tick,0);
 } finally {built.dispose();world.dispose();}
});
function assertThrowsAtomic(a,b){
 let reads=0;
 setAssetMorphWeights(a.root,{get bow(){return ++reads===1?.25:2;}});
 equal(reads,1);
 close(a.read(),[2,0,.5]);close(b.read(),[2,0,1.5]);
 for(const weights of [{bow:1.02},{bow:0,unknown:.5}]){
   throws(()=>setAssetMorphWeights(a.root,weights),/Invalid named|Unknown named/);
   close(a.read(),[2,0,.5]);close(b.read(),[2,0,1.5]);
 }
}

test('instantiated POSITION morph budget counts repeated accessor slots and mesh nodes',async()=>{
 const reuse=(instances)=>(d)=>{
   const m=d.meshes[0], target=m.primitives[0].targets[0];
   m.primitives[0].targets=Array.from({length:8},()=>target);
   m.extras.targetNames=Array.from({length:8},(_,i)=>'shape'+i);
   delete m.weights;
   for(let i=1;i<instances;i++)d.scenes[0].nodes.push(d.nodes.push({mesh:0})-1);
 };
 await createAssetCatalog([staticMorph(reuse(1))],{decodedBytes:512},POSITION_MORPH_PROFILE);
 await rejects(createAssetCatalog([staticMorph(reuse(2))],{decodedBytes:512},POSITION_MORPH_PROFILE),
   /instantiated POSITION morph budget/);
});

test('static POSITION profile rejects unsupported, malformed, or unbounded morphs',async()=>{
 for(const [edit,reason] of [
   [(d)=>delete d.meshes[0].extras,/needs?|need unique/],
   [(d)=>d.meshes[0].primitives[0].targets[0].NORMAL=1,/only POSITION/],
   [(d)=>d.meshes[0].primitives.push({...d.meshes[0].primitives[0],targets:[]}),/inconsistent/],
   [(d)=>d.nodes[0].weights=[1.1],/invalid POSITION morph weights/],
   [(d)=>{const a=d.meshes[0].primitives[0].targets[0].POSITION;d.accessors[a].min[0]=-1;},/inconsistent POSITION morph bounds/],
   [(d,bin)=>{const a=d.accessors[d.meshes[0].primitives[0].targets[0].POSITION];bin.writeFloatLE(10001,d.bufferViews[a.bufferView].byteOffset);},/POSITION morph displacement budget/],
 ]){
   await rejects(createAssetCatalog([staticMorph(edit)],{},POSITION_MORPH_PROFILE),reason);
 }
 await rejects(createAssetCatalog([leafAsset(2,true)],{},POSITION_MORPH_PROFILE),/unsupported animation channel/);
});

test('same id and bytes cannot cross-reuse the renderer admission cache between pack formats',async()=>{
 const cooker=createIncrementalLevelPackCooker(), levels=fixture(), plain=leafAsset(2);
 const legacy=await createAssetCatalog([plain]), opted=await createAssetCatalog([plain],{},POSITION_MORPH_PROFILE);
 const first=await cooker.cook(levels,{assetCatalog:legacy});
 const second=await cooker.cook(levels,{assetCatalog:opted,...morphFormat});
 deepEqual(second.validated,['gallery','relay','untouched']);
 notEqual(JSON.parse(first.text).levels[0].sha256,JSON.parse(second.text).levels[0].sha256);
 const directory=await mkdtemp(join(tmpdir(),'this-morph-pack-'));
 const path=join(directory,'level.json');
 try{
   await cooker.write(path,levels,{assetCatalog:opted,...morphFormat});
   await rejects(cooker.write(path,levels,{assetCatalog:legacy,...morphFormat}),/catalog profile/);
   equal(await readFile(path,'utf8'),second.text);
 }finally{await rm(directory,{force:true,recursive:true});}
 const retained=await cooker.cook(levels,{assetCatalog:opted,...morphFormat});
 deepEqual(retained.reused,['gallery','relay','untouched']);equal(retained.text,second.text);
 await rejects(loadPackedLevel(first.text,'gallery',morphFormat),/unsupported format/);
});
