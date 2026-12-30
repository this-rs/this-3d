import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Vector3} from 'three';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createWaterfront as owned,waterfrontLots} from '../examples/descent/waterfront.js';
const baseline=process.argv[2];
if(!baseline)throw Error('Provide exact unmodified #437 source waterfront.js');
const {createWaterfront:original}=await import(pathToFileURL(resolve(baseline)));
import {worldFrame} from '../examples/descent/world.js';
import {createFooting} from '../examples/descent/footing.js';
import {treadSurface} from '../examples/descent/tread.js';
import {grid} from '../examples/descent/site.js';
import {terrainJob} from '../examples/descent/geography.js';
import {globalSun,projectSun} from '../src/solar-position.js';
const sourceTarget='nadir/1/front/15/16383/16384/13721/waterfront/1/2/1';
const frame=worldFrame(),sun=new Vector3().fromArray(projectSun(frame.basis,globalSun(frame.basis,12,80))).normalize();
// Actual near/annular terrain + footing + tread surface, same CPU generation as flight.js.
const {data}=terrainJob('mesh',frame,sun);
const feet=createFooting(grid,data),reference={level:0,blend:1};
const tread=treadSurface((x,z,n)=>feet(x,z,reference,n),frame.seed,frame);
const a=original(frame,tread.height,sun),b=owned(frame,tread.height,sun);
const bytes=x=>Buffer.from(x.buffer,x.byteOffset,x.byteLength),sha=x=>createHash('sha256').update(bytes(x)).digest('hex');
for(const k of ['position','normal','uv','pigment']){
  const x=a.mesh.geometry.attributes[k].array,y=b.mesh.geometry.attributes[k].array;
  assert.equal(sha(x),sha(y),k);
  console.log(k,x.length,sha(x));
}
assert.equal(sha(a.mesh.geometry.index.array),sha(b.mesh.geometry.index.array));
assert.equal(sha(a.mesh.material.uniforms.cladding.value.image.data),sha(b.mesh.material.uniforms.cladding.value.image.data));
assert.deepEqual(a.obstacles,b.obstacles);
assert.deepEqual(a.buildings,b.buildings);
assert.equal(b.buildings.length,b.parcels.length);
const seen=new Set(),triangles=b.mesh.geometry.index.count/3;
for(const [i,p] of b.parcels.entries()){
  assert.ok(!seen.has(p.id));seen.add(p.id);
  assert.equal(p.id,b.buildings[i].id);
  assert.equal(p.base,b.buildings[i].base);
  assert.ok(p.triangles[0]<p.triangles[1]&&p.triangles[1]<=triangles);
  assert.ok(p.obstacles[0]<p.obstacles[1]&&p.obstacles[1]<=b.obstacles.length);
  if(i)assert.equal(p.triangles[0],b.parcels[i-1].triangles[1]);
  if(i)assert.equal(p.obstacles[0],b.parcels[i-1].obstacles[1]);
}
const target=b.parcels.find(p=>p.id===sourceTarget);
assert.ok(target);
const old=b.mesh.geometry.index.array;
const kept=Uint32Array.from([...old.slice(0,3*target.triangles[0]),...old.slice(3*target.triangles[1])]);
assert.equal(kept.length,old.length-3*(target.triangles[1]-target.triangles[0]));
assert.equal(sha(old),sha(a.mesh.geometry.index.array),'legacy geometry unchanged');
assert.deepEqual(b.obstacles,a.obstacles,'old collision retained; preview only');
console.log(JSON.stringify({sourceLots:waterfrontLots().length,built:b.parcels.length,triangles,indicesSha:sha(old),
  target,remainingTriangles:kept.length/3,remainingIndicesSHA:sha(kept),claddingSHA:sha(a.mesh.material.uniforms.cladding.value.image.data),
  admission:'preview only; source collision unchanged'}));
a.dispose();b.dispose();
