// Solves one shared corpus with crates/kinematics and with its JavaScript twin
// and compares every number. The two share no code: trigonometric functions
// come from the platform on each side, so the comparison is to a tolerance
// that this script measures and prints, not bit for bit.
import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {applyDelta, solveAimIk, solveChainIk, solveTwoBoneIk, worldDeltaToLocal} from '../web/presentation/inverse-kinematics.js';

const TOLERANCE=1e-12;
let state=0x9e3779b9;
function random(){
  state^=state<<13;state>>>=0;state^=state>>>17;state^=state<<5;state>>>=0;
  return state/4294967296;
}
const between=(min,max)=>min+(max-min)*random();
const vector=size=>[between(-size,size),between(-size,size),between(-size,size)];
function quaternion(){
  const q=[between(-1,1),between(-1,1),between(-1,1),between(-1,1)], n=Math.hypot(...q);
  return n>.1?q.map(x=>x/n):[0,0,0,1];
}
const twoBone=fields=>({kind:'twoBone',root:[0,1,0],mid:[.1,.5,.05],tip:[0,0,0],target:[.3,.2,.1],
  pole:null,weight:1,minBend:0,maxBend:Math.PI,...fields});
const aim=fields=>({kind:'aim',position:[0,1.6,0],rotation:[0,0,0,1],target:[1,2,3],forward:[0,0,1],
  up:[0,1,0],worldUp:null,maxAngle:Math.PI,weight:1,...fields});
const chain=fields=>({kind:'chain',joints:[[0,0,0],[0,1,0],[0,2,0],[0,3,0]],target:[1,1,1],weight:1,
  iterations:16,tolerance:1e-4,...fields});

const cases=[
  // Defined degenerate cases.
  twoBone({target:[5,5,5]}), twoBone({target:[0,1,0]}), twoBone({mid:[0,.5,0],target:[0,1,0]}),
  twoBone({mid:[0,.5,0],target:[0,.4,0],pole:[0,-1,0]}), twoBone({mid:[0,.5,0],target:[0,.4,0]}),
  twoBone({mid:[0,.7,0],target:[0,1,0]}), twoBone({target:[.2,.4,0],minBend:.5,maxBend:1}),
  twoBone({target:[0,2.5,0]}), twoBone({weight:0}), twoBone({weight:.5,pole:[0,0,1]}),
  aim({target:[0,1.6,0]}), aim({target:[0,1.6,-4]}), aim({target:[0,9,0],worldUp:[0,1,0]}),
  aim({maxAngle:.3}), aim({maxAngle:0}), aim({weight:.25,worldUp:[0,1,0]}),
  aim({rotation:[0,0,0,1e200]}), aim({rotation:[Number.MAX_VALUE,0,0,Number.MAX_VALUE],weight:0}),
  chain({target:[9,9,9]}), chain({target:[0,0,0]}), chain({target:[0,3,0]}), chain({iterations:1}),
  chain({joints:[[0,0,0],[1,0,0]],target:[0,.5,0]}), chain({weight:.5}),
  // Refused inputs: both sides must give the same reason.
  twoBone({mid:[0,1,0]}), twoBone({tip:[.1,.5,.05]}), twoBone({weight:1.5}), twoBone({minBend:2,maxBend:1}),
  twoBone({maxBend:4}), twoBone({root:[2e6,0,0]}), twoBone({pole:[0,2e6,0]}),
  aim({rotation:[0,0,0,0]}), aim({forward:[0,0,0]}), aim({up:[0,0,0]}), aim({up:[0,0,2]}),
  aim({worldUp:[0,0,0]}), aim({maxAngle:4}), aim({weight:-.1}), aim({target:[0,-2e6,0]}),
  chain({joints:[[0,0,0]]}), chain({joints:[[0,0,0],[0,0,0]]}), chain({iterations:0}),
  chain({iterations:65}), chain({tolerance:0}), chain({weight:2}),
  chain({joints:Array.from({length:33},(_,i)=>[0,i,0])}),
];
for(let i=0;i<600;i++){
  const root=vector(3), mid=[root[0]+between(-1,1),root[1]+between(-1,1),root[2]+between(-1,1)];
  const tip=[mid[0]+between(-1,1),mid[1]+between(-1,1),mid[2]+between(-1,1)];
  const far=i%5===0?6:1.5, minBend=i%7===0?between(0,1):0, maxBend=i%7===0?between(1,3):Math.PI;
  cases.push(twoBone({root,mid,tip,target:[root[0]+between(-far,far),root[1]+between(-far,far),root[2]+between(-far,far)],
    pole:i%3===0?null:vector(1),weight:i%4===0?random():1,minBend,maxBend}));
}
for(let i=0;i<400;i++){
  cases.push(aim({position:vector(3),rotation:quaternion(),target:vector(5),
    forward:i%2?[0,0,1]:[1,0,0],up:i%2?[0,1,0]:[0,.5,1],worldUp:i%3===0?null:[0,1,0],
    maxAngle:i%4===0?between(0,2):Math.PI,weight:i%5===0?random():1}));
}
for(let i=0;i<300;i++){
  const count=2+Math.floor(random()*7), joints=[vector(2)];
  for(let j=1;j<count;j++){
    const previous=joints[j-1];
    joints.push([previous[0]+between(-.6,.6),previous[1]+between(.2,1),previous[2]+between(-.6,.6)]);
  }
  const reach=i%6===0?12:2.5;
  cases.push(chain({joints,target:[joints[0][0]+between(-reach,reach),joints[0][1]+between(-reach,reach),
    joints[0][2]+between(-reach,reach)],weight:i%4===0?random():1,iterations:1+Math.floor(random()*32),
    tolerance:i%2?1e-4:1e-3}));
}
for(let i=0;i<100;i++)cases.push({kind:'local',parentWorld:quaternion(),animatedWorld:quaternion(),delta:quaternion()});

const run=spawnSync('cargo',['run','--quiet','--locked','-p','this-3d-kinematics','--example','solve_cases'],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),input:JSON.stringify(cases),
  encoding:'utf8',timeout:240_000,maxBuffer:64*1024*1024,
});
if(run.error||run.status!==0)throw new Error(run.stderr,{cause:run.error});
const native=JSON.parse(run.stdout);
equal(native.length,cases.length);

function twin({kind,...input}){
  try{
    if(kind==='twoBone')return solveTwoBoneIk(input);
    if(kind==='aim')return solveAimIk(input);
    if(kind==='chain')return solveChainIk(input);
    return {local:worldDeltaToLocal(input.parentWorld,input.animatedWorld,input.delta),
      applied:applyDelta(input.delta,input.animatedWorld)};
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return {error:error.message};
  }
}
let numbers=0,worst=0,identical=0,refused=0;
function compare(a,b,path){
  if(typeof b==='number'){
    equal(typeof a,'number',path);
    const delta=Math.abs(a-b);worst=Math.max(worst,delta);numbers++;
    if(Object.is(a,b))identical++;
    ok(delta<=TOLERANCE,path+': '+a+' != '+b);return;
  }
  if(b===null||typeof b!=='object'){equal(a,b,path);return;}
  equal(Array.isArray(a),Array.isArray(b),path);
  deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
  for(const key of Object.keys(b))compare(a[key],b[key],path+'.'+key);
}
for(const [i,input] of cases.entries()){
  const web=twin(input);
  if('error' in native[i])refused++;
  compare(web,native[i],input.kind+'#'+i);
}
ok(refused>=20,'the corpus must keep its refused inputs');

// Cost of the JavaScript twin on this machine: the best of several rounds,
// so that a busy machine does not inflate it.
const leg=twoBone({pole:[0,0,1]}), spine=chain({});
function cost(solve,input){
  let best=Infinity;
  for(let round=0;round<8;round++){
    const rounds=25_000, start=process.hrtime.bigint();
    for(let i=0;i<rounds;i++)solve(input);
    best=Math.min(best,Number(process.hrtime.bigint()-start)/rounds);
  }
  return best;
}
const strip=({kind,...input})=>input;
const twoBoneNs=cost(solveTwoBoneIk,strip(leg)), aimNs=cost(solveAimIk,strip(aim({worldUp:[0,1,0]})));
const chainNs=cost(solveChainIk,strip(spine));
ok(twoBoneNs*100<2e6,'100 two-bone chains must stay under 2 ms in JavaScript');
console.log(`Inverse kinematics: ${cases.length} cases (${refused} refused with the same reason), ${numbers} numbers, `
  +`${identical} bit-identical, max numeric delta ${worst} (tolerance ${TOLERANCE}).`);
console.log(`JavaScript cost: two-bone ${twoBoneNs.toFixed(0)} ns, aim ${aimNs.toFixed(0)} ns, `
  +`4-joint chain ${chainNs.toFixed(0)} ns; 100 two-bone chains ${(twoBoneNs/1e4).toFixed(4)} ms.`);
