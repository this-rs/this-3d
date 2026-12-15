import {deepEqual,equal,notEqual,ok,rejects} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Vector3} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createIncrementalLevelPackCooker,loadPackedLevel} from '@this-rs/3d/level-pack';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

// A purpose-built asymmetric triangle: one root, one tip with bind-pose
// translation, and an optional relative morph to exercise admission.
function leafAsset(tipTravel,withMorph=false,withRotation=false){
  const accessors=[], bufferViews=[], parts=[];
  let offset=0;
  function add(data,componentType,type,count,limits={}){
    const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
    const pad=Buffer.alloc((4-bytes.length%4)%4);
    bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});
    accessors.push({bufferView:bufferViews.length-1,componentType,type,count,...limits});
    parts.push(bytes,pad);offset+=bytes.length+pad.length;
    return accessors.length-1;
  }
  const f=(values,type,count,limits)=>add(Float32Array.from(values),5126,type,count,limits);
  const position=f([0,0,0, 1,0,0, 0,1,0],'VEC3',3,{min:[0,0,0],max:[1,1,0]});
  const joints=add(Uint8Array.from([0,0,0,0, 1,0,0,0, 0,1,0,0]),5121,'VEC4',3);
  const weights=f([1,0,0,0, 1,0,0,0, ...(withRotation?[.25,.75,0,0]:[1,0,0,0])],'VEC4',3);
  const deformation=withMorph?f([0,0,0, 0,0,2, 0,0,0],'VEC3',3,{min:[0,0,0],max:[0,0,2]}):null;
  const inv=x=>[1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];
  const bind=f([...inv(0),...inv(-1)],'MAT4',2);
  const time=f([0,1],'SCALAR',2,{min:[0],max:[1]});
  const move=withRotation?f([0,0,0,1, 0,0,1,0],'VEC4',2):f([1,0,0, 1+tipTravel,0,0],'VEC3',2);
  const inflate=withMorph?f([0,1],'SCALAR',2):null;
  const bin=Buffer.concat(parts),doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{name:'Sheet',mesh:0,skin:0},{name:'Base',children:[2]},{name:'Tip',translation:[1,0,0]}],
    buffers:[{byteLength:bin.length}],bufferViews,accessors,
    meshes:[{...(withMorph?{weights:[0],extras:{targetNames:['bow']}}:{}),primitives:[
      {attributes:{POSITION:position,JOINTS_0:joints,WEIGHTS_0:weights},...(withMorph?{targets:[{POSITION:deformation}]}:{})}
    ]}],
    skins:[{joints:[1,2],skeleton:1,inverseBindMatrices:bind}],
    animations:[{name:'flex',samplers:[{input:time,output:move},...(withMorph?[{input:time,output:inflate}]:[])],channels:[
      {sampler:0,target:{node:2,path:withRotation?'rotation':'translation'}},...(withMorph?[{sampler:1,target:{node:0,path:'weights'}}]:[])
    ]}],
  };
  const raw=Buffer.from(JSON.stringify(doc));
  const json=Buffer.concat([raw,Buffer.alloc((4-raw.length%4)%4,0x20)]);
  const header=Buffer.alloc(20), chunk=Buffer.alloc(8);
  [0x46546c67,2,28+json.length+bin.length,json.length,0x4e4f534a].forEach((x,i)=>header.writeUInt32LE(x,4*i));
  chunk.writeUInt32LE(bin.length);chunk.writeUInt32LE(0x004e4942,4);
  const bytes=Buffer.concat([header,json,chunk,bin]);
  return {id:'leaf',bytes,sha256:createHash('sha256').update(bytes).digest('hex'),
    license:'CC0-1.0',provenance:'Original synthetic triangle with a skin and one morph'};
}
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
