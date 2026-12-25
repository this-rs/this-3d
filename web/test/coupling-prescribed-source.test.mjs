// A prescribed, independently measured classroom heat-source ledger; no reaction model.
// NIST, Characterization of Candle Flames (2005), published calorimetric data only.
// https://www.nist.gov/publications/characterization-candle-flames
// Fixed inputs; never derived from geometry or chemistry.
// Arbitrary bank weights are exchange-test fixtures, not physical radiation fractions.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';

const rate={energy:76.65,mass:0.000105/60};
const qty=[{name:'energy',unit:'J'},{name:'mass',unit:'kg'}];
const ids=['source','receiver-a','receiver-b'];
const keys=['energy','mass'];
// This initial balance is an abstract numerical ledger; it has no fuel geometry.
const opening={energy:5000,mass:0.0002};
const near=(x,y,tol)=>ok(Math.abs(x-y)<=tol,`${x} expected ${y} (±${tol})`);
const side=(id,dt,init)=>({
  id,observes:'bank',period:dt,resolution:{dt},exchanges:{energy:1,mass:1},
  identity:`prescribed-bank/1:${id}:${dt}:${JSON.stringify(init)}`,
  initial:()=>({...init}),view:state=>state,amount:state=>state,
  supplied:()=>({energy:0,mass:0}),
  advance(state,received,given){
    const value={energy:state.energy+received.energy[0],mass:state.mass+received.mass[0]};
    if(given?.fault)value.energy+=1;
    if(keys.some(k=>!Number.isFinite(value[k])||value[k]<0))throw new Error('invalid bank balance');
    return value;
  },
  encode:s=>({...s}),decode(s){
    if(!s||keys.some(k=>typeof s[k]!=='number'||!Number.isFinite(s[k])||s[k]<0))throw new Error('invalid bank checkpoint');
    return {...s};
  },
});
const link=(id,weight,unbalanced=false)=>({
  between:['source',id],quantities:keys,law:{id:'prescribed-transfer/1:'+id,reads:'bank',
    exchange(a,b,dt,intoA,intoB){
      for(const k of keys){const moved=rate[k]*weight*dt;intoA[k][0]-=moved;intoB[k][0]+=moved;}
      if(unbalanced)intoB.energy[0]+=1;
    },
  },
});
const make=(dt,checkpoint,unbalanced=false)=>createCouplingNetwork({
  dt,quantities:qty,sides:ids.map((id,i)=>side(id,dt,i?{energy:0,mass:0}:opening)),
  links:[link('receiver-a',.25,unbalanced),link('receiver-b',.75)],
},checkpoint?{checkpoint}:{});
const receipts=network=>network.report();
function check(network){
  equal(network.time,60);
  const a=network.peek('source'),b=network.peek('receiver-a'),c=network.peek('receiver-b');
  for(const [k,tol] of [['energy',1e-8],['mass',1e-13]]){
    const expected=rate[k]*60;
    near(a[k]+b[k]+c[k],opening[k],tol);
    near(b[k],.25*expected,tol);near(c[k],.75*expected,tol);
    near(opening[k]-a[k],expected,tol);
    const report=receipts(network);
    report.links.forEach((l,i)=>near(l.passed[k][0],expected*(i ? .75 : .25),tol));
    report.sides.forEach(s=>{equal(s.verified,true);near(s.residual[k][0],0,tol);near(s.worstResidual[k][0],0,tol);});
  }
}
test('prescribed ordinary-source rates are conserved regardless of simulation step and batch partition',t=>{
  for(const dt of [1,.25,.125]){
    const steps=60/dt,a=make(dt),batch=make(dt);
    for(let i=0;i<steps;i++)a.advance(a.tick);
    while(batch.time<60)batch.advance(batch.tick,{windows:Math.min(17,steps-batch.tick)});
    check(a);check(batch);
    ids.forEach(id=>deepEqual(a.side(id),batch.side(id)));
    t.diagnostic(JSON.stringify({dt,tick:a.tick,source:a.side('source'),a:a.side('receiver-a'),b:a.side('receiver-b'),residual:receipts(a).sides.map(s=>s.residual)}));
  }
});
test('checkpoint restores the same material and energy balances, and stale ticks are refused',()=>{
  const dt=.25, a=make(dt);
  for(let i=0;i<83;i++)a.advance(a.tick);
  const replay=make(dt,JSON.parse(JSON.stringify(a.checkpoint())));
  const saved=replay.checkpoint();
  throws(()=>replay.advance(replay.tick-1),/stale tick/);
  deepEqual(replay.checkpoint(),saved);
  while(a.time<60){a.advance(a.tick);replay.advance(replay.tick);}
  check(a);check(replay);deepEqual(replay.checkpoint(),a.checkpoint());
});
test('non-conservative exchange and side accounting error are refused without committing',()=>{
  const bad=make(.25,undefined,true), initial=bad.checkpoint();
  throws(()=>bad.advance(0),/the exchange is not conservative/);deepEqual(bad.checkpoint(),initial);
  const good=make(.25), before=good.checkpoint();
  throws(()=>good.advance(0,{given:{'receiver-b':{fault:true}}}),/does not close/);
  deepEqual(good.checkpoint(),before);
  good.advance(0);
  const clean=make(.25);clean.advance(0);
  deepEqual(good.checkpoint(),clean.checkpoint());
});
