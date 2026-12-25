// Recreate all modes and query the displaced labels on both runtimes. No
// rasterisation here. Shader float32 precision is a separate rendering concern.
import {execFileSync} from 'node:child_process';
import {deepEqual,equal,throws} from 'node:assert/strict';
import {createSwell,wakeHeight,createTrail,createRelease,cruise} from '../web/presentation/swell.js';

let seed=123456;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const commands=[],expected=[];
function record(command,result){
  commands.push(command.join(' '));
  expected.push(result);
}
let spectra=0,samples=0,foamSamples=0,wakeSamples=0,refused=0;
function run(wind,direction,depth,seed){
  const sea=createSwell({wind,direction,depth,seed});
  record(['new',wind,direction,depth,seed],sea.waves.flatMap(
    w=>[w.kx,w.kz,w.amplitude,w.omega,w.phase,w.steepness]));
  spectra++;
  function sample(x,z,time){
    const s=sea.sample(x,z,time);
    record(['sample',x,z,time],[...s.position,...s.normal,...s.velocity,s.jacobian]);
    samples++;
    const f=sea.foam(x,z,time);
    record(['foam',x,z,time],[f.source,f.fresh,f.residual]);
    foamSamples++;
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

function wake(x,d,speed){
  record(['wake',x,d,speed],[wakeHeight(x,d,speed)]);
  wakeSamples++;
}
for(const speed of [0,.5,1.5,7,10,14]){
  for(const d of [-3.1,-3,-2.75,-1.15,0,1.77,2.25,3,3.21,12,90,90.1]){
    for(const x of [-3,0,.4,1,7,20])wake(x,d,speed);
  }
}
for(let n=0;n<2048;n++)wake(24*random()-12,100*random()-5,14*random());

function refuse(command,invoke,message){
  throws(invoke,{name:'RangeError',message});
  record(command,message);
  refused++;
}
const sea=createSwell();
for(const bad of [NaN,Infinity,-Infinity,1e7+.1]){
  refuse(['sample',bad,1,2],()=>sea.sample(bad,1,2),'InvalidSample');
  refuse(['foam',bad,1,2],()=>sea.foam(bad,1,2),'InvalidSample');
  refuse(['wake',bad,1,2],()=>wakeHeight(bad,1,2),'InvalidSample');
  refuse(['new',bad,0,80,1],()=>createSwell({wind:bad}),'InvalidWind');
  refuse(['new',1,0,bad,1],()=>createSwell({depth:bad}),'InvalidDepth');
  if(!Number.isFinite(bad))refuse(['new',1,bad,80,1],()=>createSwell({direction:bad}),'InvalidDirection');
}
for(const speed of [-.01,14.01,Infinity,NaN])
  refuse(['wake',0,2,speed],()=>wakeHeight(0,2,speed),'InvalidSample');

// Compare the entire packed field before WebGL filtering, not selected pixels.
let washMaps=0,washBytes=0;
const course=[[0,8],[1.003,14],[1.022,0],[3.1,4],[5.3,0]];
for(const high of [false,true]){
  const trail=createTrail(high);
  for(const [time,log] of [[0,course],[1.016,course],[1.4,course],[4.32,course],
    [1.12,[[0,0],[1.003,14],[1.022,0]]],[11,course],[1e7,[[0,14]]]]){
    const path=log.map(([time,speed])=>({time,speed}));
    const {speed,distance}=cruise(time,0,path);
    const active=trail.update(time,0,path);
    record(['wash',time,high,...log.flat()],{motion:[speed,distance,active],bytes:Buffer.from(trail.data)});
    washMaps++;
    washBytes+=trail.data.length;
  }
  for(const log of [[],[[1,8]],[[0,5],[2,15]],[[0,1],[1,8],[1,0]]]){
    const path=log.map(([time,speed])=>({time,speed}));
    refuse(['wash',0,high,...log.flat()],()=>trail.update(0,0,path),'InvalidSample');
  }
}

const release=createRelease();
let releasedHeights=0;
const gradual=[[0,8]];
for(let i=1;i<=36;i++)gradual.push([2.5+i/24,4+4*Math.cos(Math.PI*i/36)]);
for(const [time,log] of [[0,course],[1.003,course],[1.013,course],[2,course],[4.32,course],
  [5.3,course],[11.3,course],[1.013,course],[4.85,gradual],[1e7,[[0,14],[1e7-.123,0]]],
  [8.8,[[0,8],[1,0],[8,7],[8.2,7]]]]){
  const active=release.update(time,log.map(([time,speed])=>({time,speed})));
  const bytes=Buffer.alloc(release.data.byteLength);
  release.data.forEach((value,i)=>bytes.writeFloatBE(value,4*i));
  record(['release',time,...log.flat()],{motion:active,bytes});
  releasedHeights+=release.data.length;
}
refuse(['release',1,0,9,1,16],()=>release.update(1,[{time:0,speed:9},{time:1,speed:16}]),'InvalidSample');

const actual=execFileSync('cargo',['run','--quiet','--locked','--release','-p','this-3d',
  '--example','swell_trace'],{cwd:new URL('../',import.meta.url),encoding:'utf8',
  input:commands.join('\n')+'\n',maxBuffer:16*1024*1024,timeout:240000}).trim().split(/\r?\n/);
equal(actual.length,expected.length);
let identicalFields=0;
for(const [i,row] of expected.entries()){
  if(typeof row==='string')equal(actual[i],row,commands[i]);
  else if(row.bytes){
    const [motion,pixels]=actual[i].split(' ');
    deepEqual(JSON.parse(motion),row.motion,commands[i]);
    const bytes=Buffer.from(pixels,'hex');
    equal(bytes.length,row.bytes.length,commands[i]);
    const mismatch=bytes.findIndex((byte,index)=>byte!==row.bytes[index]);
    equal(mismatch,-1,commands[i]+' mismatch at byte '+mismatch);
  }
  else{
    deepEqual(JSON.parse(actual[i]),row,commands[i]);
    identicalFields+=row.length;
  }
}
console.log('Swell parity OK.',{spectra,samples,foamSamples,wakeSamples,washMaps,washBytes,releasedHeights,refused,identicalFields});
