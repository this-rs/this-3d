import test from 'node:test';
import assert from 'node:assert/strict';
import {frame,modules} from '../src/virtual-geometry-program.js';
test('the first draw compacts admitted canonical ranks, the late draw retains its exact depth',()=>{
 const names=frame.passes.map(p=>p.name);
 const all=['choose','visibility, prepare ranks','visibility, clear ranks','visibility, gather ranks','visibility, prefix tiles','visibility, prefix blocks','visibility, emit ranks','draw','pyramid','choose, later','draw, later','visibility, dispatch','visibility, seed','visibility, first ties','visibility, late ties','visibility, finish','pyramid, later'];
 assert.deepEqual(names.slice(0,all.length),all);
 for(const p of frame.passes.slice(1,7))assert.equal(p.if,'dense');
 const first=frame.passes.find(p=>p.name==='draw'),late=frame.passes.find(p=>p.name==='draw, later'),replay=frame.passes.find(p=>p.name==='visibility, first ties');
 assert.equal(first.render.indices.buffer,'corners, early');
 assert.equal(late.render.indices.buffer,'corners');
 assert.equal(replay.if,'replay');
 assert.equal(frame.programs.canonical_tie.depth,'equal');
 assert.equal(replay.render.readOnly,true);
 assert.equal(frame.passes.find(p=>p.name==='visibility, late ties').render.readOnly,true);
 assert.deepEqual(frame.programs.canonical_tie.color,[]);
 assert.equal(frame.programs.draw.depth,true);
});
test('depth equality and independent canonical tuple, without epsilon or slot-based ordering',()=>{
 const shader=modules['canonical-ties.wgsl'];
 assert.match(shader,/bitcast<u32>\(depth\)!=bitcast<u32>\(it.at.z\)/);
 assert.match(shader,/x.thing<y.thing/);
 assert.match(shader,/x.cluster<y.cluster/);
 assert.match(shader,/\(a&127u\)<\(b&127u\)/);
 assert.match(shader,/atomicCompareExchangeWeak/);
 assert.match(shader,/atomicOr\(&tie_report\[0\],2u\)/);
 assert.match(modules['canonical-indices.wgsl'],/if\(atomicLoad\(&drawing\[7\]\)!=0u\)\{return;\}/);
});
test('seed and finish do not bind the same visibility texture for read and write',()=>{
 assert.deepEqual(frame.programs.seed_visibility.binds,{'0':'numbers','1':'write'});
 assert.deepEqual(frame.programs.finish_visibility.binds,{'1':'write','2':'laid'});
 assert.equal(frame.textures.seen.storage,true);
});
