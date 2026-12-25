// Passive exchange between two mathematical energy banks.
// The source is initially warm; no chemical reaction or material model is involved.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';

const quantity={name:'energy',unit:'J'};
const ids=['a','b'];
const near=(x,y,tol=1e-10)=>ok(Math.abs(x-y)<=tol,`${x} expected ${y} (±${tol})`);
const capacity=(id,C,T,dt)=>{
  if(!Number.isFinite(C)||C<=0||!Number.isFinite(T)||T<0)throw new RangeError('invalid thermal bank');
  const valid=E=>Number.isFinite(E)&&E>=0;
  if(!valid(C*T))throw new RangeError('invalid initial energy');
  return {
    id,observes:'thermal-bank',period:dt,exchanges:{energy:1},resolution:{dt},identity:`thermal-bank/1:${C}:${T}:${dt}`,
    initial:()=>({E:C*T}),view:({E})=>({T:E/C,C}),amount:({E})=>({energy:E}),supplied:()=>({energy:0}),
    advance({E},{energy}){
      const next=E+energy[0];if(!valid(next))throw new RangeError('invalid thermal balance');return {E:next};
    },
    encode:s=>({...s}),decode(s){if(!s||!valid(s.E))throw new RangeError('invalid energy checkpoint');return {...s};},
  };
};
// Exact two-bank passive exchange over one common period; no external source or sink.
const conductive=K=>{
  if(!Number.isFinite(K)||K<0)throw new RangeError('invalid passive conductance');
  return {id:`thermal-pair/1:${K}`,reads:'thermal-bank',exchange(a,b,dt,intoA,intoB){
    const inverse=1/a.C+1/b.C;
    const q=(a.T-b.T)*(-Math.expm1(-K*inverse*dt))/inverse;
    intoA[0]-=q;intoB[0]+=q;
  }};
};
const make=({dt=.25,C=[4,6],T=[310,290],K=.2,checkpoint}={})=>createCouplingNetwork({
  dt,quantities:[quantity],sides:ids.map((id,i)=>capacity(id,C[i],T[i],dt)),
  links:[{between:ids,quantity:'energy',law:conductive(K)}],
},checkpoint?{checkpoint}:{});
const read=(network,C)=>ids.map((id,i)=>network.peek(id).E/C[i]);
const sum=(network)=>network.peek('a').E+network.peek('b').E;
// Independent closed ODE oracle: weighted equilibrium and exponentially decaying difference.
const oracle=(C,T,K,t)=>{
  const eq=(C[0]*T[0]+C[1]*T[1])/(C[0]+C[1]);
  const d=(T[0]-T[1])*Math.exp(-K*(1/C[0]+1/C[1])*t);
  return [eq+d*C[1]/(C[0]+C[1]),eq-d*C[0]/(C[0]+C[1])];
};
const run=(n,steps)=>{for(let i=0;i<steps;i++)n.advance(n.tick);return n;};

test('passive two-bank exchange matches the closed ODE and conserves joules',t=>{
  const C=[4,6],T=[310,290],K=.2,initial=C[0]*T[0]+C[1]*T[1],seen=[];
  for(const dt of [1,.25,.125]){
    const n=make({dt,C,T,K});let before=T,maxT=0,maxE=0;
    for(let i=1;i<=60/dt;i++){
      n.advance(n.tick);const v=read(n,C);
      const ref=oracle(C,T,K,n.time);
      for(let j=0;j<2;j++)maxT=Math.max(maxT,Math.abs(v[j]-ref[j]));
      maxE=Math.max(maxE,Math.abs(sum(n)-initial));
      ok(v[0]<=before[0]+1e-11&&v[1]>=before[1]-1e-11&&v[0]>=v[1]);before=v;
    }
    ok(maxT<1e-10);ok(maxE<1e-9);
    const report=n.report();
    report.sides.forEach(s=>{equal(s.verified,true);near(s.residual.energy[0],0,1e-9);});
    near(report.links[0].passed.energy[0], C[0]*(T[0]-before[0]),1e-9);
    seen.push({dt,T:before,maxT,maxE,ledger:report.links[0].passed.energy[0]});
  }
  seen.slice(1).forEach(s=>s.T.forEach((v,i)=>near(v,seen[0].T[i])));
  t.diagnostic(JSON.stringify(seen));
});

test('passive limit cases: equal temperatures, no transfer and reversal',()=>{
  const C=[4,6],dt=1;
  for(const [T,K] of [[[300,300],.2],[[310,290],0]]){
    const n=run(make({dt,C,T,K}),60);
    deepEqual(read(n,C),T);
    equal(n.report().links[0].passed.energy[0],0);
  }
  const u=run(make({dt,C,T:[310,290],K:.2}),60);
  const v=run(make({dt,C:[6,4],T:[290,310],K:.2}),60);
  near(read(u,C)[0],read(v,[6,4])[1]);near(read(u,C)[1],read(v,[6,4])[0]);
  // One common step longer than the relaxation time remains within the two
  // initial temperatures. All parameters are abstract, not material data.
  const w=run(make({dt,C,T:[310,290],K:200}),1);
  const x=read(w,C);x.forEach(t=>{ok(t>=290&&t<=310);near(t,298,1e-10)});
});

test('checkpoint/replay, batched publication and invalid settings',()=>{
  const n=make(),steps=240;
  run(n,83);
  const p=make({checkpoint:JSON.parse(JSON.stringify(n.checkpoint()))});
  while(n.tick<steps){n.advance(n.tick);p.advance(p.tick);}
  deepEqual(n.checkpoint(),p.checkpoint());
  const batch=make();
  while(batch.tick<steps)batch.advance(batch.tick,{windows:Math.min(17,steps-batch.tick)});
  ids.forEach(id=>deepEqual(batch.side(id),n.side(id)));
  for(const args of [{C:[0,6]},{C:[-4,6]},{T:[-1,290]},{T:[Infinity,290]},{K:-1},{K:NaN}])throws(()=>make(args),RangeError);
  const bad=n.checkpoint();bad.sides[1].E=-1;throws(()=>make({checkpoint:bad}),/invalid energy checkpoint/);
});

test('a prescribed one-second calorimetric receipt becomes the initial warm bank',()=>{
  const C=[10,15], ambient=[293,293], externalEnergy=76.65;
  const heater=capacity('source',1,200,1);
  const heating=createCouplingNetwork({
    dt:1,quantities:[quantity],sides:[heater,capacity('a',C[0],ambient[0],1)],
    links:[{between:['source','a'],quantity:'energy',law:{id:'prescribed-one-step/1',reads:'thermal-bank',
      exchange(a,b,dt,intoA,intoB){intoA[0]-=externalEnergy*dt;intoB[0]+=externalEnergy*dt;}
    }}],
  });
  const receipt=heating.advance(0);
  equal(receipt.passed[0].energy[0],externalEnergy);
  const sourceRemaining=heating.peek('source').E, warm=heating.peek('a').E;
  const T=[warm/C[0],ambient[1]],K=.2;
  const n=run(make({dt:.25,C,T,K}),240);
  read(n,C).forEach((value,i)=>near(value,oracle(C,T,K,60)[i]));
  near(sourceRemaining+sum(n),200+C[0]*ambient[0]+C[1]*ambient[1],1e-9);
  // One measured heat input, then passive transport. This does not model its origin.
});
