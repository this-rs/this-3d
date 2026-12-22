import assert from 'node:assert/strict';
import test from 'node:test';
import {createPorousCoupon,MAX_COLUMNS,MAX_LAYERS,POROUS_FORMAT} from '../src/porous-coupon.js';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
const base={format:POROUS_FORMAT,areas:[1e-2],thickness:2e-3,porosity:.5,permeability:1e-12,viscosity:.12};
const front={...base,closure:{kind:'front',suction:3000}};
// Feed a coupon all it asks for.
const soak=(coupon,dt,steps)=>{let last;for(let i=0;i<steps;i++)last=coupon.advance(dt,coupon.demand(dt));return last;};

test('sharp front: the Washburn law exactly, at any step, from the capillary-tube reference with no fitted coefficient',()=>{
  // Parallel cylindrical pores of radius r: Hagen-Poiseuille gives k = phi r²/8, Young-Laplace pc = 2 gamma/r,
  // and the tube itself gives x² = gamma r t / (2 mu). The same reference as tests/porous_imbibition.rs.
  const phi=.32, r=20e-6, gamma=.072, mu=.001;
  const tubes={format:POROUS_FORMAT,areas:[.02],thickness:.2,porosity:phi,permeability:phi*r*r/8,viscosity:mu,closure:{kind:'front',suction:2*gamma/r}};
  for(const steps of [1,8,128]){
    const coupon=createPorousCoupon(tubes);
    soak(coupon,1/steps,steps);
    near(coupon.state().front[0],Math.sqrt(gamma*r/(2*mu)),1e-15,'depth after 1 s in '+steps+' steps');
  }
  near(Math.sqrt(gamma*r/(2*mu)),.0268328,1e-7,'the reference itself: 26.8 mm');
  // From 8 mm, one second later: 28 mm, the figure the Rust witness publishes.
  const started=createPorousCoupon(tubes), saved=started.checkpoint();
  started.restore({...saved,field:[.008],received:[.02*phi*.008]});
  soak(started,1/4,4);
  near(started.state().front[0],.028,1e-15,'28 mm');
  // Four times the viscosity, half the depth; four times the permeability, twice.
  const depth=change=>{const coupon=createPorousCoupon({...tubes,...change});soak(coupon,.5,2);return coupon.state().front[0];};
  near(depth({})/depth({viscosity:4*mu}),2,1e-13);
  near(depth({permeability:4*tubes.permeability})/depth({}),2,1e-13);
  // What is held is the pore space behind the front, and it is what was received.
  const coupon=createPorousCoupon(front), kappa=1e-12*3000/(.12*.5);
  for(let i=1;i<=30;i++){
    const receipt=coupon.advance(.5,coupon.demand(.5));
    near(coupon.state().front[0],Math.sqrt(2*kappa*.5*i),1e-17,'front at '+.5*i+' s');
    near(receipt.stored,1e-2*.5*Math.sqrt(2*kappa*.5*i),1e-20);
    assert.equal(receipt.residual,0);
  }
});

test('linear closure: the error-function solution, converging in space and time',()=>{
  // A constant diffusivity D and a face kept saturated: S = erfc(z / (2 sqrt(D t))), uptake 2 phi A sqrt(D t / pi).
  const D=1e-12*3000/(.12*.5), time=20, exact=2*.5*1e-2*Math.sqrt(D*time/Math.PI), errors=[];
  // erfc by its integral, independent of the solver: Simpson on exp(-s²).
  const erfc=x=>{const n=2000,h=x/n;let sum=1+Math.exp(-x*x);for(let i=1;i<n;i++)sum+=(i%2?4:2)*Math.exp(-((i*h)**2));return 1-2/Math.sqrt(Math.PI)*sum*h/3;};
  for(const layers of [16,32,64,128,256]){
    const coupon=createPorousCoupon({...base,thickness:2e-2,closure:{kind:'linear',suction:3000,layers}});
    soak(coupon,.5,40);
    errors.push(Math.abs(coupon.ledger().stored-exact)/exact);
    if(layers===256){
      const dz=2e-2/layers, {saturation}=coupon.state();
      for(const j of [2,6,12,20,30])near(saturation[0][j],erfc((j+.5)*dz/(2*Math.sqrt(D*time))),4e-3,'saturation in layer '+j);
      near(saturation[0][255],0,1e-12,'the far side is still dry');
    }
  }
  for(let i=1;i<errors.length;i++)assert.ok(errors[i]<.45*errors[i-1],'the uptake error shrinks with the layers: '+errors);
  assert.ok(errors[0]>.05&&errors[4]<3e-4,'errors '+errors);
  // The step of the caller does not matter to a face kept wet: the coupon sub-steps on its own stability bound.
  const once=createPorousCoupon({...base,thickness:2e-2,closure:{kind:'linear',suction:3000,layers:64}}), many=createPorousCoupon({...base,thickness:2e-2,closure:{kind:'linear',suction:3000,layers:64}});
  const one=soak(once,20,1), forty=soak(many,.5,40);
  near(one.stored,forty.stored,2e-3*forty.stored,'one step of 20 s against forty of 0.5 s');
  assert.ok(one.substeps>30&&forty.substeps===1,'the single step took '+one.substeps+' substeps, each short one '+forty.substeps);
});

// Independent oracle for D(S) = D0 S^m with a saturated face and a dry medium: S depends on eta = z / sqrt(D0 t)
// alone, (S^m S')' + (eta/2) S' = 0, and reaches zero at a finite eta. Shot from the front inward with RK4;
// the uptake is phi A sqrt(D0 t) times the integral of S, which is -2 S^m S' at the face.
function similarity(m){
  const shoot=front=>{
    const start=1e-6*front, slope=(eta,S,u)=>[u/Math.pow(S,m),-(eta/2)*u/Math.pow(S,m)];
    let eta=front-start, S=Math.pow(m*front*start/2,1/m), u=-(front/2)*S;
    const steps=20000, h=-eta/steps;
    for(let i=0;i<steps;i++){
      const a=slope(eta,S,u), b=slope(eta+h/2,S+h/2*a[0],u+h/2*a[1]), c=slope(eta+h/2,S+h/2*b[0],u+h/2*b[1]), d=slope(eta+h,S+h*c[0],u+h*c[1]);
      S+=h/6*(a[0]+2*b[0]+2*c[0]+d[0]);u+=h/6*(a[1]+2*b[1]+2*c[1]+d[1]);eta+=h;
    }
    return {S,u};
  };
  let low=.1, high=5;
  for(let i=0;i<80;i++){const middle=(low+high)/2;if(shoot(middle).S<1)low=middle;else high=middle;}
  return {front:(low+high)/2,sorptivity:-2*shoot((low+high)/2).u};
}

test('Brooks-Corey closure: a front of finite depth that advances as the square root of time, against the similarity solution',()=>{
  const lambda=2, oracle=similarity(2+1/lambda), D0=1e-12*3000/(.12*.5*lambda);
  near(oracle.front,.9626,2e-4,'front of the similarity solution');near(oracle.sorptivity,.7051,2e-4,'its sorptivity');
  const errors=[], fronts=[];
  for(const layers of [32,64,128,256]){
    const coupon=createPorousCoupon({...base,thickness:1e-2,closure:{kind:'brooks-corey',entry:3000,lambda,layers}}), uptake=[];
    for(let i=1;i<=160;i++){
      coupon.advance(1,coupon.demand(1));
      if(i===40||i===160)uptake.push(coupon.ledger().stored/(.5*1e-2*Math.sqrt(D0*i)));
    }
    errors.push(Math.abs(uptake[1]-oracle.sorptivity)/oracle.sorptivity);
    const {saturation}=coupon.state();
    let deepest=0;
    for(let j=0;j<layers;j++)if(saturation[0][j]>1e-3)deepest=j+1;
    fronts.push(deepest*1e-2/layers/Math.sqrt(D0*160));
    // Beyond the front the medium is dry, exactly: nothing diffuses ahead of a degenerate diffusivity.
    assert.equal(saturation[0][layers-1],0);
    // Four times the time, twice the uptake: closer as the front spans more layers.
    if(layers===256)near(uptake[1]/uptake[0],1,4e-3,'square-root scaling');
  }
  for(let i=1;i<errors.length;i++)assert.ok(errors[i]<.6*errors[i-1],'the uptake error shrinks with the layers: '+errors);
  assert.ok(errors[0]>.02&&errors[3]<3e-3,'errors '+errors);
  near(fronts[3],oracle.front,.03,'front position at 256 layers');
  assert.ok(Math.abs(fronts[3]-oracle.front)<Math.abs(fronts[0]-oracle.front));
});

test('finite saturation: every closure ends holding exactly its pore volume and asks for nothing more',()=>{
  const closures=[{kind:'front',suction:3000},{kind:'linear',suction:3000,layers:16},{kind:'brooks-corey',entry:3000,lambda:2,layers:16}];
  for(const closure of closures){
    const coupon=createPorousCoupon({...base,areas:[1e-2,3e-3],closure}), capacity=.5*2e-3*(1e-2+3e-3);
    let before=0;
    for(let i=0;i<4000&&coupon.ledger().stored<capacity*(1-1e-13);i++){
      const receipt=coupon.advance(1,coupon.demand(1));
      assert.ok(receipt.stored>=before&&receipt.stored<=capacity*(1+1e-13),closure.kind+' never holds more than its pores');
      before=receipt.stored;
    }
    const ledger=coupon.ledger();
    near(ledger.capacity,capacity,1e-20);
    near(ledger.stored,capacity,1e-12*capacity,closure.kind+' is full');
    near(ledger.residual,0,1e-18,closure.kind+' holds what it received');
    assert.ok(coupon.demand(1).every(volume=>volume<=1e-12*capacity),closure.kind+' asks for nothing more: '+coupon.demand(1));
    const full=coupon.checkpoint();
    coupon.advance(1,[0,0]);
    assert.deepEqual(coupon.checkpoint().field.map(value=>+value.toFixed(12)),full.field.map(value=>+value.toFixed(12)));
  }
  // The front model is full at the Washburn time, to the tick.
  const coupon=createPorousCoupon(front);
  soak(coupon,.5,79);
  assert.ok(coupon.state().front[0]<2e-3);
  soak(coupon,.5,1);
  assert.equal(coupon.state().front[0],2e-3);
});

test('controls: an impermeable coupon and one without suction take nothing; nothing is given back; a refused step changes nothing',()=>{
  for(const closure of [{kind:'front',suction:3000},{kind:'linear',suction:3000,layers:8},{kind:'brooks-corey',entry:3000,lambda:2,layers:8}]){
    const sealed=createPorousCoupon({...base,permeability:0,closure});
    assert.deepEqual([...sealed.demand(10)],[0],'impermeable, '+closure.kind);
    assert.equal(sealed.advance(10,[0]).stored,0);
    const drive=closure.kind==='brooks-corey'?{entry:0}:{suction:0};
    const undriven=createPorousCoupon({...base,closure:{...closure,...drive}});
    assert.deepEqual([...undriven.demand(10)],[0],'no suction, '+closure.kind);
    // The same coupon with both: it takes.
    assert.ok(createPorousCoupon({...base,closure}).demand(10)[0]>1e-6,'the live coupon asks for water, '+closure.kind);

    const coupon=createPorousCoupon({...base,closure});
    soak(coupon,1,3);
    const before=coupon.checkpoint(), demand=coupon.demand(1)[0];
    assert.throws(()=>coupon.advance(1,[-1e-9]),/a coupon gives nothing back/);
    assert.throws(()=>coupon.advance(1,[demand*1.001]),/more than it can take/);
    assert.throws(()=>coupon.advance(1,[NaN]),/gives nothing back/);
    assert.throws(()=>coupon.advance(1,[demand,0]),/one supplied volume per column/);
    assert.throws(()=>coupon.advance(0,[0]),/a step lasts/);
    assert.throws(()=>coupon.demand(4000),/a step lasts/);
    assert.deepEqual(coupon.checkpoint(),before,'refusals published nothing, '+closure.kind);
  }
  // Three columns, the last one handed what it cannot take: the first two are not written either.
  for(const closure of [{kind:'front',suction:3000},{kind:'brooks-corey',entry:3000,lambda:2,layers:8}]){
    const coupon=createPorousCoupon({...base,areas:[1e-2,2e-3,5e-3],closure});
    soak(coupon,1,2);
    const before=coupon.checkpoint(), demand=coupon.demand(1);
    assert.throws(()=>coupon.advance(1,[.5*demand[0],demand[1],2*demand[2]]),/column 2 was handed more than it can take/);
    assert.throws(()=>coupon.advance(1,[.5*demand[0],demand[1],-1]),/column 2 was handed -1/);
    assert.deepEqual(coupon.checkpoint(),before,'a step refused at its last column published nothing, '+closure.kind);
  }
  // A medium too fine and too fast for one step is refused whole, not thinned out.
  const stiff=createPorousCoupon({...base,permeability:1e-8,closure:{kind:'linear',suction:1e6,layers:256}}), untouched=stiff.checkpoint();
  assert.throws(()=>stiff.demand(100),/more than 20000 substeps/);
  assert.throws(()=>stiff.advance(100,[0]),/more than 20000 substeps/);
  assert.deepEqual(stiff.checkpoint(),untouched);
});

test('supply-limited: a column handed less than it asks keeps every drop, lags the wet-face column, and catches up',()=>{
  for(const closure of [{kind:'front',suction:3000},{kind:'linear',suction:3000,layers:16},{kind:'brooks-corey',entry:3000,lambda:2,layers:16}]){
    const starved=createPorousCoupon({...base,closure}), fed=createPorousCoupon({...base,closure});
    let given=0;
    for(let i=0;i<20;i++){
      const share=.25*starved.demand(1)[0];
      starved.advance(1,[share]);given+=share;
      fed.advance(1,fed.demand(1));
      near(starved.ledger().stored,given,1e-18,closure.kind+' holds exactly what it was handed');
    }
    assert.ok(starved.ledger().stored<.8*fed.ledger().stored,closure.kind+': starved '+starved.ledger().stored+', fed '+fed.ledger().stored);
    if(closure.kind!=='front'){
      const {saturation}=starved.state();
      for(let j=1;j<16;j++)assert.ok(saturation[0][j]<=saturation[0][j-1]+1e-12,'the profile falls from the face inward');
      assert.ok(saturation[0].every(value=>value>=0&&value<=1));
    }
    soak(starved,1,4000);
    near(starved.ledger().stored,starved.ledger().capacity,1e-10*starved.ledger().capacity,closure.kind+' fills in the end');
  }
});

test('a checkpoint resumes bit for bit; another coupon, another build or a damaged state is refused whole',()=>{
  for(const closure of [{kind:'front',suction:3000},{kind:'brooks-corey',entry:3000,lambda:2,layers:12}]){
    const spec={...base,areas:[1e-2,4e-3,7e-3],closure}, whole=createPorousCoupon(spec), feed=i=>whole.demand(.5).map((volume,column)=>volume*((i+column)%3?1:.4));
    let saved=null;
    const supplies=[];
    for(let i=0;i<40;i++){
      supplies.push(feed(i));whole.advance(.5,supplies[i]);
      if(i===14)saved=JSON.parse(JSON.stringify(whole.checkpoint()));
    }
    const resumed=createPorousCoupon(spec,{checkpoint:saved});
    assert.equal(resumed.tick,15);
    for(let i=15;i<40;i++){assert.deepEqual([...resumed.demand(.5)].map((volume,column)=>volume*((i+column)%3?1:.4)),[...supplies[i]]);resumed.advance(.5,supplies[i]);}
    assert.deepEqual(resumed.checkpoint(),whole.checkpoint());
    assert.deepEqual(resumed.state(),whole.state());
    const reference=resumed.checkpoint();
    const bad=[
      {...saved,format:'this.porous-coupon/0'},{...saved,tick:-1},{...saved,time:-1},{...saved,field:saved.field.slice(1)},{...saved,field:saved.field.map((value,i)=>i?value:9)},
      {...saved,field:saved.field.map((value,i)=>i?value:-1e-9)},{...saved,received:[0]},{...saved,received:saved.received.map(()=>NaN)},{...saved,extra:1},{...saved,producer:'someone else'},
    ];
    for(const state of bad){
      assert.throws(()=>resumed.restore(state));
      assert.throws(()=>createPorousCoupon(spec,{checkpoint:state}));
    }
    assert.throws(()=>createPorousCoupon({...spec,porosity:.4},{checkpoint:saved}),/another coupon/);
    assert.throws(()=>createPorousCoupon({...spec,areas:[1e-2,4e-3,7.1e-3]},{checkpoint:saved}),/another coupon/);
    assert.deepEqual(resumed.checkpoint(),reference);
    const elsewhere={...saved,producer:'this-3d.web-checkpoint-producer/1:sha256:'+'c'.repeat(64)};
    assert.throws(()=>createPorousCoupon(spec,{checkpoint:elsewhere}),/producer does not match this build/);
    assert.deepEqual(createPorousCoupon(spec,{checkpoint:elsewhere,checkpointMigration:'accept-physics-change'}).checkpoint(),saved);
  }
});

test('admission is bounded',()=>{
  const bad=[
    {...front,format:'this.porous-coupon/2'},{...front,areas:[]},{...front,areas:[0]},{...front,areas:Array(MAX_COLUMNS+1).fill(1e-3)},{...front,thickness:0},{...front,porosity:1},
    {...front,porosity:0},{...front,permeability:-1},{...front,viscosity:0},{...front,closure:{kind:'richards'}},{...front,closure:{kind:'front',suction:-1}},{...front,closure:{kind:'front',suction:1,layers:4}},
    {...front,closure:{kind:'linear',suction:1,layers:1}},{...front,closure:{kind:'linear',suction:1,layers:MAX_LAYERS+1}},{...front,closure:{kind:'brooks-corey',entry:1,lambda:0,layers:8}},
    {...front,closure:{kind:'brooks-corey',entry:1,lambda:2}},{...front,density:1000},
  ];
  for(const spec of bad)assert.throws(()=>createPorousCoupon(spec),RangeError);
  assert.throws(()=>createPorousCoupon(front,{snapshot:{}}),RangeError);
  const coupon=createPorousCoupon(front);
  assert.equal(coupon.columns,1);
  // Reading the demand, the state or the ledger changes nothing.
  const before=coupon.checkpoint();
  coupon.demand(1);coupon.demand(2);coupon.state();coupon.ledger();
  coupon.demand(1).fill(9);
  assert.deepEqual(coupon.checkpoint(),before);
  assert.equal(coupon.demand(1)[0],createPorousCoupon(front).demand(1)[0]);
  coupon.dispose();
  for(const call of [()=>coupon.demand(1),()=>coupon.advance(1,[0]),()=>coupon.state(),()=>coupon.ledger(),()=>coupon.checkpoint()])assert.throws(call,/disposed/);
});
