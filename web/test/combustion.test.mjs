import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {AIR_OXYGEN, FUELS, combustion, createFire, fuelProperties} from '@this-rs/3d/combustion';

function close(a,b) {
  ok(Math.abs(a-b)<=2e-13*Math.max(1,Math.abs(a),Math.abs(b)),a+' vs '+b);
}
function conserved(b,before) {
  close(b.burnedKg+b.evaporatedKg+b.remainingKg,before);
  close(b.oxygenKg+b.excessOxygenKg,AIR_OXYGEN*b.airKg);
  close(b.burnedKg+b.evaporatedKg+b.oxygenKg,b.co2Kg+b.waterKg);
  close(b.releasedJ,b.netJ+b.dryingJ);
  ok(b.remainingKg>=0&&b.excessOxygenKg>=0&&b.netJ>=0);
}

test('one mole of methane or ethanol yields the balanced amounts of carbon dioxide and water',()=>{
  for(const [fuel,grams,oxygen,co2,water] of [['methane',16.043,2,1,2],['ethanol',46.069,3,2,3]]){
    const b=combustion({fuel,massKg:grams/1000});
    close(b.oxygenKg*1000,oxygen*31.998);
    close(b.co2Kg*1000,co2*44.009);
    close(b.waterKg*1000,water*18.015);
    equal(b.excessOxygenKg,0);
    conserved(b,grams/1000);
  }
});

test('limited air leaves wet wood in reserve and only the evaporated moisture consumes heat',()=>{
  const stock={fuel:'wood',massKg:1,moisture:.2};
  const full=combustion(stock);
  close(full.netJ,12_281_720);
  for(const fraction of [0,.5,1,2]){
    const b=combustion({...stock,airKg:fraction*full.airKg});
    const used=Math.min(fraction,1);
    equal(b.airLimited,fraction<1);
    close(b.burnedKg,.8*used);
    close(b.remainingKg,1-used);
    close(b.evaporatedKg,.2*used);
    close(b.dryingJ,518_280*used);
    close(b.netJ,full.netJ*used);
    close(b.excessOxygenKg,(fraction-used)*full.oxygenKg);
    conserved(b,1);
  }
});

test('no air is carried over and stop, feed cutoff and air cutoff require fresh ignition',()=>{
  const f=createFire({fuel:'propane',massKg:.04});
  const run=(feedKgS=1,airKgS=1)=>f.step({dt:1,feedKgS,airKgS});
  equal(f.lit,false);
  equal(run(1,100).netJ,0);
  equal(f.ignite(),true);
  const partial=run(1,.01*fuelProperties('propane').airKgPerKg);
  ok(partial.airLimited&&partial.lit);
  close(partial.burnedKg,.01);
  equal(run(1,0).lit,false);
  equal(run().powerW,0);
  f.ignite();
  equal(run(0,1).lit,false);
  equal(run().powerW,0);
  f.ignite();
  f.stop();
  equal(run().powerW,0);
  f.ignite();
  const last=f.step({dt:2,feedKgS:1,airKgS:1});
  equal(last.lit,false);
  close(last.powerW,.03*46.35e6/2);
  equal(f.ignite(),false);
  equal(f.remainingKg,0);
  equal(f.totals().airLimited,true);
  conserved(f.totals(),.04);
});

test('at exact stoichiometry every fuel empties at tick 6000 without spurious air limitation',()=>{
  for(const fuel of FUELS){
    const feedKgS=.001, airKgS=feedKgS*fuelProperties(fuel).airKgPerKg;
    const f=createFire({fuel,massKg:.1});
    f.ignite();
    for(let i=1;i<=6000;i++){
      const step=f.step({dt:1/60,feedKgS,airKgS});
      equal(step.lit,i<6000);
      equal(step.airLimited,false);
    }
    const b=f.totals();
    equal(b.remainingKg,0);
    close(b.netJ,combustion({fuel,massKg:.1}).netJ);
    conserved(b,.1);
  }
});

test('a changing oxygen supply gives reproducible history and detached results',()=>{
  const stock={fuel:'charcoal',massKg:.7,moisture:.21};
  const a=createFire(stock),b=createFire(stock);
  stock.massKg=2;
  a.ignite();b.ignite();
  for(let i=0;i<240;i++){
    const input={dt:1/60,feedKgS:.1,airKgS:i%2?.2:2};
    const before=a.remainingKg, step=a.step(input);
    deepEqual(step,b.step(input));
    conserved(step,before);
    step.co2Kg=100;
    a.totals().burnedKg=12;
  }
  deepEqual(a.totals(),b.totals());
  conserved(a.totals(),.7);
});

test('invalid fuel, fields and non-finite quantities are refused atomically',()=>{
  const stock={fuel:'wax',massKg:.3};
  for(const change of [{fuel:'toString'},{fuel:'oil'},{massKg:'1'},{massKg:NaN},{massKg:0},{moisture:.1},{moisture:null},{massKg:Number.MIN_VALUE}]){
    throws(()=>createFire({...stock,...change}),RangeError);
    throws(()=>combustion({...stock,...change}),RangeError);
  }
  throws(()=>combustion({...stock,air:-1}),TypeError);
  throws(()=>combustion({...stock,airKg:null}),/InvalidAir/);
  throws(()=>{fuelProperties('wax').carbon=0;},TypeError);
  const f=createFire(stock), input={dt:.1,feedKgS:.001,airKgS:.1};
  f.ignite();
  f.step(input);
  const before=f.totals();
  for(const patch of [{dt:NaN},{dt:0},{dt:61},{feedKgS:Infinity},{feedKgS:-1},{airKgS:[2]},{airKgS:1e6+1},{dt:Number.MIN_VALUE},{unknown:true}]){
    throws(()=>f.step({...input,...patch}));
    deepEqual(f.totals(),before);
    equal(f.lit,true);
  }
});
