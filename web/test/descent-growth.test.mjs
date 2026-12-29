import test from 'node:test';
import {deepEqual,equal,notEqual,ok,throws} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {planetGrowthAt,planetClimateAt} from '@this-rs/3d/explorer';
import {worldFrame} from '../examples/descent/world.js';
import {bakeForest,footOf} from '../examples/descent/forest.js';
import {obstacles,createSoftwareBiome} from '../examples/descent/software-biome.js';
import {createPlacement} from '../examples/descent/placement.js';
import {birdPose,birdTracks} from '../examples/descent/habitat-birds.js';
import {createHabitat} from '../examples/descent/habitat.js';
import {nestPatch} from '../examples/descent/habitat-nest.js';

const sample=options=>planetGrowthAt({lat:-21,lon:57,altitude:100,...options});

test('soil and shelter limit productivity, thermal extremes still matter on wet sites',()=>{
  const base=sample();
  for(const degraded of [{wet:.1},{stress:.7},{exposure:.7},{shelter:.1}]){
    const other=sample(degraded);
    for(const key of ['water','productivity','treeScale','birdScale'])ok(other[key]<base[key]);
  }
  const shade=sample({shelter:1});
  ok(shade.minimum>base.minimum&&shade.maximum<base.maximum);
  for(const [a,b] of [[{lat:4,lon:122},{exposure:1}],[{lat:62,lon:47},{altitude:1700}]]){
    const mild=sample(a),extreme=sample({...a,...b});
    equal(mild.water,extreme.water);
    for(const key of ['productivity','treeScale','birdScale'])ok(mild[key]>extreme[key]);
  }
  const fed=sample({food:1});
  equal(fed.productivity,base.productivity);
  equal(fed.treeScale,base.treeScale);
  ok(fed.birdScale>base.birdScale);
});

test('cohorts share extremes while individuals vary within bounded growth ranges',()=>{
  const cold=new Set(),hot=new Set();
  for(let generation=0;generation<32;generation++){
    const a=sample({generation}),b=sample({generation,seed:42});
    deepEqual(sample({generation}),a);
    for(const k of ['water','minimum','maximum','productivity'])equal(a[k],b[k]);
    notEqual(a.treeScale,b.treeScale);
    notEqual(a.birdScale,b.birdScale);
    cold.add(a.minimum);hot.add(a.maximum);
    for(const lat of [-90,-63,-18,0,45,90]){
      const site={lat,lon:-180,altitude:generation*151,food:generation%2,wet:generation%2,
        generation,seed:-38721};
      const west=planetGrowthAt(site),east=planetGrowthAt({...site,lon:180});
      for(const key in west)ok(Math.abs(west[key]-east[key])<1e-8);
      const c=planetClimateAt(site);
      ok(west.minimum<c.temperature-c.amplitude&&west.maximum>c.temperature+c.amplitude);
      ok(west.productivity>=0&&west.productivity<=west.water&&west.water<=1);
      ok(west.treeScale>.47&&west.treeScale<1.36);
      ok(west.birdScale>.76&&west.birdScale<1.26);
    }
  }
  equal(cold.size,32);equal(hot.size,32);
  for(const invalid of [{seed:NaN},{generation:-1},{generation:1.2},{generation:2**32},
    {food:1.01},{shelter:-1},{stress:2},{wet:null}])throws(()=>sample(invalid),RangeError);
  throws(()=>worldFrame(0,0,-1),RangeError);
});

test('a drier cohort changes the same rooted trees, contact discs, crown widths and CPU trees',t=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  const stems=generation=>{
    const frame=worldFrame(-21,57,generation);
    const {packed,obstacles:discs}=bakeForest(frame.height,sun,frame);
    const key=(x,z)=>Math.fround(x)+','+Math.fround(z);
    const roots=new Map();
    for(let i=0;i<packed.length;i+=16){
      const x=packed[i],z=packed[i+2];
      if(Math.hypot(x,z)<=95)roots.set(key(x,z),{h:packed[i+3],width:packed[i+8],foot:footOf(packed,i)});
    }
    const contacts=obstacles(frame);
    let checked=0;
    for(let i=0;i<discs.length;i+=3){
      const [x,z,r]=discs.subarray(i,i+3);
      if(Math.hypot(x,z)>12)continue;
      const {h,foot}=roots.get(key(x,z));
      // One walks around the bark that is drawn. The trees of the CPU are
      // simpler, at the same roots.
      ok(Math.abs(foot.walk-r)<1e-6&&r>foot.r&&r<foot.reach);
      ok(contacts.some(d=>d.x===x&&d.z===z&&Math.abs(d.radius-.019*h)<1e-6));
      checked++;
    }
    ok(checked>0);
    let seen=0;
    createSoftwareBiome(frame).scatter(0,0,95,(x,z,y,h,type)=>{
      if(type!=='pine')return;
      equal(roots.get(key(x,z)).h,Math.fround(h));
      seen++;
    });
    equal(seen,roots.size);
    return roots;
  };
  const first=stems(0),later=stems(1);
  ok(first.size>100);
  equal(first.size,later.size);
  let before=0,after=0,narrower=0;
  for(const [root,tree] of first){
    const other=later.get(root);
    before+=tree.h;
    after+=other.h;
    narrower+=other.width<tree.width;
  }
  ok(after<.96*before&&narrower>.8*first.size);
  t.diagnostic(first.size+' stems at (-21, 57), mean height '+(before/first.size).toFixed(2)+
    ' m then '+(after/first.size).toFixed(2)+' m');
});

test('flying and brooding birds carry individual cohort sizes into their instance matrices',t=>{
  const origin=worldFrame(4,122,1),first=worldFrame(4,122);
  const routes=frame=>birdTracks(frame,createPlacement(frame));
  const nearest=routes(origin).filter(b=>b.species==='tanager'&&!b.rank)
    .sort((a,b)=>Math.hypot(a.roost.centre.x,a.roost.centre.z)-Math.hypot(b.roost.centre.x,b.roost.centre.z))[0];
  const before=routes(first).find(b=>b.seed===nearest.seed&&!b.rank);
  notEqual(before.scale,nearest.scale);
  notEqual(before.roost.guardScale,nearest.roost.guardScale);
  const habitat=createHabitat({origin,groundAt:origin.height,uniforms:{seconds:{value:0}}});
  t.after(()=>habitat.dispose());
  const camera=new PerspectiveCamera(54,16/9,.1,1000),{x,z}=nearest.roost.centre;
  const {guard}=nestPatch(nearest.roost,origin.height);
  camera.position.set(x,guard.y,z+1);
  habitat.update(1.7,camera,0);
  const birds=habitat.group.children[1],m=birds.instanceMatrix.array;
  function scaleAt({x,y,z}){
    for(let k=0;k<birds.count*16;k+=16)
      if(Math.hypot(x-m[k+12],y-m[k+13],z-m[k+14])<.001)return Math.hypot(m[k],m[k+1],m[k+2]);
    throw Error('Bird missing from instance buffer');
  }
  ok(Math.abs(scaleAt(birdPose(nearest,0))-nearest.scale)<1e-6);
  ok(Math.abs(scaleAt({x,z,y:guard.y})-guard.scale)<1e-6);
  equal(guard.scale,.64*nearest.roost.guardScale);
});
