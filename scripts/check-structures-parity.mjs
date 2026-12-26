// Check both endpoints, shear jumps and interior sections against the native no_std solver.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {beamResponse, beamSection} from '../web/src/structures.js';

let seed=1911;
function random() {
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return seed/2**32;
}
const cases=[];
for (let i=0;i<256;i++) {
  const l=.1+random()*11, h=l/(10+random()*20);
  const beam=[l,h*(.2+random()),h,300+8000*random(),1e9*(1+random()*200)];
  const loads=Array.from({length:i%13},(_,j)=>[j%7===1 ? l : j%7===2 ? 0 : j%7===3 ? l/2 : random()*l,1e4*random()]);
  for (const x of [0,l,l*random(),loads[0]?.[0] ?? l/2]) cases.push([...beam,x,...loads.flat()]);
}
for (const [index,value] of [[0,0],[1,-1],[2,NaN],[3,0],[4,0],[5,4],[6,-1],[7,-200],[1,1e308]]) {
  const row=[2,.1,.2,700,11e9,.9,.5,981];
  row[index]=value;
  cases.push(row);
}
const input=cases.map(row=>row.join(' ')).join('\n')+'\n';
const trace=execFileSync('cargo',['run','--locked','--quiet','--release','-p','this-3d','--example','structures_trace'],
  {cwd:new URL('../',import.meta.url),encoding:'utf8',input}).trim().split(/\r?\n/);
assert.equal(trace.length,cases.length);
let fields=0, refused=0;
for (const [i,row] of cases.entries()) {
  const [spanM,widthM,heightM,densityKgM3,youngPa,xM,...pairs]=row;
  const beam={spanM,widthM,heightM,densityKgM3}, loads=[];
  for (let j=0;j<pairs.length;j+=2) loads.push({positionM:pairs[j],forceN:pairs[j+1]});
  let web;
  try {
    web=[...Object.values(beamResponse(beam,loads,youngPa)),...Object.values(beamSection(beam,loads,youngPa,xM))];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    assert.equal(trace[i],error.message,'refusal '+i);
    refused++;
    continue;
  }
  assert.deepEqual(web,JSON.parse(trace[i]),'beam '+i);
  fields+=web.length;
}
assert.equal(refused,9);
console.log('Beam parity OK. '+cases.length+' cases, '+fields+' identical doubles, '+refused+' matching refusals.');
