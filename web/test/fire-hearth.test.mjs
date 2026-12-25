import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Box3,Scene} from 'three';
import {createHearth} from '../examples/fire-studio/hearth.mjs';
import {createFirewood} from '../examples/fire-studio/firewood.mjs';

test('the pile settles towards the dirt as the charge burns away',()=>{
  const wood=createFirewood();
  function bounds(remaining){
    wood.update({time:2,intensity:1,remaining});
    const box=new Box3();
    wood.object.updateMatrixWorld(true);
    wood.object.traverseVisible(mesh=>{
      if(mesh.isMesh)box.expandByObject(mesh);
    });
    return box;
  }
  try{
    const full=bounds(1), small=bounds(.125);
    ok(full.min.y<=-.31&&full.max.y>0);
    ok(small.min.y<=-.31&&small.max.y<full.max.y);
    // At one eighth of the volume the distance to the bed halves.
    ok(Math.abs((small.max.y+.31)*2-(full.max.y+.31))<1e-6);
    ok(bounds(0).isEmpty());
  }finally{wood.dispose();}
});

test('switching fuel releases shared textures, instances and point shadow materials once on teardown',()=>{
  const scene=new Scene(), hearth=createHearth(scene);
  const disposed=new Map();
  function track(asset){
    if(!asset||disposed.has(asset))return;
    disposed.set(asset,0);
    asset.addEventListener('dispose',()=>disposed.set(asset,disposed.get(asset)+1));
  }
  for(const fuel of ['wood','methane','charcoal','wax','ethanol','propane','wood']){
    hearth.setFuel(fuel);
    hearth.update({time:1,intensity:1,remaining:.5});
    scene.traverseVisible(mesh=>{
      if(!mesh.isMesh)return;
      if(mesh.isInstancedMesh)track(mesh);
      track(mesh.geometry);
      if(mesh.castShadow){
        ok(mesh.customDistanceMaterial?.isMeshDistanceMaterial);
        track(mesh.customDistanceMaterial);
      }
      for(const material of [mesh.material].flat()){
        track(material);
        for(const value of Object.values(material))if(value?.isTexture)track(value);
      }
    });
  }
  ok(disposed.size>0);
  hearth.dispose();
  equal(scene.children.length,0);
  for(const [asset,count] of disposed)equal(count,1,asset.type);
});
