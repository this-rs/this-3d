import {deepEqual,equal,ok} from 'node:assert/strict';
import test from 'node:test';
import {createWorld} from '@this-rs/3d/world';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';
import {lab} from '../support/world-fixture.mjs';

test('sampling world poses and simulating absent output preserves genuine receipts exactly',async t=>{
  const plain=await createWorld(lab), audible=await createWorld(lab);
  t.after(()=>{plain.dispose();audible.dispose();});
  const active=audible.actor('alpha'), control=plain.actor('alpha');
  let accepted=0,unavailable=0;
  for(let i=0;i<80;i++){
    const move=i<40?[1,0]:[0,1];
    deepEqual(audible.step([active.intent(move,audible.tick)]),plain.step([control.intent(move,plain.tick)]));
    const a=audible.pose('alpha').position, b=audible.pose('beta').position;
    const [cue]=sampleSpatialAudio({position:a,forward:[0,0,-1],up:[0,1,0]},[{id:'beta',position:b}],{outputAvailable:i%2===0});
    if(cue.status==='active'){ok(cue.gain>0);accepted++;}
    if(cue.status==='unavailable'){equal(cue.gain,0);unavailable++;}
  }
  equal(accepted,40);equal(unavailable,40);
  deepEqual(audible.journal(),plain.journal());
  deepEqual(audible.checkpoint(),plain.checkpoint());
});
