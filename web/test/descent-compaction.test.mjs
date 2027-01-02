import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {createTracks} from '../examples/descent/tracks.js';
import {terrainJournal} from '../examples/descent/compaction.js';
import {retainedSnow,snowDepth} from '../examples/descent/surface-water.js';
import {createWaterContact} from '../examples/descent/water-contact.js';
import {hailImpact} from '../src/material-impact.js';

const origin=worldFrame(-49,-20.5),level=()=>1687;
const grain={ice:.00024,water:0,diameter:.0085,density:746,speed:14,roughness:.45};
const impact=(x,z,material='snow',speed=grain.speed)=>({x,z,material,diameter:grain.diameter,
  indentation:hailImpact(grain,material,speed).indentation});
const sole={x:1,z:0,step:1,side:1,yaw:.33,force:750,standing:true,wetsuit:false};

test('boot relief stays in the travelled strip on both charts after travel and snowfall',t=>{
  const a=createTracks(origin,level);
  t.after(()=>a.dispose());
  const charts=[a.uniforms.prints.value,a.uniforms.farPrints.value];
  const clean=()=>charts.every(map=>map.image.data.every(v=>v===32));
  a.update(0,0);
  ok(clean());
  for(let i=0;i<8;i++)a.onLoad({...sole,step:i,x:i%2?.1:-.1,z:-i*.62});
  a.update(0,0);
  equal(a.count,8);
  for(const map of charts){
    const {width,data}=map.image;
    ok(data.some(v=>v>32));
    // Even the 12 m chart has no disturbance 50 cm off the trail.
    ok(data.every((v,k)=>v===32||Math.abs(k%width-width/2)<width/24));
  }
  a.update(25,0);
  ok(clean());
  a.update(0,0);
  ok(!clean());
  a.update(0,0,.1);
  ok(clean());
  equal(a.count,0);
});

test('Hail compacts the same receiver as soles, with bounded pore space',()=>{
  const a=createTracks(origin,level);
  for(const name of ['rock','ice','water','vegetation'])equal(a.onIndent(impact(0,0,name)),false);
  for(const x of [-1,0,1])a.onIndent(impact(x,0,x===-1?'sand':'snow',x===1?6:14));
  a.update(0,0);
  const centre=a.depthAt(0,0);
  ok(centre>a.depthAt(1,0)&&centre>a.depthAt(-1,0)&&centre>0);
  const cells=a.compactedCells;
  for(let i=0;i<1000;i++)a.onIndent(impact(0,0));
  a.update(0,0);
  ok(a.depthAt(0,0)>centre&&a.depthAt(0,0)<=.0891);
  equal(a.compactedCells,cells);
  const sand=a.depthAt(-1,0);
  a.update(-50,50,.12);
  a.update(0,0);
  equal(a.depthAt(0,0),0);
  equal(a.depthAt(-1,0),sand);
  a.dispose();
});

test('A step and smaller pits survive recentering and a serialized site change until covered',()=>{
  const db=new Map(),storage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)};
  const x=-.76,z=.29;
  const a=createTracks(origin,level);
  a.onLoad(sole);
  a.onIndent(impact(x,z));
  a.update(0,0,.0001);
  const d=a.depthAt(x,z),boot=a.depthAt(1,0);
  ok(d>0&&boot>d);
  a.update(41,32);
  equal(a.depthAt(x,z),0);
  terrainJournal(storage).open(origin).save(a.snapshot());
  a.dispose();
  const next=terrainJournal(storage);
  equal(next.open(worldFrame(-49,-20.5,1)).snapshot,undefined);
  const b=createTracks(origin,level,{snapshot:next.open(origin).snapshot});
  b.update(0,0);
  equal(b.depthAt(x,z),d);
  equal(b.depthAt(1,0),boot);
  b.update(0,0,.0005);
  ok(b.depthAt(x,z)<d&&b.depthAt(x,z)>0);
  b.update(0,0,.02);
  equal(b.depthAt(x,z),0);
  ok(b.depthAt(1,0)>0&&b.depthAt(1,0)<boot);
  b.update(50,50,.12);
  b.update(0,0);
  equal(b.depthAt(1,0),0);
  equal(b.count+b.compactedCells,0);
  b.dispose();
});

test('Hail commits the same contacts on replay at 30 and 120 fps, ignoring suspended events',()=>{
  function run(fps){
    const hits=[];
    const field=createWaterContact({sun:new Vector3(0,1,0),groundAt:()=>1,
      materialAt:()=>'snow',onIndent:hit=>hits.push(hit)});
    for(let i=0;i<=fps;i++){
      const frame={x:0,z:0,time:1+i/fps,focal:640,clearance:1.6,fall:{hailBody:grain,hail:14}};
      field.update(frame);
      const n=hits.length;
      field.update(frame);
      equal(hits.length,n);
    }
    field.dispose();
    ok(hits.length>10);
    return hits;
  }
  deepEqual(run(30),run(120));
});

test('Fresh depth is limited by the actual pack and burial follows the local water balance',()=>{
  const b=createTracks(worldFrame(),()=>4,{snowAt:()=>.012});
  b.onLoad(sole);b.update(0,0);
  equal(b.last.material,'snow');
  ok(b.depthAt(1,0)>0&&b.depthAt(1,0)<.012);
  b.dispose();
  const storm=()=>({snow:10,temperature:-8,cloudCover:1});
  equal(retainedSnow(()=>({rain:8,temperature:4}),0,300,1),0);
  const depth=retainedSnow(storm,0,3600,.4);
  ok(Math.abs(depth-snowDepth(10,-8))<1e-10);
  ok(depth>snowDepth(10,0));
  equal(retainedSnow(storm,200,100,1),0);
});
