import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateSchedule,names,views,expectedScene} from './bitmap-native-three-schedule.mjs';

export const backgrounds={black:'#000000',red:'#ff0000'};
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const expectedCount=names.length*views.length*Object.keys(backgrounds).length;
export function validateBackground(originalBytes,probe) {
  const original=JSON.parse(originalBytes); validateSchedule(original);
  assert.equal(probe.contract,'bitmap-native-three-background/v1');
  assert.equal(probe.originalNativeSha256,sha(originalBytes),'wrong original receipt');
  assert.equal(probe.width,64); assert.equal(probe.height,64); assert.equal(probe.samples,1);
  const a=original.fixtures.map(row=>{
    assert.ok(Array.isArray(row.bytes)&&row.bytes.every(b=>Number.isInteger(b)&&b>=0&&b<=255),'invalid GLB');
    assert.equal(sha(Buffer.from(row.bytes)),row.sha256,'original asset SHA');
    return {id:row.id,sha256:row.sha256};
  });
  const sort=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(sort(probe.fixtures),sort(a),'fixture identity or hash changed');
  assert.equal(probe.frames.length,expectedCount);
  const pending=new Set(names.flatMap(name=>views.flatMap(view=>Object.keys(backgrounds).map(bg=>[name,view,bg].join('/')))));
  const old=new Map(original.frames.map(f=>[f.asset+'/'+f.view,f]));
  for(const f of probe.frames){
    assert.ok(pending.delete([f.asset,f.view,f.background].join('/')),'unexpected or duplicate control');
    const base=old.get(f.asset+'/'+f.view);
    assert.equal(f.originalSceneSha256,base.sceneSha256,'original scene SHA');
    assert.equal(sha(f.sceneText),f.sceneSha256,'control scene SHA');
    assert.deepEqual(JSON.parse(f.sceneText),f.scene);
    assert.deepEqual(f.scene,{...expectedScene(f.asset,f.view),environment:{sky:{mode:'color',zenith:backgrounds[f.background]}}},'only the sky colour may change, no environment lighting');
    assert.deepEqual(f.ids,base.ids,'native owner changed');
    assert.deepEqual(f.depth,base.depth,'native depth changed');
  }
  assert.equal(pending.size,0,'missing control');
  return original;
}
