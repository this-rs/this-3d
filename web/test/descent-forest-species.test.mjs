import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {bakeForest} from '../examples/descent/forest.js';
import {tall} from '../examples/descent/ecology.js';
import {worldFrame} from '../examples/descent/world.js';
import {elevation,radius} from '../examples/descent/site.js';

const sun=new Vector3(.748,.36,-.567).normalize();

test('the climate chart keeps the subjects of the forest close-ups',()=>{
  // The cameras look at particular trees, including their lower branches.
  // A viable forest of another species would still break these presets.
  for(const [name,lat,lon,x,z,family,height] of [
    ['aiguilles',-63,-174,20.6364,-41.4928,2,6.234],
    ['epicea',-48,-140,-30.635,-33.552,0,10.250],
    ['racines',4,122,4.1578,3.6835,1,11.052],
    ['nervures',0,0,-12.867,81.1051,1,4.540],
  ]){
    const frame=worldFrame(lat,lon);
    const {packed}=bakeForest(frame.height,sun,frame);
    let matches=0;
    for(let i=0;i<packed.length;i+=16){
      if(Math.hypot(packed[i]-x,packed[i+2]-z)>.01)continue;
      equal(Math.round(.5*packed[i+11]),family,name);
      ok(Math.abs(packed[i+3]/tall(height)-1)<.01,name+' stature');
      matches++;
    }
    equal(matches,1,name+' root');
  }
});

test('a shifted landing preserves the family, stature and vigour of every shared stem',()=>{
  const first=worldFrame(10,20),dx=9,dz=4;
  const {lat,lon}=first.location(dx,radius-(dx*dx+dz*dz)/(4*radius),dz);
  const second=worldFrame(lat,lon);
  function stems(frame){
    const {packed,obstacles}=bakeForest(()=>72,sun,frame);
    equal(packed.length,16*obstacles.length/3);
    const stems=new Map();
    for(let i=0;i<packed.length;i+=16){
      const [x,,z,h,,,gain,,width,,,code,,,,age]=packed.subarray(i,i+16);
      const family=Math.round(.5*code);
      ok(family>=0&&family<=2&&Math.abs(code-2*family)<=.75);
      ok(width>0&&width<=1.25);
      // Height and tint are independent continuous traits, unlike the
      // local x,z coordinates that move with the tangent chart.
      stems.set(h+','+code,{x,z,h,gain,width,age,family});
    }
    return stems;
  }
  const original=stems(first),moved=stems(second),counts=[0,0,0];
  for(const [id,p] of original){
    if(Math.hypot(p.x,p.z)>380)continue;
    const q=moved.get(id);
    ok(q);
    for(const key of ['h','gain','width','age','family'])equal(p[key],q[key]);
    ok(Math.abs(q.x+dx-p.x)<.001&&Math.abs(q.z+dz-p.z)<.001);
    counts[p.family]++;
  }
  ok(counts.every(count=>count>20));
});

test('the authored clearing keeps its own roots and traits when the regional atlas is enabled',()=>{
  const local=bakeForest(elevation,sun),planet=bakeForest(elevation,sun,worldFrame());
  function lake({packed}){
    const records=[];
    for(let k=0;k<packed.length;k+=16){
      if(Math.abs(packed[k])>=448||packed[k+2]<=-181||packed[k+2]>=361)continue;
      // Neighbouring crowns may shade the tree after streaming.
      records.push([...packed.subarray(k,k+12),packed[k+15]]);
    }
    return records;
  }
  const roots=lake(local);
  deepEqual(lake(planet),roots);
  equal(new Set(roots.map(row=>Math.floor(.5*row[11]+.5))).size,3);
});
