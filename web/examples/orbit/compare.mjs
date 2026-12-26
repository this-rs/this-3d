// Feed --input to the Rust sample_batch example, then read the result on stdin.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createCinematic} from '../../presentation/cinematic.js';

const document=readFileSync(new URL('./sequence.json',import.meta.url),'utf8');
const camera=createCinematic(JSON.parse(document));
const frames=Array.from({length:camera.duration*2+1},(_,i)=>i/2);
if(process.argv[2]==='--input'){
  console.log(JSON.stringify([[document,frames]]));
}else{
  const [results]=JSON.parse(readFileSync(0,'utf8'));
  assert.equal(results.length,frames.length);
  let error=0;
  for(const [i,t] of frames.entries()){
    const a=camera.sample(t),b=results[i];
    assert.equal(a.shot,b.shot);
    for(const key of ['position','rotation','fov','blackout']){
      const xs=[a[key]].flat(),ys=[b[key]].flat();
      assert.equal(xs.length,ys.length);
      const delta=sign=>Math.max(...xs.map((x,j)=>Math.abs(x-sign*ys[j])));
      error=Math.max(error,key==='rotation'?Math.min(delta(1),delta(-1)):delta(1));
    }
  }
  assert.ok(error<1e-10);
  console.log(frames.length,'camera samples compared to this-3d-cinematic (Rust), worst error',error);
}
