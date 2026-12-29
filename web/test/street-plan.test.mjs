import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {streetFrontage} from '../presentation/street-plan.js';

test('a 50 m free street edge reproduces the European Rust parcel stream',()=>{
  // ville::europe, this-rs/this-game 8e9578ef. First free run, no
  // intersections, floor bounds [4,7], seed 13721 and street index 2.
  const row=streetFrontage({seed:13721,index:2,length:50});
  deepEqual(row.map(({width,storeys,variant,table})=>[width,storeys,variant,table]),[
    [13.640512466430664,5,666823,8.295367969191489],
    [11.018553733825684,4,184968,null],
    [10.99029541015625,5,402185,null],
    [14.350638389587402,4,383794,null],
  ]);
  deepEqual(row.map(r=>r.openings.map(o=>o.type).sort()),[[4,7,8],[1,4,8],[1,6,8],[3,6,8]]);
  deepEqual(streetFrontage({length:6}),[]);
});

test('both generated and inherited widths place doorways and bays inside the stone piers',()=>{
  const inherited=Object.freeze([6.8,7.9,8.6]);
  for(let seed=0;seed<32;seed++)for(const options of [{length:161.8},{widths:inherited}]){
    const row=streetFrontage({...options,seed});
    if(options.widths)deepEqual(row.map(r=>r.width),inherited);
    let at=0;
    for(const {start,width,openings} of row){
      equal(start,at);
      at+=width;
      let next=-width/2+.427;
      for(const shop of openings){
        ok(Math.abs(shop.x-shop.span/2-next)<1e-10);
        next+=shop.span;
        if(shop.type===8)continue;
        ok(shop.name.length>0&&shop.pitch>0);
        equal(shop.bays.filter(b=>b.door).length,shop.wine?0:1);
        for(const bay of shop.bays)ok(Math.abs(bay.x-shop.x)+shop.pitch/2<shop.span/2);
      }
      ok(Math.abs(next-width/2+.427)<1e-10);
    }
    if(options.length)ok(Math.abs(at-options.length)<1e-10);
  }
  for(const options of [{length:Infinity},{length:601},{widths:[0]},{widths:[6,NaN]},{length:22,seed:-1}])
    throws(()=>streetFrontage(options),RangeError);
});
