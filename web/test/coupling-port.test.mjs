import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createCouplingPort,PORT_FORMAT,PORT_UNITS} from '../src/coupling-port.js';
import {nodeCellDrag,shallowWaterSide,springLatticeSide} from '../src/coupling-sides.js';
import {createShallowWater1D} from '../src/shallow-water.js';
import {ropeLattice} from '../src/spring-lattice.js';
import {anchoredRope,coupleFigures,MOMENTUM,rigidNet} from '../support/coupling-fixture.mjs';
import {runStudy,STUDY,studyRows} from '../support/coupling-study.mjs';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
const run=(port,windows)=>{for(let i=0;i<windows;i++)port.advance(port.tick);return port;};
const speeds=couple=>{const net=couple.port.side('net'), water=couple.port.side('water');return {node:net.velocities[0],cell:water.discharge[0]/water.depth[0],net,water};};

test('the manifest names units, periods and resolution; the port admits only what it can account for',()=>{
  const couple=rigidNet({dt:1/240,waterStride:4});
  const {manifest,signature}=couple.port;
  assert.equal(manifest.format,PORT_FORMAT);
  assert.deepEqual({dt:manifest.dt,window:manifest.window,quantity:manifest.quantity},{dt:1/240,window:4,quantity:MOMENTUM});
  assert.deepEqual(manifest.sides.map(side=>[side.id,side.unit,side.observes,side.stride,side.channels]),[['net','kg·m/s','m/s',1,16],['water','kg·m/s','m/s',4,16]]);
  assert.deepEqual(manifest.sides[0].resolution,{period:1/240,nodes:16,links:15});
  assert.deepEqual(manifest.sides[1].resolution,{period:4/240,cells:16,cellWidth:.25});
  assert.ok(Object.isFrozen(manifest)&&Object.isFrozen(manifest.sides[1].resolution)&&Object.isFrozen(PORT_UNITS));
  assert.match(manifest.law.id,/^node-cell-drag\/explicit\//);
  // Anything the manifest names changes the signature.
  const others=[rigidNet({dt:1/240}),rigidNet({dt:1/480,waterStride:4}),rigidNet({dt:1/240,waterStride:4,scheme:'relaxed'}),rigidNet({dt:1/240,waterStride:4,coefficient:150})];
  assert.equal(new Set([signature,...others.map(other=>other.port.signature)]).size,5);

  const dt=1/240, {net,water,law}=couple, plain=rigidNet({dt});
  const port=config=>createCouplingPort({dt,quantity:MOMENTUM,sides:[plain.net,plain.water],law:plain.law,...config});
  assert.throws(()=>port({quantity:{name:'momentum',unit:'N·s'}}),/unknown exchange unit/);
  assert.throws(()=>port({quantity:{name:'mass',unit:'kg'}}),/incompatible exchange units: net exchanges kg·m\/s, the port kg/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,unit:'kg'}]}),/incompatible exchange units: water/);
  assert.throws(()=>port({law:{...plain.law,reads:'m'}}),/incompatible observables/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,id:'net'}]}),/distinct ids/);
  assert.throws(()=>port({sides:[plain.net]}),/exactly two sides/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,period:1.5*dt}]}),/whole number of fine ticks/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,period:65*dt}]}),/whole number of fine ticks/);
  assert.throws(()=>port({sides:[{...plain.net,period:63*dt},{...plain.water,period:64*dt}]}),/meet only every 4032 fine ticks/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,advance:undefined}]}),/water lacks advance/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,supplied:undefined}]}),/amount\(\) and supplied\(\) together/);
  assert.throws(()=>port({sides:[plain.net,{...plain.water,resolution:{cells:'many'}}]}),/resolution/);
  assert.throws(()=>port({dt:0}),/dt must be/);
  assert.throws(()=>port({law:{id:'none',reads:'m/s'}}),/exchange\(\)/);
  assert.throws(()=>port({extra:1}),/unknown field/);
  // The sides refuse what they cannot represent, before any port exists.
  assert.throws(()=>springLatticeSide(couple.lattice,{axis:3}),RangeError);
  assert.throws(()=>shallowWaterSide({cellWidth:.25,depth:[1,1,1]},{period:0}),RangeError);
  assert.throws(()=>shallowWaterSide({cellWidth:.25,depth:[1,1,1],snapshot:{}},{period:dt}),/plain reach options/);
  assert.throws(()=>nodeCellDrag({coefficient:-1}),/drag coefficient/);
  assert.throws(()=>nodeCellDrag({coefficient:1,scheme:'implicit'}),/scheme/);
  // A reach with walls counts what they give it: it has an account as any other; a side that has none says so.
  const walled=shallowWaterSide({cellWidth:.25,boundary:'reflecting',depth:Array(16).fill(.5)},{period:dt}), {amount,supplied,...silent}=walled;
  for(const [side,verified] of [[walled,true],[silent,false]]){
    const open=createCouplingPort({dt,quantity:MOMENTUM,sides:[springLatticeSide(plain.lattice,{id:'net'}),side],law:nodeCellDrag({coefficient:50})});
    assert.deepEqual(open.advance(0).residual.map(value=>value===null),[false,!verified]);
    assert.deepEqual(open.report().sides.map(side=>side.verified),[true,verified]);
  }
  void net;void water;void law;
});

test('a net at rest in a uniform stream follows the two-body oracle: first order, or exact; volume and momentum hold',()=>{
  const span=.2, errors={};
  for(const scheme of ['explicit','relaxed']){
    errors[scheme]=[60,120,240,480].map(rate=>{
      const couple=rigidNet({dt:1/rate,scheme}), start=coupleFigures(couple.port);
      run(couple.port,span*rate);
      const {node,cell,water}=speeds(couple), oracle=couple.oracle(span), end=coupleFigures(couple.port);
      // The reach never leaves its uniform state, to the last bit, and its volume is the one it started with.
      assert.ok(water.depth.every(depth=>depth===.5),'depth stays uniform');
      assert.equal(end.volume,start.volume);
      near(end.momentum,start.momentum,1e-12*start.momentum,'momentum of the couple');
      assert.ok(end.residual.every(residual=>residual<1e-11),'both accounts close: '+end.residual);
      near(couple.port.report().transferred,-end.netMomentum,1e-9,'what the water gave is what the net holds');
      if(scheme==='relaxed'){near(node,oracle.node,1e-13,'node speed');near(cell,oracle.cell,1e-13,'cell speed');}
      return Math.abs(cell-node-oracle.relative)/couple.stream;
    });
  }
  for(let i=1;i<4;i++)near(errors.explicit[i-1]/errors.explicit[i],2,.06,'explicit error ratio when the tick halves');
  assert.ok(errors.explicit[0]>.02&&errors.explicit[3]<.003,'explicit errors '+errors.explicit);
  assert.ok(errors.relaxed.every(error=>error<1e-13),'relaxed errors '+errors.relaxed);
  // Carried round the reach: after two seconds every node has left by the downstream end and come back by the other.
  const round=rigidNet({dt:1/60,scheme:'relaxed'});
  run(round.port,120);
  const carried=speeds(round);
  assert.ok(carried.net.positions[0]>1.5&&carried.net.positions[3*15]>round.cells*round.cellWidth+1.5,'the last node is '+carried.net.positions[3*15]+' m along a 4 m reach');
  // Over a lap the springs turn the rounding of sixteen positions into speeds that differ in the fourteenth digit.
  assert.ok(carried.water.depth.every(depth=>Math.abs(depth-.5)<1e-13),'depth stays uniform all the way round');
  near(carried.node,round.oracle(2).node,1e-11,'node speed after a lap');near(carried.cell,round.oracle(2).cell,1e-11,'cell speed after a lap');
  // The oracle itself: a quarter of the relative speed is left after ln 4 / rate, and the pair shares its momentum.
  const {oracle,rate,nodeMass,cellMass,stream}=rigidNet({dt:1/60});
  near(oracle(Math.log(4)/rate).relative,.25,1e-15);
  near(nodeMass*oracle(1).node+cellMass*oracle(1).cell,cellMass*stream,1e-12);
});

test('reciprocal work: what the water loses, the net gains, less what the drag takes',()=>{
  const span=.2, gap=[];
  for(const [scheme,rate] of [['relaxed',60],['explicit',240],['explicit',480],['explicit',960]]){
    const couple=rigidNet({dt:1/rate,scheme}), start=coupleFigures(couple.port);
    run(couple.port,span*rate);
    const end=coupleFigures(couple.port), gained=end.netEnergy-start.netEnergy, lost=end.waterEnergy-start.waterEnergy;
    const taken=couple.cells*couple.oracle(span).dissipated;
    assert.ok(gained>50&&lost<-150,'the stream does '+gained+' J on the net and gives up '+(-lost)+' J');
    // The lattice's own ledger of the port's forces is the energy it gained: the net does not stretch.
    near(end.external,gained,1e-9*gained,'work the port did on the net');
    assert.ok(gained+lost<0,'the pair loses energy to the drag');
    if(scheme==='relaxed')near(gained+lost,-taken,1e-10*taken,'the loss is the closed-form dissipation');
    else gap.push(Math.abs(gained+lost+taken)/taken);
  }
  near(gap[0]/gap[1],2,.1,'first order');near(gap[1]/gap[2],2,.1,'first order');
  assert.ok(gap[2]<1e-3,'explicit dissipation error at 1/960 s: '+gap[2]);
});

test('a cut coupling and a reversed one are told apart',()=>{
  // Cut: no drag. The net never moves and the reach is, bit for bit, the reach alone.
  const cut=rigidNet({dt:1/120,coefficient:0});
  run(cut.port,60);
  const alone=createShallowWater1D({cellWidth:cut.cellWidth,depth:Array(16).fill(cut.depth),discharge:Array(16).fill(cut.depth*cut.stream)});
  for(let i=0;i<60;i++)alone.advance(1/120);
  const lonely=alone.state(), {net,water}=speeds(cut);
  assert.deepEqual(water,{time:lonely.time,depth:[...lonely.depth],discharge:[...lonely.discharge],outside:0});
  assert.ok(net.velocities.every(value=>value===0));
  assert.equal(cut.port.report().transferred,0);
  // The same run with drag is not that: the witness sees the coupling.
  const live=run(rigidNet({dt:1/120}).port,60);
  assert.ok(live.side('net').velocities[0]>.5&&live.report().transferred<-100);

  // Reversed on both sides: still conservative, so the account closes — and the oracle and the energy do not.
  const drag=nodeCellDrag({coefficient:200});
  const reversed={id:'reversed',reads:'m/s',exchange(a,b,dt,intoA,intoB){drag.exchange(a,b,dt,intoA,intoB);for(let i=0;i<intoA.length;i++)intoA[i]=-intoA[i];for(let i=0;i<intoB.length;i++)intoB[i]=-intoB[i];}};
  const wrong=rigidNet({dt:1/480,law:reversed}), start=coupleFigures(wrong.port);
  run(wrong.port,96);
  const end=coupleFigures(wrong.port), moved=speeds(wrong);
  near(end.momentum,start.momentum,1e-12*start.momentum,'a reversed drag still conserves momentum');
  assert.ok(moved.node<0&&moved.cell-moved.node>5,'the net is driven upstream and the gap grows: '+(moved.cell-moved.node));
  assert.ok(end.netEnergy+end.waterEnergy>start.netEnergy+start.waterEnergy+100,'the pair gains energy from nothing');
  assert.ok(Math.abs(moved.cell-moved.node-wrong.oracle(.2).relative)>5,'the oracle rejects it');

  // Reversed or cut on one side only: the port itself refuses, and publishes nothing.
  const oneSided=[
    {id:'reversed-water',reads:'m/s',exchange(a,b,dt,intoA,intoB){drag.exchange(a,b,dt,intoA,intoB);for(let i=0;i<intoB.length;i++)intoB[i]=-intoB[i];}},
    {id:'cut-water',reads:'m/s',exchange(a,b,dt,intoA,intoB){drag.exchange(a,b,dt,intoA,intoB);intoB.fill(0);}},
    {id:'cut-net',reads:'m/s',exchange(a,b,dt,intoA,intoB){drag.exchange(a,b,dt,intoA,intoB);intoA.fill(0);}},
    {id:'weak-reaction',reads:'m/s',exchange(a,b,dt,intoA,intoB){drag.exchange(a,b,dt,intoA,intoB);for(let i=0;i<intoB.length;i++)intoB[i]*=.999;}},
  ];
  for(const law of oneSided){
    const couple=rigidNet({dt:1/480,law}), before=couple.port.checkpoint();
    assert.throws(()=>couple.port.advance(0),/not conservative/,law.id);
    assert.deepEqual(couple.port.checkpoint(),before);
  }
  // A side that does not hold what it was handed: its own account does not close, and nothing is published.
  for(const [which,share] of [['water',.5],['net',1.02]]){
    const couple=rigidNet({dt:1/480}), honest=couple[which];
    const lossy={...honest,advance:(state,received,limits)=>honest.advance(state,received.map(amount=>amount*share),limits)};
    const sides=which==='water'?[couple.net,lossy]:[lossy,couple.water];
    const port=createCouplingPort({dt:1/480,quantity:MOMENTUM,sides,law:couple.law}), before=port.checkpoint();
    assert.throws(()=>port.advance(0),new RegExp('the account of '+which+' does not close'));
    assert.deepEqual(port.checkpoint(),before);
  }
  const broken={id:'nan',reads:'m/s',exchange(a,b,dt,intoA){intoA[3]=NaN;}};
  assert.throws(()=>rigidNet({dt:1/480,law:broken}).port.advance(0),/non-finite/);
});

test('a side that refuses late publishes nothing, and the next window is the one that would have been',()=>{
  // The net steps first and is staged; then the water refuses.
  const twin=rigidNet({dt:1/240}), couple=rigidNet({dt:1/240});
  run(twin.port,5);run(couple.port,5);
  const before=couple.port.checkpoint();
  assert.throws(()=>couple.port.advance(5,{limits:{water:{maxImpulse:1e-6}}}),/the water refuses an impulse above/);
  assert.equal(couple.port.tick,5);
  assert.deepEqual(couple.port.checkpoint(),before,'nothing of the staged net was published');
  assert.throws(()=>couple.port.advance(4),/stale tick/);
  assert.throws(()=>couple.port.advance(6),/stale tick/);
  assert.throws(()=>couple.port.advance(5,{limits:{air:{}}}),/unknown field/);
  assert.throws(()=>couple.port.advance(5,{limits:{water:{maxSpeed:1}}}),/unknown field/);
  assert.deepEqual(couple.port.checkpoint(),before);
  run(twin.port,20);run(couple.port,20);
  assert.deepEqual(couple.port.checkpoint(),twin.port.checkpoint(),'after the refusal the run is the one that never met it');

  // The other order, with sub-steps: the water has stepped three times in the window when the net refuses.
  const slow=rigidNet({dt:1/480,netStride:4}), slowTwin=rigidNet({dt:1/480,netStride:4});
  assert.equal(slow.port.manifest.window,4);
  run(slow.port,3);run(slowTwin.port,3);
  const held=slow.port.checkpoint();
  assert.throws(()=>slow.port.advance(3,{limits:{net:{maxStrain:-1}}}),/invalid lattice limit/);
  assert.throws(()=>slow.port.advance(3,{limits:{net:{maxStrain:0}}}),/the lattice refuses a strain above 0/);
  assert.deepEqual(slow.port.checkpoint(),held,'nothing of the three staged water steps was published');
  assert.throws(()=>slow.port.advance(3,{limits:{water:{maxImpulse:0}}}),/the water refuses/);
  assert.deepEqual(slow.port.checkpoint(),held);
  run(slow.port,12);run(slowTwin.port,12);
  assert.deepEqual(slow.port.checkpoint(),slowTwin.port.checkpoint());
  // A limit that is met refuses nothing.
  const easy=rigidNet({dt:1/240});
  easy.port.advance(0,{limits:{water:{maxImpulse:1e6},net:{maxStrain:1}}});
  assert.deepEqual(easy.port.checkpoint(),run(rigidNet({dt:1/240}).port,1).checkpoint());

  // A law that fails in the middle of a window: the first fine ticks were staged, none is kept.
  let calls=0;
  const drag=nodeCellDrag({coefficient:200});
  const failing={id:'fails-late',reads:'m/s',exchange(a,b,dt,intoA,intoB){if(++calls===7)throw new Error('the law gave up');drag.exchange(a,b,dt,intoA,intoB);}};
  const fragile=rigidNet({dt:1/480,netStride:4,law:failing});
  fragile.port.advance(0);
  const kept=fragile.port.checkpoint();
  assert.throws(()=>fragile.port.advance(1),/the law gave up/);
  assert.equal(calls,7);
  assert.deepEqual(fragile.port.checkpoint(),kept);
  fragile.port.advance(1);
  fragile.port.dispose();
  for(const call of [()=>fragile.port.advance(2),()=>fragile.port.report(),()=>fragile.port.checkpoint(),()=>fragile.port.side('net')])assert.throws(call,/disposed/);
});

test('the announced stability bound of the explicit drag is where it stops being stable; the relaxed drag has none',()=>{
  // One node against one cell: the explicit law multiplies the relative speed by 1 - c dt / reduced mass each tick.
  const probe=rigidNet({dt:1/60}), gap=(scheme,product)=>{
    const couple=rigidNet({dt:1/60,scheme,coefficient:product*probe.reduced*60}), seen=[];
    for(let i=0;i<40;i++){couple.port.advance(i);const {node,cell}=speeds(couple);seen.push(cell-node);}
    return seen;
  };
  const below=gap('explicit',1.9), above=gap('explicit',2.1), monotone=gap('explicit',.9);
  for(let i=1;i<40;i++){
    near(below[i]/below[i-1],-.9,1e-9,'ratio at c dt / reduced mass = 1.9');
    near(above[i]/above[i-1],-1.1,1e-9,'ratio at 2.1');
    // Below a product of 1 the gap dies out without changing sign; after a few ticks it is lost in the rounding of the two speeds.
    if(i<8)near(monotone[i]/monotone[i-1],.1,1e-6,'ratio at 0.9');
  }
  assert.ok(Math.abs(below[39])<.02&&Math.abs(above[39])>40,'after 40 ticks the gap is '+below[39]+' below the bound and '+above[39]+' above it');
  // The relaxed law at the same products, and far beyond: the gap only ever shrinks, without changing sign.
  for(const product of [1.9,2.1,50]){
    const seen=gap('relaxed',product);
    // Up to the rounding of two speeds near 0.86 m/s.
    for(let i=0;i<40;i++)assert.ok(seen[i]>=-1e-14&&seen[i]<=(i?seen[i-1]:1)+1e-14,'relaxed gap at product '+product+', tick '+i+': '+seen[i]);
    near(seen[0],Math.exp(-product),1e-12,'one tick of the relaxed law');
  }
});

test('each side on its own period: the window, the stale reading and the account',()=>{
  const span=.2, rate=480, error=[];
  for(const waterStride of [1,2,4]){
    const couple=rigidNet({dt:1/rate,scheme:'relaxed',waterStride}), start=coupleFigures(couple.port);
    run(couple.port,span*rate/waterStride);
    assert.equal(couple.port.manifest.window,waterStride);
    near(couple.port.time,span,1e-12,'port time');
    near(couple.port.side('water').time,span,1e-12,'water time');
    assert.equal(couple.net.measure(couple.net.decode(couple.port.side('net'))).ledger.external>0,true);
    const end=coupleFigures(couple.port), {node,cell}=speeds(couple);
    near(end.momentum,start.momentum,1e-12*start.momentum,'momentum at stride '+waterStride);
    assert.equal(end.volume,start.volume);
    error.push(Math.abs(cell-node-couple.oracle(span).relative)/couple.stream);
  }
  // Between its own steps the water is read as it last was: an error of first order in its period.
  assert.ok(error[0]<1e-13&&error[1]>2e-4&&error[1]<6e-4&&error[2]>error[1]*2&&error[2]<2e-3,'errors '+error);
  // Unequal strides meet on their least common multiple.
  const mixed=rigidNet({dt:1/960,netStride:2,waterStride:3}), before=coupleFigures(mixed.port);
  assert.equal(mixed.port.manifest.window,6);
  assert.deepEqual(mixed.port.report().sides.map(side=>side.stride),[2,3]);
  run(mixed.port,32);
  near(mixed.port.side('water').time,32*6/960,1e-12);
  assert.equal(mixed.port.side('net').tick,32*3);
  near(coupleFigures(mixed.port).momentum,before.momentum,1e-12*before.momentum);
  assert.equal(rigidNet({dt:1/960,netStride:2,waterStride:4}).port.manifest.window,4,'two and four meet every four fine ticks, not eight');
});

test('an anchored rope holds below the threshold stream and breaks at its anchor above it; the pin takes the momentum',()=>{
  const follow=(factor,windows)=>{
    const couple=anchoredRope({factor}), start=coupleFigures(couple.port), anchorStrain=()=>{
      const {positions}=couple.port.side('rope');return (positions[3]-positions[0]-couple.rest)/couple.rest;
    };
    let brokeAt=null, most=anchorStrain(), atBreak=null;
    for(let i=1;i<=windows;i++){
      couple.port.advance(i-1);
      const figures=coupleFigures(couple.port);
      if(brokeAt===null&&figures.intact<couple.nodes){brokeAt=i;atBreak=figures;}
      if(brokeAt===null)most=Math.max(most,anchorStrain());
    }
    return {couple,start,end:coupleFigures(couple.port),brokeAt,most,atBreak};
  };
  // The threshold is where the drag of eight nodes at rest equals what the anchor link can hold.
  const probe=anchoredRope({factor:1});
  near(probe.nodes*probe.coefficient*probe.threshold,probe.stiffness*probe.rest*probe.breakStrain,1e-12);
  assert.equal(probe.threshold,.3125);

  for(const factor of [.9,.97]){
    const {couple,start,end,brokeAt,most}=follow(factor,1440);
    assert.equal(brokeAt,null,'the rope holds at '+factor+' of the threshold');
    assert.equal(end.pieces,1);
    assert.ok(most<couple.breakStrain&&most>.93*factor*couple.breakStrain,'the anchor link reached '+most+' of the '+couple.breakStrain+' it can take');
    // Six seconds of drag went to the pin, and only there.
    near(end.momentum-start.momentum,end.pinImpulse,1e-13*start.momentum,'momentum the couple lost is what the pin took');
    near(end.pinImpulse,-couple.nodes*couple.coefficient*couple.stream*6,.05*couple.nodes*couple.coefficient*couple.stream*6,'pin impulse');
    near(end.volume,start.volume,1e-12*start.volume,'water volume');
    assert.ok(end.residual.every(residual=>residual<1e-9),'accounts '+end.residual);
  }
  for(const factor of [1.03,1.1]){
    const {couple,start,end,brokeAt,atBreak}=follow(factor,1440);
    assert.ok(brokeAt>20&&brokeAt<400,'the rope breaks at window '+brokeAt+' at '+factor+' of the threshold');
    // Topology: the anchor link alone, leaving the pin on one side and the eight nodes on the other.
    assert.deepEqual(couple.port.side('rope').intact,[false,true,true,true,true,true,true,true]);
    assert.equal(end.pieces,2);
    assert.deepEqual(couple.net.measure(couple.net.decode(couple.port.side('rope'))).pieces,2);
    // Conservation: until the break the pin takes momentum; after it, to the last bit, none.
    near(atBreak.momentum-start.momentum,atBreak.pinImpulse,1e-13*start.momentum,'up to the break');
    assert.ok(atBreak.pinImpulse<-3,'the pin had taken '+atBreak.pinImpulse+' kg·m/s');
    assert.equal(end.pinImpulse,atBreak.pinImpulse);
    near(end.momentum,atBreak.momentum,1e-13*start.momentum,'after the break the couple keeps its momentum');
    // The freed rope is carried off at the speed of the stream.
    const rope=couple.port.side('rope'), water=couple.port.side('water');
    near(rope.velocities[3*8],couple.stream,.01*couple.stream,'speed of the freed rope');
    assert.ok(rope.positions[3]-rope.positions[0]>1,'it has left the anchor');
    // The reach carried waves, and not a drop was made or lost.
    assert.ok(Math.max(...water.depth)-Math.min(...water.depth)>1e-5,'the surface moved');
    near(end.volume,start.volume,1e-12*start.volume,'water volume');
  }
  assert.ok(follow(1.3,200).brokeAt<follow(1.1,200).brokeAt,'a faster stream breaks it sooner');
});

test('a port checkpoint resumes bit for bit across the rupture; another port or a damaged state is refused whole',()=>{
  const whole=anchoredRope({factor:1.1});
  let saved=null;
  for(let i=0;i<200;i++){
    whole.port.advance(i);
    if(i+1===40)saved=JSON.parse(JSON.stringify(whole.port.checkpoint()));
  }
  assert.deepEqual(saved.sides[0].intact,Array(8).fill(true),'saved before the break');
  const resumed=anchoredRope({factor:1.1,options:{checkpoint:saved}});
  assert.equal(resumed.port.tick,40);
  let brokeAt=null;
  for(let i=40;i<200;i++){resumed.port.advance(i);if(brokeAt===null&&!resumed.port.side('rope').intact[0])brokeAt=i+1;}
  assert.ok(brokeAt>40,'the break came after the resume, at window '+brokeAt);
  assert.deepEqual(resumed.port.checkpoint(),whole.port.checkpoint());
  assert.deepEqual(resumed.port.report(),whole.port.report());

  const fresh=()=>anchoredRope({factor:1.1}).port.checkpoint();
  const refused=[
    [anchoredRope({factor:1.1,shape:.8}),saved,/another port/],[anchoredRope({factor:1.1,dt:1/480}),saved,/another port/],[anchoredRope({factor:1.1,scheme:'explicit'}),saved,/another port/],
    [null,{...saved,format:'this.coupling-port/0'},/checkpoint format/],[null,{...saved,producer:'someone else'},/producer/],[null,{...saved,tick:-1},/invalid checkpoint/],
    [null,{...saved,sides:[saved.sides[0]]},/invalid checkpoint/],[null,{...saved,ledger:{...saved.ledger,worst:[0]}},/ledger/],[null,{...saved,extra:1},/unknown field/],
    [null,{...saved,sides:[{...saved.sides[0],positions:saved.sides[0].positions.slice(3)},saved.sides[1]]},/invalid checkpoint/],
    // The first side decodes, the second does not: nothing is kept.
    [null,{...saved,sides:[saved.sides[0],{...saved.sides[1],depth:saved.sides[1].depth.map((depth,i)=>i===5?-1:depth)}]},/shallow-water/],
    [null,{...saved,sides:[saved.sides[0],{...saved.sides[1],wind:1}]},/unknown field/],
  ];
  for(const [,bad,pattern] of refused.slice(3)){
    const couple=anchoredRope({factor:1.1});
    assert.throws(()=>createCouplingPort({dt:1/240,quantity:MOMENTUM,sides:[couple.net,couple.water],law:couple.law},{checkpoint:bad}),pattern);
    // The same sides, after the refusal, still start a port that is the fresh one.
    assert.deepEqual(createCouplingPort({dt:1/240,quantity:MOMENTUM,sides:[couple.net,couple.water],law:couple.law}).checkpoint(),fresh());
  }
  for(const [couple,bad,pattern] of refused.slice(0,3))
    assert.throws(()=>createCouplingPort({dt:couple.port.manifest.dt,quantity:MOMENTUM,sides:[couple.net,couple.water],law:couple.law},{checkpoint:bad}),pattern);
  // Another build: refused, unless the migration is asked for by name; the mode reaches the lattice inside.
  const build='this-3d.web-checkpoint-producer/1:sha256:'+'b'.repeat(64);
  const elsewhere={...saved,producer:build,sides:[{...saved.sides[0],producer:build},saved.sides[1]]};
  const open=(checkpoint,checkpointMigration)=>{
    const couple=anchoredRope({factor:1.1});
    return createCouplingPort({dt:1/240,quantity:MOMENTUM,sides:[couple.net,couple.water],law:couple.law},{checkpoint,...(checkpointMigration?{checkpointMigration}:{})});
  };
  assert.throws(()=>open(elsewhere),/producer does not match this build/);
  assert.throws(()=>open({...saved,sides:elsewhere.sides}),/producer does not match this build/,'the lattice inside is of another build');
  assert.deepEqual(open(elsewhere,'accept-physics-change').checkpoint(),saved);
  // A port names its two solvers, their periods and the law — not where the water started. The same rope in a
  // stream that began faster is the same port, and takes the checkpoint: the state is the checkpoint's.
  const faster=anchoredRope({factor:1.2});
  assert.equal(faster.port.signature,whole.port.signature);
  const adopted=createCouplingPort({dt:1/240,quantity:MOMENTUM,sides:[faster.net,faster.water],law:faster.law},{checkpoint:saved});
  assert.deepEqual(adopted.checkpoint(),saved);
});

test('models at equal error: the published table is what the code gives',()=>{
  const study=runStudy(), chosen=name=>study[name].map(row=>row.chosen&&row.chosen.rung);
  // Each model takes the coarsest rung under the target, and the rung before it is over the target.
  for(const name of ['drag','mode','stride','rope'])for(const row of study[name]){
    if(!row.chosen)continue;
    const at=STUDY[name].ladder.indexOf(row.chosen.rung);
    assert.ok(row.errors[at]<=STUDY[name].target,name+' '+row.model);
    if(at>0)assert.ok(row.errors[at-1]>STUDY[name].target,name+' '+row.model+' would not pass one rung coarser');
  }
  // On the free net the relaxed law is exact and the explicit one needs 32 times as many steps.
  assert.deepEqual(chosen('drag'),[960,30]);
  // On the held chain Verlet meets the target with 32 times fewer steps than Euler.
  assert.deepEqual(chosen('mode'),[250,8000]);
  // With the water stepped less often, the explicit law misses the target on every rung; the relaxed one allows one step in two.
  assert.deepEqual(chosen('stride'),[null,2]);
  // On the anchored rope the order is the other way round: the node is held, and it is the explicit law that is right for it.
  assert.deepEqual(chosen('rope'),[120,480]);
  assert.ok(study.ropeReferenceGap<5e-5,'the two laws converge to the same rope: '+study.ropeReferenceGap+' m apart at 1/7680 s');
  for(const row of study.rope)for(let i=1;i<row.errors.length;i++)near(row.errors[i-1]/row.errors[i],2.1,.3,'first order on the rope, '+row.model);
  const page=readFileSync(new URL('../../docs/coupling-port.md',import.meta.url),'utf8');
  for(const row of studyRows(study))assert.ok(page.includes(row),'the documentation lacks the row: '+row);
});
