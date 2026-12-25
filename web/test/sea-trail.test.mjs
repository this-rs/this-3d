import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {cruise,createTrail} from '../presentation/swell.js';
import {sampleMotion} from '../presentation/sea-trail.js';

test('droplets sample speed at launch and distance since launch, including before frame zero',()=>{
  const course=[{time:0,speed:5},{time:.107,speed:14},{time:.123,speed:0},{time:1,speed:7}];
  const samples=new Float32Array(2*34);
  sampleMotion(samples,.15,0,course);
  for(let i=0;i<34;i++){
    const born=.15-i/60;
    equal(samples[2*i],born>=.123?0:born>=.107?14:5);
    const distance=Math.max(0,.107-born)*5+Math.min(.016,Math.max(0,.123-born))*14;
    ok(Math.abs(samples[2*i+1]-distance)<1e-6);
  }
  sampleMotion(samples,0,0);
  ok(samples.every(value=>value===0));
});

test('cruise integrates speed changes exactly between emission times',()=>{
  const course=[{time:0,speed:14},{time:1/8,speed:0},{time:3/16,speed:4}];
  deepEqual(cruise(0,7,course),{speed:14,distance:0});
  deepEqual(cruise(1/16,7,course),{speed:14,distance:.875});
  deepEqual(cruise(1/8,7,course),{speed:0,distance:1.75});
  deepEqual(cruise(5/32,7,course),{speed:0,distance:1.75});
  deepEqual(cruise(3/16,7,course),{speed:4,distance:1.75});
  deepEqual(cruise(1,7,course),{speed:4,distance:5});
  deepEqual(cruise(1e7,14),{speed:14,distance:14e7});
});

test('cruise rejects malformed logs, including invalid future changes',()=>{
  const first={time:0,speed:0};
  for(const log of [null,[],[null],[{time:.2,speed:2}],[first,first],
    [first,{time:2,speed:4},{time:1,speed:5}],
    ...[NaN,Infinity,-1,1e7+1].map(time=>[first,{time,speed:7}]),
    ...[NaN,Infinity,-1,14.01,'7'].map(speed=>[first,{time:2,speed}])]){
    throws(()=>cruise(0,7,log),RangeError);
  }
});

// Integrate each channel over the grid. The fresh-film centroid is in metres
// along the 24 m extent of the texture, measured from its first edge.
function measure(trail,time,course){
  const {speed}=cruise(time,7,course);
  const active=trail.update(time,speed,course);
  const {data,width,height}=trail;
  let source=0,foam=0,air=0,lift=0,moment=0;
  for(let i=0;i<data.length;i+=4){
    source+=data[i];
    foam+=data[i+1];
    air+=data[i+2];
    lift+=Math.abs(data[i+3]-128);
    moment+=data[i+1]*(Math.floor(i/(4*width))+.5);
  }
  return {active,source,foam,air,lift,centre:foam?24*moment/(height*foam):0};
}

for(const high of [false,true]){
  const quality=high?'high':'low';
  test(quality+' trail retains propulsion entirely between emission ticks',()=>{
    const trail=createTrail(high);
    const course=[{time:0,speed:0},{time:1.003,speed:14},{time:1.022,speed:0}];
    equal(measure(trail,1.002,course).active,false);
    const burst=measure(trail,1.12,course);
    ok(burst.active&&burst.foam>0&&burst.air>0);
  });

  test(quality+' trail reconstructs steady cruise at zero and clears stale data at rest',()=>{
    const trail=createTrail(high);
    const moving=measure(trail,0,[{time:0,speed:14}]);
    ok(moving.active&&moving.source>0&&moving.foam>0&&moving.air>0&&moving.lift>0);
    const parked=[{time:0,speed:0},{time:2,speed:14}];
    const still=measure(trail,0,parked);
    equal(still.active,false);
    equal(still.source+still.foam+still.air+still.lift,0);
    deepEqual(measure(trail,1.99,parked),still);
  });

  test(quality+' trail transports a single 40 Hz emission by the exact distance travelled',()=>{
    const trail=createTrail(high),step=1/40;
    // Both runs emit the same mass for exactly one tick. A slow drift below
    // the aeration threshold then separates the hulls by 0.175 m.
    const pulse=speed=>measure(trail,1+step+.35,[
      {time:0,speed:0},{time:1,speed:14},{time:1+step,speed}
    ]);
    const stopped=pulse(0),coasting=pulse(.5);
    ok(stopped.foam>0&&coasting.foam>0);
    const cell=24/trail.height;
    ok(Math.abs(coasting.centre-stopped.centre-.175)<cell/2);
  });

  test(quality+' trail drains after stopping and replays exactly after a seek',()=>{
    const trail=createTrail(high);
    const course=[{time:0,speed:7},{time:1.3125,speed:14},{time:2,speed:0}];
    const stop=measure(trail,2,course);
    const later=measure(trail,2.875,course);
    ok(later.active&&later.source<stop.source);
    ok(later.foam>0&&later.foam<stop.foam);
    ok(later.air>0&&later.air<stop.air);
    const saved=trail.data.slice();
    const drained=measure(trail,8,course);
    equal(drained.active,false);
    equal(drained.source+drained.foam+drained.air+drained.lift,0);
    measure(trail,0,course);
    measure(trail,2.875,course);
    deepEqual(trail.data,saved);
  });
}
