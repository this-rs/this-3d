// Fixed schedule of the opt-in native fixture exporter; independent of the renderer.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export const names = ['base', 'base-flat', 'mr', 'mr-swapped', 'mr-r', 'normal-minus', 'normal-plus', 'normal-flat'];
export const views = ['front', 'left', 'right'];
const cameras = {
  front: {position: [0, 0, 4], direction: [-1, .4, -1]},
  left: {position: [-1.4, .6, 4], direction: [-1, -.4, -1]},
  right: {position: [1.4, -.6, 4], direction: [1, .4, -1]},
};
const hash = text => createHash('sha256').update(text).digest('hex');

export function expectedScene(name, view) {
  const {position, direction} = cameras[view];
  return {version:'2',
    camera:{kind:'orthographic',position,target:[0,0,0],left:-1.2,right:1.2,bottom:-1.2,top:1.2},
    lights:name.startsWith('base')?[{kind:'ambient',color:'#ffffff',intensity:1}]:
      [{kind:'ambient',color:'#ffffff',intensity:.1},{kind:'directional',direction,intensity:2}],
    materials:[{id:'cooked',baseColor:[1,1,1],roughness:1}],
    nodes:[{id:'photo',asset:name}]};
}

export function validateSchedule(data) {
  assert.equal(data.contract,'bitmap-native-three-witness/v1');
  assert.equal(data.width,64); assert.equal(data.height,64); assert.equal(data.samples,1);
  assert.ok(Array.isArray(data.fixtures) && Array.isArray(data.frames),'missing schedule arrays');
  assert.deepEqual(data.fixtures.map(row=>row.id).sort(),[...names].sort(),'fixture identities');
  assert.equal(data.frames.length,names.length*views.length,'frame count');
  const pending=new Set(names.flatMap(name=>views.map(view=>name+'/'+view)));
  for(const frame of data.frames){
    assert.ok(pending.delete(frame.asset+'/'+frame.view),'unexpected or duplicate fixture/view');
    assert.equal(typeof frame.sceneText,'string','missing exact scene bytes');
    assert.equal(hash(frame.sceneText),frame.sceneSha256,'scene SHA256');
    assert.deepEqual(JSON.parse(frame.sceneText),frame.scene,'scene text and parsed object diverge');
    assert.deepEqual(frame.scene,expectedScene(frame.asset,frame.view),'camera/light/material/asset schedule');
  }
  assert.equal(pending.size,0,'missing fixture/view');
}
