import test from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {Group, Mesh, BoxGeometry, MeshBasicMaterial} from 'three';
import {createAssetLod} from '../src/asset-lod.js';

function setup(){
  const worldAnchor=new Group(), visual=new Group(), sibling=new Group();
  const geometry=new BoxGeometry(), material=new MeshBasicMaterial();
  worldAnchor.position.set(1,2,3);worldAnchor.add(visual,sibling);
  const levels=['near','mid','far'].map((id,i)=>({
    id,from:i*10,node:new Mesh(geometry,material),
  }));
  visual.add(...levels.map(l=>l.node));
  return {worldAnchor,visual,sibling,levels};
}
test('view LOD uses a hysteresis band and never changes identity or world transform',()=>{
  const {worldAnchor,visual,levels}=setup(),lod=createAssetLod(visual,levels,{hysteresis:1});
  equal(lod.sample(5).id,'near');equal(lod.sample(10.9).id,'near');
  equal(lod.sample(11).id,'mid');equal(lod.sample(9.5).id,'mid');
  equal(lod.sample(8.9).id,'near');
  equal(lod.sample(25).id,'far');
  deepEqual(levels.map(x=>x.node.visible),[false,false,true]);
  deepEqual(worldAnchor.position.toArray(),[1,2,3]);
  lod.dispose();deepEqual(levels.map(x=>x.node.visible),[true,true,true]);
});
test('a detached visual is not modified and ambiguous configurations fail',()=>{
  const {visual,sibling,levels}=setup();const lod=createAssetLod(visual,levels);
  lod.sample(12);sibling.add(levels[1].node);
  throws(()=>lod.sample(2),/visual root/);
  levels[1].node.visible=false;lod.dispose();equal(levels[1].node.visible,false);
  throws(()=>createAssetLod(visual,[levels[0],{...levels[2],id:levels[0].id}]),/Invalid/);
});
