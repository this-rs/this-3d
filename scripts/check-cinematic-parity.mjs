import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createCinematic} from '../web/presentation/cinematic.js';

const demo=JSON.parse(readFileSync(new URL('../web/examples/cinematic/sequence.json',import.meta.url)));
const clone=()=>structuredClone(demo);
const valid=[[demo,Array.from({length:1201},(_,i)=>i/4).concat([143.999999999,144,144.000000001,-1,301,0])]];
const dirs=[[0,0,4],[0,0,-4],[4,0,0],[-4,0,0],[0,4,0],[2,4,8],[.02,0,-4],[-.02,0,-4]];
// Include the antipodal half-turn tie, roll, different basis branches, and
// the near-parallel interpolation branch. Compare rotations as orientations.
for(const [i,p] of dirs.entries())for(const [j,q] of dirs.entries()){
  const d=clone();
  for(const [k,v] of [p,q].entries()){
    const key=d.shots[0].keys[k];
    Object.assign(key,{position:v,target:[0,0,0],up:v[1]===4&&v[2]===0?[0,0,1]:
      (i+j)%3===0?[0,-1,0]:[0,1,0]});
  }
  valid.push([d,[0,1.25,36,72,108,143.5,144,300,72]]);
}
// Broader orientations and lens values with a reproducible seed.
let seed=0x5ca7a1;
const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const v=()=>Array.from({length:3},()=>200*next()-100);
for(let i=0;i<48;i++){
  const d=clone();
  for(const s of d.shots)for(const key of s.keys){
    Object.assign(key,{position:v(),target:v(),up:v(),fov:5+155*next(),ease:i%2?'linear':'smooth'});
  }
  valid.push([d,[0,22.3,36,72,101.7,143.5,144,150,299,300,0]]);
}
const invalid=[
  d=>d.version=2,d=>d.duration=0,d=>d.duration=300.5,
  d=>d.shots.length=0,d=>d.shots[1].id=d.shots[0].id,d=>d.shots[0].id='a/b',
  d=>d.shots[0].fadeIn=null,d=>d.shots[0].fadeOut=145,d=>d.shots[1].end=299,
  d=>d.shots[0].keys[0].at=1,d=>d.shots[0].keys[1].at=0,d=>d.shots[0].keys[1].at=145,
  d=>d.shots[0].keys[0].position=[1,2],d=>d.shots[0].keys[0].position=[10001,2,3],
  d=>d.shots[0].keys[0].target=d.shots[0].keys[0].position,
  d=>Object.assign(d.shots[0].keys[0],{position:[0,0,4],target:[0,0,0],up:[0,0,1]}),
  d=>d.shots[0].keys[0].ease=null,d=>d.shots[0].keys[0].up=null,d=>d.shots[0].keys[0].fov=171,
  d=>d.shots[0].script='unsupported',
].map(m=>{const d=clone();m(d);return [d,[0]];});
const cases=[...valid,...invalid].map(([d,t])=>[JSON.stringify(d),t]);
// JSON numbers with no fractional value (1.0, 144.0) must behave like ints.
cases.push([JSON.stringify(demo).replace('"version":1','"version":1.0').replace('"end":144','"end":144.0'),[0,144]]);
const run=spawnSync('cargo',['run','--quiet','--locked','-p','this-3d-cinematic','--example','sample_batch'],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),input:JSON.stringify(cases),
  encoding:'utf8',timeout:120_000,maxBuffer:4*1024*1024,
});
if(run.error||run.status!==0)throw new Error(run.stderr,{cause:run.error});
const actual=JSON.parse(run.stdout);
equal(actual.length,cases.length);
let frames=0,worstScalar=0,worstRotation=0;
for(const [i,[document,ticks]] of cases.entries()){
  let js;
  try{js=createCinematic(JSON.parse(document));}catch(e){if(!(e instanceof RangeError))throw e;}
  if(i>=valid.length&&i<valid.length+invalid.length){
    equal(js,undefined,`JS accepted invalid document ${i}`);
    equal(actual[i],null,`Rust accepted invalid document ${i}`);
    continue;
  }
  ok(js);equal(actual[i].length,ticks.length);
  for(const [j,tick] of ticks.entries()){
    if(tick<0||tick>js.duration){equal(actual[i][j],null);continue;}
    const a=actual[i][j],b=js.sample(tick);frames++;
    equal(a.shot,b.shot,`cut at case ${i}, tick ${tick}`);
    deepEqual(Object.keys(a).sort(),Object.keys(b).sort());
    const scalar=Math.max(...a.position.map((v,k)=>Math.abs(v-b.position[k])),
      Math.abs(a.fov-b.fov),Math.abs(a.blackout-b.blackout));
    const qdiff=s=>Math.hypot(...a.rotation.map((v,k)=>v-s*b.rotation[k]));
    const quat=Math.min(qdiff(1),qdiff(-1));
    worstScalar=Math.max(worstScalar,scalar);worstRotation=Math.max(worstRotation,quat);
    ok(scalar<1e-10&&quat<1e-10,`case ${i}, tick ${tick}: ${scalar}, ${quat}`);
  }
}
console.log(`Cinematic parity: ${frames} frames, ${invalid.length} invalid documents; max scalar delta ${worstScalar}, quaternion delta ${worstRotation}.`);
