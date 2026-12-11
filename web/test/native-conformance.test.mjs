import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createWorld} from '@this-rs/3d/world';

const input=readFileSync(new URL('../examples/native-conformance/fixture.json',import.meta.url));
const fixture=JSON.parse(input);
const ids=fixture.world.scene.nodes.map(n=>n.id);

async function webTrace(){
  const world=await createWorld(fixture.world,{journalLimit:0});
  try{
    const frames=Array.from({length:fixture.ticks},()=>{
      const {tick,commands,events,despawned}=world.step();
      deepEqual(commands,[]);deepEqual(events,[]);
      return {tick,poses:ids.map(id=>world.pose(id)??null),despawned};
    });
    deepEqual(world.removal('outlier'),frames.flatMap(f=>f.despawned)[0]);
    return {format:fixture.format,frames};
  }finally{world.dispose();}
}
function position(trace,id,tick){
  return trace.frames[tick-1].poses[ids.indexOf(id)]?.position??null;
}
const distance=(a,b)=>a.length===b.length&&a.every(Number.isFinite)&&b.every(Number.isFinite)
  ?Math.hypot(...a.map((v,i)=>v-b[i])):Infinity;
const near=(actual,expected,tol,label)=>{
  const error=distance(actual,expected);
  ok(error<=tol,`${label}: distance ${error} exceeds ${tol}; got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
};

function assertScenario(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,120);
  // A body actually falls and settles at its own radius atop the floor.
  const yAt30=position(trace,'ball',30)[1];
  ok(yAt30>1.65&&yAt30<1.85,`expected free fall; y at tick 30 = ${yAt30}`);
  for(let tick=100;tick<=120;tick++)near(position(trace,'ball',tick),[0,.5,0],.01,`rest at tick ${tick}`);
  for(const [tick,expected] of [[30,[2,1.25,4]],[60,[2,2.25,4]],[75,[2.5,2.25,4]],[90,[3,2.25,4]],[120,[3,2.25,4]]]){
    near(position(trace,'lift',tick),expected,2e-5,`path at tick ${tick}`);
    near(position(trace,'landmark',tick),[-3,1,1],2e-5,`fixed pose at tick ${tick}`);
  }
  const removed=trace.frames.flatMap(frame=>frame.despawned);
  equal(removed.length,1);
  const event=removed[0];
  equal(event.id,'outlier');equal(event.reason,'below-world');
  ok(event.tick>=38&&event.tick<=40,`unexpected outlier removal tick ${event.tick}`);
  ok(position(trace,'outlier',event.tick-1)[1]>=-4);
  equal(position(trace,'outlier',event.tick),null);
  ok(event.position[1]<-4);
  equal(position(trace,'outlier',120),null);
}
function compare(native,web){
  equal(native.format,web.format);
  equal(native.frames.length,web.frames.length);
  for(const [i,frame] of native.frames.entries()){
    const ref=web.frames[i];equal(frame.tick,ref.tick);
    equal(frame.poses.length,ref.poses.length);
    for(const [j,p] of frame.poses.entries()){
      const q=ref.poses[j], label=`tick ${frame.tick}, ${ids[j]}`;
      if(p===null||q===null){equal(p,q,`missing pose at ${label}`);continue;}
      equal(p.id,q.id,label);
      near(p.position,q.position,p.id==='ball'?.01:2e-5,label+' position');
      const orientationDistance=Math.min(distance(p.rotation,q.rotation),distance(p.rotation,q.rotation.map(v=>-v)));
      ok(orientationDistance<=2e-4,`rotation differs by ${orientationDistance} at ${label}`);
    }
    const identity=({id,tick,reason})=>({id,tick,reason});
    deepEqual(frame.despawned.map(identity),ref.despawned.map(identity),`despawn at tick ${frame.tick}`);
    for(const [k,event] of frame.despawned.entries()){
      near(event.position,ref.despawned[k].position,2e-5,`despawn position at tick ${frame.tick}`);
    }
  }
}

test('portable rigid fixture exercises the public web world',async()=>assertScenario(await webTrace()));

test('native CLI matches the public web world at each tick',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const text=execFileSync(process.env.THIS_3D_NATIVE_RUNNER,[],{input,encoding:'utf8',timeout:10000});
  const native=JSON.parse(text);
  assertScenario(native);
  compare(native,await webTrace());
});
