import {test} from 'node:test';
import assert from 'node:assert/strict';
import {names,views,expectedScene} from './bitmap-native-three-schedule.mjs';
import {backgrounds,sha,expectedCount,validateBackground} from './bitmap-native-three-background-schedule.mjs';

const bind=f=>{f.sceneText=JSON.stringify(f.scene); f.sceneSha256=sha(f.sceneText);return f;};
const fixtures=()=>names.map((id,i)=>({id,bytes:[i],sha256:sha(Buffer.from([i]))}));
function fixture() {
  const original={contract:'bitmap-native-three-witness/v1',width:64,height:64,samples:1,fixtures:fixtures(),
    frames:names.flatMap(asset=>views.map(view=>bind({asset,view,scene:expectedScene(asset,view),ids:[1],depth:[4]})))};
  const source=Buffer.from(JSON.stringify(original));
  const probe={contract:'bitmap-native-three-background/v1',width:64,height:64,samples:1,
    originalNativeSha256:sha(source),fixtures:original.fixtures.map(({id,sha256})=>({id,sha256})),frames:original.frames.flatMap(base=>
      Object.entries(backgrounds).map(([background,zenith])=>bind({...base,background,originalSceneSha256:base.sceneSha256,
        scene:{...base.scene,environment:{sky:{mode:'color',zenith}}}})))};
  return {source,probe};
}
test('all 48 controls bind the same original, reorder does not change validation',()=>{
  const {source,probe}=fixture();assert.equal(probe.frames.length,expectedCount);validateBackground(source,probe);
  probe.frames.reverse();probe.fixtures.reverse();validateBackground(source,probe);
});
for(const [name,mutate] of [
  ['different original SHA',p=>p.originalNativeSha256='bad'],
  ['changed asset hash',p=>p.fixtures[0].sha256='bad'],
  ['changed asset identity',p=>p.fixtures[0].id='other'],
  ['duplicate control instead of one missing',p=>p.frames[1]=p.frames[0]],
  ['wrong background tag',p=>p.frames[0].background='other'],
  ['wrong sky colour with valid hash',p=>{p.frames[0].scene.environment.sky.zenith='#ffffff';bind(p.frames[0]);}],
  ['sky lights added with valid hash',p=>{p.frames[0].scene.environment.environmentLighting={source:'sky'};bind(p.frames[0]);}],
  ['camera changed and rehashed',p=>{p.frames[0].scene.camera.position=[0,0,3];bind(p.frames[0]);}],
  ['light changed and rehashed',p=>{p.frames[0].scene.lights=[{kind:'ambient',intensity:3}];bind(p.frames[0]);}],
  ['material override and rehashed',p=>{p.frames[0].scene.nodes=[{id:'photo',asset:p.frames[0].asset,material:'cooked'}];bind(p.frames[0]);}],
  ['missing control',p=>p.frames.pop()],
  ['old scene SHA changed',p=>p.frames[0].originalSceneSha256='bad'],
  ['native owner changed',p=>p.frames[0].ids=[0]],
  ['native depth changed',p=>p.frames[0].depth=[5]],
  ['sample count changed',p=>p.samples=4],
])test('refuses '+name,()=>{const {source,probe}=fixture();mutate(probe);assert.throws(()=>validateBackground(source,probe));});
