// Compare each GPU input to the native simulation, including the ordering
// of translucent instances. No GPU or reference images needed for this test.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {equal,ok} from 'node:assert/strict';
import {Rain,packGlass,bladeStrips,dropCapacity} from '../web/examples/rainy-street/beads.mjs';
import {duration} from '../web/examples/rainy-street/traffic.mjs';

// The scheduled sweep begins between ticks 187 and 188. Exercise a second
// seed with two manual sweeps, including a redundant request mid-sweep.
const cases=[[903,duration*60,[Math.floor(3.12*60)]],[0,166,[0,20,91]]];
const run=spawnSync('cargo',['run','--quiet','--locked','-p','this-3d-liquid','--example','windshield_cases',JSON.stringify(cases)],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:['ignore','pipe','pipe'],
  timeout:120_000,maxBuffer:160*1024*1024
});
if(run.error || run.status!==0)throw new Error(run.stderr?.toString(),{cause:run.error});
const packed=run.stdout;
const beads=new Float32Array(dropCapacity*4),seeds=new Float32Array(dropCapacity);
const ridge=new Uint8Array(bladeStrips);
let offset=0,frames=0,total=0;
function compare(array,length,label){
  for(let i=0;i<length;i++){
    const value=packed.readFloatLE(offset);
    if(!Object.is(value,array[i]))equal(value,array[i],label+'['+i+']');
    offset+=4;
  }
}
for(const [seed,ticks,wipes] of cases){
  const rain=new Rain(seed);
  for(let tick=0;tick<=ticks;tick++){
    const label='seed '+seed+' tick '+tick+' ';
    const count=packGlass(rain,beads,seeds,ridge);
    ok(count<=dropCapacity,label+'too many instances');
    equal(packed.readUInt32LE(offset),count,label+'instance count');
    equal(packed.readUInt32LE(offset+4),rain.blade,label+'blade tick');
    equal(packed.readFloatLE(offset+8),Math.fround(rain.angle),label+'blade angle');
    equal(packed.readFloatLE(offset+12),Math.fround(rain.drained),label+'drainage');
    offset+=16;
    ok(packed.subarray(offset,offset+bladeStrips).equals(ridge),label+'water ridge');
    offset+=bladeStrips;
    compare(beads,4*count,label+'bead');
    compare(seeds,count,label+'seed');
    total+=count;
    frames++;
    if(tick===ticks)break;
    if(wipes.includes(tick))rain.wipe();
    rain.step(1/60);
  }
}
equal(offset,packed.length);
console.log('Windshield: '+frames+' matching states, '+total+' matching drop and trail instances.');
