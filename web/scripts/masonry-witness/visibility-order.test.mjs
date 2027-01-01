import assert from 'node:assert/strict';
import {canonicalWinner,resolveEmitted,probeTarget,captureVisibilityOrder} from './visibility-order-probe.mjs';
let tests=0;
const a={key:[0,5078,59],depth:1016950607},b={key:[0,5079,16],depth:1016950607},c={key:[0,1,1],depth:1016950606};
for(const p of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]])assert.deepEqual(canonicalWinner(p),a);
tests++;
assert.deepEqual(canonicalWinner([a,{...c,depth:a.depth+1}]),{...c,depth:a.depth+1});tests++;
assert.throws(()=>canonicalWinner([{key:[0,0,0],depth:0x7f800000}]),/invalid candidate/);tests++;
const d=new Uint8Array(128),v=new DataView(d.buffer);v.setUint32(28,5078,true);v.setUint32(92,5079,true);const ranges=[{first:0,count:2,byteOffset:0}];
const first=[59,100,101],second=[(1<<8)|16,(1<<8)|17,(1<<8)|18];
let x=resolveEmitted([{label:'draw',words:new Uint32Array([...first,...second])}],ranges,d,a.key);
assert.equal(x.index,0);x=resolveEmitted([{label:'draw',words:new Uint32Array([...second,...first])}],ranges,d,a.key);assert.equal(x.index,3);tests++;
assert.throws(()=>resolveEmitted([{label:'draw',words:new Uint32Array([...first,...first])}],ranges,d,a.key),/repeated/);tests++;
assert.throws(()=>resolveEmitted([{label:'draw',words:new Uint32Array(second)}],ranges,d,a.key),/missing/);tests++;
assert.equal(probeTarget('masonry-direct',1,'jitter-3').pixel[0],115);assert.equal(probeTarget('masonry-clay',1,'jitter-3'),null);tests++;
// Fake encoder is intentionally only a CPU control of capture ordering, not a
// GPU witness. The second pass overwrites the same index memory.
globalThis.GPUBufferUsage={COPY_DST:1,MAP_READ:2};globalThis.GPUMapMode={READ:1};
const clicks=[];
function buf(size){return {size,bytes:new Uint8Array(size),async mapAsync(){},getMappedRange(){return this.bytes.buffer},destroy(){}};}
const device={createBuffer({size}){return buf(size);}};
const drawing={buffers:{drawing:buf(288),corners:buf(24)}};
const native={copyBufferToBuffer(s,so,d,at,size){clicks.push('copy');d.bytes.set(s.bytes.subarray(so,so+size),at);},beginRenderPass({label}){clicks.push(label);return {setPipeline(){},setBindGroup(){},setIndexBuffer(){},drawIndexedIndirect(){clicks.push('indirect')},end(){}};}};
const set=(arr,...words)=>new Uint32Array(arr.bytes.buffer).set(words);
set(drawing.buffers.drawing,6,1,0,0,0,2,2,0);
new Uint32Array(drawing.buffers.drawing.bytes.buffer).set([6,1,0,0,0,2,2,0],64);
set(drawing.buffers.corners,...first,...second);
const probe=captureVisibilityOrder(device,drawing,native,2);
function pass(label,offset){const p=probe.encoder.beginRenderPass({label});p.setPipeline({});p.setBindGroup(0,{});p.setBindGroup(1,{});p.setIndexBuffer(drawing.buffers.corners,'uint32');p.drawIndexedIndirect(drawing.buffers.drawing,offset);p.end();}
pass('draw',0);set(drawing.buffers.corners,...second,...first);pass('draw, later',256);
const captured=await probe.finish();
assert.deepEqual(clicks,['copy','copy','draw','indirect','copy','copy','draw, later','indirect']);
assert.deepEqual([...captured[0].words],[...first,...second]);assert.deepEqual([...captured[1].words],[...second,...first]);tests++;
assert.throws(()=>captureVisibilityOrder(device,drawing,native,3),/prefix exceeds/);tests++;
console.log(tests+'/'+tests+' visibility diagnostics pure controls passed; no GPU demonstrated');
