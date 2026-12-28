import assert from 'node:assert/strict';
import {snowTexels} from './material-array.js';
import {maps} from './scans.js';

assert.ok(!Object.values(maps).some(name=>name.startsWith('snow_02_')));
const bytes=snowTexels(),n=1024;
assert.equal(bytes.length,n*n*4);
assert.deepEqual(bytes,snowTexels(),'revisiting a site preserves the crystal field');

// Check slopes across the wrap as well as over the interior. A constant
// white material would pass the low-frequency test but lose all glints.
const height=(x,y)=>bytes[4*(((y+n)%n)*n+(x+n)%n)+2];
let energy=0;
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=4*(y*n+x),u=bytes[i]-128,v=bytes[i+1]-128;
  assert.equal(u,2*(height(x-1,y)-height(x+1,y)));
  assert.equal(v,2*(height(x,y-1)-height(x,y+1)));
  energy+=u*u+v*v;
}
const rms=Math.sqrt(energy/(2*n*n));
assert.ok(rms>8&&rms<20,'resolved crystals have shallow slopes');

// At a boot width (~6–8 cm), averaged grain should be almost neutral
// even in the worst patch. Offset blocks by half a width to catch seams.
const size=32;
for(let y=0;y<n;y+=size/2)for(let x=0;x<n;x+=size/2){
  const sums=[0,0,0,0];
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const start=4*(((y+j)%n)*n+(x+i)%n);
    for(let c=0;c<4;c++)sums[c]+=bytes[start+c]-128;
  }
  assert.ok(sums.every(sum=>Math.abs(sum)<1.5*size*size),`coherent mark at ${x},${y}`);
}
console.log('Clean snow grain, seamless normals and neutral boot-scale averages');
