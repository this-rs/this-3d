import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {names,views,expectedScene,validateSchedule} from './bitmap-native-three-schedule.mjs';

const bind=frame=>{
  frame.sceneText=JSON.stringify(frame.scene);
  frame.sceneSha256=createHash('sha256').update(frame.sceneText).digest('hex');
  return frame;
};
const fixture=()=>({contract:'bitmap-native-three-witness/v1',width:64,height:64,samples:1,
  fixtures:names.map(id=>({id})),frames:names.flatMap(asset=>views.map(view=>bind({asset,view,scene:expectedScene(asset,view)})))});
test('all 8 named fixtures at all 3 prescribed angles, even if reordered',()=>{
  const data=fixture(); validateSchedule(data); data.frames.reverse(); data.fixtures.reverse(); validateSchedule(data);
});
for(const [name,mutate] of [
  ['duplicate pair replacing another',d=>{d.frames[1]=d.frames[0];}],
  ['missing pair',d=>{d.frames.pop();}],
  ['unknown pair',d=>{d.frames[0].view='other';}],
  ['wrong view despite matching hashes',d=>{d.frames[0].scene.camera.position=[0,0,5];bind(d.frames[0]);}],
  ['wrong light despite matching hashes',d=>{d.frames[0].scene.lights[0].intensity=.5;bind(d.frames[0]);}],
  ['material override despite matching hashes',d=>{d.frames[0].scene.nodes[0].material='cooked';bind(d.frames[0]);}],
  ['wrong tone profile despite matching hashes',d=>{d.frames[0].scene.environment={toneMapping:'aces'};bind(d.frames[0]);}],
  ['scene bytes changed without changing parsed request',d=>{d.frames[0].sceneText+=' ';}],
  ['scene bytes changed with recomputed hash but wrong parsed request',d=>{d.frames[0].sceneText='{}';d.frames[0].sceneSha256=createHash('sha256').update('{}').digest('hex');}],
  ['wrong fixture identity',d=>{d.fixtures[0].id='other';}],
  ['duplicate fixture identity',d=>{d.fixtures[0].id=d.fixtures[1].id;}],
  ['wrong dimensions',d=>{d.width=65;}],
  ['wrong sample count',d=>{d.samples=4;}],
]){
  test('refuses '+name,()=>{const data=fixture();mutate(data);assert.throws(()=>validateSchedule(data));});
}
