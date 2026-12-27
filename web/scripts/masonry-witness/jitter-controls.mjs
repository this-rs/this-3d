// Test-only phase contract: actual draw submissions follow the public
// renderer's 16-entry Halton sequence (count starts 0, increments each draw).
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
// A changed producer must requalify the phase mapping rather than silently
// carrying over this witness. Count every submitted draw; no private GPU API.
export function checkJitterSource(source){
 const fragments=['const jitter = Array.from({length: 16}, (_, k) => [2, 3].map(base => Math.fround(halton(k + 1, base) - 0.5)));','count = 0, last = null','const still = view.steady !== true, turn = count % 2, aside = still ? [0, 0] : jitter[count % jitter.length];','const dx = Math.fround(2 * aside[0] / size[0]), dy = Math.fround(2 * aside[1] / size[1]);','own.clip[4 * c] += Math.fround(dx * own.clip[4 * c + 3]);','own.clip[4 * c + 1] -= Math.fround(dy * own.clip[4 * c + 3]);'];
 if(!fragments.every(x=>source.includes(x))||(source.match(/\bcount\+\+;/g)||[]).length!==1)throw Error('Public renderer Halton phase contract changed');
}
export const settledPhase=k=>((25*k+24)%16); // original qualified 8,1,10
export const sweepPhases=Array.from({length:16},(_,i)=>(i+2)%16); // after view1 phase1; ends phase1 again
export function checkFramePhase(frameIndex,jitterPhase,expected){
 if(!Number.isSafeInteger(frameIndex)||frameIndex<0||jitterPhase!==frameIndex%16||jitterPhase!==expected)throw Error('Missing or wrong actual jitter phase');
}
export function checkSweep(rows){
 if(rows.length!==16)throw Error('Incomplete jitter sweep');
 for(let i=0;i<rows.length;i++){
  const r=rows[i];if(i&&r.frameIndex!==rows[i-1].frameIndex+1)throw Error('Nonconsecutive jitter draw');
  checkFramePhase(r.frameIndex,r.jitterPhase,sweepPhases[i]);
 }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(process.argv.length!==3||process.argv[2]!=='--self-test')throw Error('node jitter-controls.mjs --self-test');
 assert.deepEqual([0,1,2].map(settledPhase),[8,1,10]);
 const q=sweepPhases.map((jitterPhase,i)=>({frameIndex:50+i,jitterPhase}));checkSweep(q);
 assert.throws(()=>checkSweep(q.slice(1)),/Incomplete/);
 assert.throws(()=>checkSweep(q.map((r,i)=>i===4?{...r,jitterPhase:0}:r)),/wrong actual/);
 assert.throws(()=>checkSweep(q.map((r,i)=>i===4?{...r,frameIndex:r.frameIndex+16}:r)),/Nonconsecutive/);
 assert.throws(()=>checkFramePhase(49,2,1),/wrong actual/);
 console.log('5/5 actual jitter phase controls passed; no GPU');
}
