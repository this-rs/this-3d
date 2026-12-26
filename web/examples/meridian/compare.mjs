// Optional cross-runtime check. Run from the repository with Cargo on PATH.
import {execFile} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCinematic} from '../../presentation/cinematic.js';

const json=readFileSync(new URL('./sequence.json',import.meta.url),'utf8');
const camera=createCinematic(JSON.parse(json));
const ticks=Array.from({length:camera.duration*2+1},(_,i)=>i/2);
const output=await new Promise((resolve,reject)=>{
  const command=execFile('cargo',[
    'run','--quiet','--locked','-p','this-3d-cinematic','--example','sample_batch'
  ],{cwd:new URL('../../../',import.meta.url),encoding:'utf8'},
    (error,stdout)=>error?reject(error):resolve(stdout));
  command.stdin.end(JSON.stringify([[json,ticks]]));
});
const [native]=JSON.parse(output);
assert.equal(native.length,ticks.length);
let worst=0;
for(const [i,tick] of ticks.entries()){
  const js=camera.sample(tick),rust=native[i];
  assert.equal(js.shot,rust.shot);
  for(const key of ['position','rotation','fov','blackout']){
    const a=[js[key]].flat(),b=[rust[key]].flat();
    assert.equal(a.length,b.length);
    const delta=sign=>Math.max(...a.map((value,j)=>Math.abs(value-sign*b[j])));
    const error=key==='rotation'?Math.min(delta(1),delta(-1)):delta(1);
    assert.ok(error<1e-10,`${key} differs at ${tick} by ${error}`);
    worst=Math.max(worst,error);
  }
}
console.log(ticks.length,'camera poses agree with Rust, max absolute error',worst);
