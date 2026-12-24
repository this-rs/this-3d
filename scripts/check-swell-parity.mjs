// Recreate all modes and query the displaced labels on both runtimes. No
// rasterisation here. Shader float32 precision is a separate rendering concern.
import {execFileSync} from 'node:child_process';
import {deepEqual,equal,throws} from 'node:assert/strict';
import {createSwell} from '../web/presentation/swell.js';

let seed=123456;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const commands=[],expected=[];
function record(command,result){
  commands.push(command.join(' '));
  expected.push(result);
}
let spectra=0,samples=0,refused=0;
function run(wind,direction,depth,seed){
  const sea=createSwell({wind,direction,depth,seed});
  record(['new',wind,direction,depth,seed],sea.waves.flatMap(
    w=>[w.kx,w.kz,w.amplitude,w.omega,w.phase,w.steepness]));
  spectra++;
  function sample(x,z,time){
    const s=sea.sample(x,z,time);
    record(['sample',x,z,time],[...s.position,...s.normal,...s.velocity,s.jacobian]);
    samples++;
  }
  sample(0,0,0);
  sample(-1e7,1e7,-1e7);
  for(let n=0;n<40;n++)sample(20*random()-10,-400*random(),n/12);
}

run(10,.42,80,1);
for(const wind of [0,3,7,10,16,30]){
  for(const depth of [.1,.4,2,8,90,11000])run(wind,Math.PI,depth,0xffffffff);
}
for(let n=0;n<64;n++)run(30*random(),12*random()-6,.1+50*random(),Math.floor(random()*2**32));

function refuse(command,invoke,message){
  throws(invoke,{name:'RangeError',message});
  record(command,message);
  refused++;
}
const sea=createSwell();
for(const bad of [NaN,Infinity,-Infinity,1e7+.1]){
  refuse(['sample',bad,1,2],()=>sea.sample(bad,1,2),'InvalidSample');
  refuse(['new',bad,0,80,1],()=>createSwell({wind:bad}),'InvalidWind');
  refuse(['new',1,0,bad,1],()=>createSwell({depth:bad}),'InvalidDepth');
  if(!Number.isFinite(bad))refuse(['new',1,bad,80,1],()=>createSwell({direction:bad}),'InvalidDirection');
}

const actual=execFileSync('cargo',['run','--quiet','--locked','--release','-p','this-3d',
  '--example','swell_trace'],{cwd:new URL('../',import.meta.url),encoding:'utf8',
  input:commands.join('\n')+'\n',maxBuffer:8*1024*1024,timeout:240000}).trim().split(/\r?\n/);
equal(actual.length,expected.length);
let identicalFields=0;
for(const [i,row] of expected.entries()){
  if(typeof row==='string')equal(actual[i],row,commands[i]);
  else{
    deepEqual(JSON.parse(actual[i]),row,commands[i]);
    identicalFields+=row.length;
  }
}
console.log('Swell parity OK.',{spectra,samples,refused,identicalFields});
