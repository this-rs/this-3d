import assert from 'node:assert/strict';
import test from 'node:test';
import {createCouplingPort} from '../src/coupling-port.js';
import {capillaryUptake,porousCouponSide,thinFilmSide} from '../src/coupling-sides.js';
import {createThinFilm2D} from '../src/thin-film.js';
import {TRAY,trayBalance,trayRecipe,VOLUME} from '../support/tray-recipe.mjs';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
const run=(recipe,seconds)=>{
  const windows=Math.round(seconds/recipe.dt);
  for(let i=0;i<windows;i++)recipe.port.advance(recipe.port.tick);
  return trayBalance(recipe.port);
};
const millilitres=value=>value*1e6;

test('the integrated recipe: where every drop is, from a dry tray to a steady run-off',()=>{
  const recipe=trayRecipe(), history=[];
  near(recipe.capacity,1e-5,1e-20,'pore volume of the coupon: 10 mL');
  near(recipe.saturationTime,40,1e-12,'Washburn time of the coupon');
  near(recipe.nusselt,8.373112e-4,1e-10,'Nusselt thickness of the fed film');
  for(let second=30;second<=300;second+=30){
    const balance=run(recipe,30);
    history.push(balance);
    // Contained, absorbed and gone are three inventories, and with what came in they close to round-off.
    assert.ok(Math.abs(balance.error)<1e-15,'unaccounted at '+second+' s: '+balance.error+' m³');
    assert.ok(balance.residual.every(value=>value<1e-15),'both sides of the port close: '+balance.residual);
    near(balance.entered,TRAY.inflow*second,1e-12*balance.entered,'what came in');
  }
  for(let i=1;i<history.length;i++)for(const name of ['absorbed','exited','entered'])assert.ok(history[i][name]>=history[i-1][name],name+' never goes back');
  // The film reaches the coupon after a minute, fills it, then reaches the opening.
  const at=second=>history[second/30-1];
  assert.equal(at(30).absorbed,0);
  assert.ok(at(90).absorbed>3e-6&&at(90).absorbed<7e-6,'at 90 s the coupon holds '+millilitres(at(90).absorbed)+' mL');
  // Ahead of the front the scheme spreads numbers that are not a film: 1e-33 m³ has 'left' by then.
  assert.ok(at(150).exited<1e-24,'at 150 s nothing has left yet: '+at(150).exited);
  // References: the coupon ends holding exactly its pores; what runs off is what is fed; upstream the film is Nusselt's.
  near(at(300).absorbed,recipe.capacity,1e-12*recipe.capacity,'absorbed in the end');
  near((at(300).exited-at(270).exited)/30,TRAY.inflow,1e-6*TRAY.inflow,'steady run-off');
  near(at(300).contained,at(270).contained,1e-7*at(300).contained,'the tray holds a steady volume');
  const film=recipe.port.side('film'), row=6*24;
  for(const column of [2,5,8])near(film.thickness[row+column],recipe.nusselt,1e-10*recipe.nusselt,'film thickness upstream, column '+column);
  near(recipe.port.report().transferred,recipe.capacity,1e-12*recipe.capacity,'what the port moved from film to coupon');
  assert.deepEqual(recipe.port.manifest.sides.map(side=>[side.id,side.unit,side.observes]),[['film','m³','m'],['coupon','m³','m³']]);
  assert.deepEqual(recipe.port.manifest.law.reads,['m','m³']);
});

test('references for the uptake: Washburn on a flooded coupon, and a tray that can only give what reaches it',()=>{
  // Flooded and weightless: nothing flows, the film over the coupon is 2 mm deep and the face stays wet.
  const flooded=trayRecipe({gravity:0,inflow:0,thickness:2e-3});
  for(const second of [5,10,20,30,40,45]){
    const balance=run(flooded,second-flooded.port.time);
    near(balance.absorbed,flooded.capacity*Math.min(1,Math.sqrt(second/flooded.saturationTime)),1e-12*flooded.capacity,'absorbed at '+second+' s');
    assert.ok(Math.abs(balance.error)<1e-15);
  }
  // Over the coupon the film is thinner by exactly the pore depth, 1 mm; elsewhere it has not moved.
  const film=flooded.port.side('film');
  near(film.thickness[6*24+12],1e-3,1e-15);
  assert.equal(film.thickness[6*24+3],2e-3);
  // On the tray the film must arrive first: the coupon lags the wet-face law by more than the travel time.
  const tray=trayRecipe();
  let full=null, wet=null;
  for(let second=1;second<=200&&full===null;second++){
    const balance=run(tray,1);
    if(wet===null&&balance.absorbed>0)wet=second;
    if(balance.absorbed>=.999*tray.capacity)full=second;
  }
  assert.ok(wet>45&&wet<65,'the film reaches the coupon at '+wet+' s');
  assert.ok(full>wet+tray.saturationTime&&full<wet+2.5*tray.saturationTime,'the coupon is full at '+full+' s: later than the '+tray.saturationTime+' s of a wet face');
});

test('negative controls: opening closed, coupon sealed or undriven, no gravity, a convention inverted',()=>{
  const reference=run(trayRecipe(),300);
  // Opening closed: nothing leaves, and the liquid that would have left is on the tray.
  const closed=trayRecipe({outlet:false}), shut=run(closed,300);
  assert.equal(shut.exited,0);
  near(shut.contained,shut.entered-shut.absorbed,1e-15);
  near(shut.contained-reference.contained,reference.exited,1e-12,'what the opening would have let out stays in');
  assert.ok(closed.port.side('film').thickness[6*24+23]>10*closed.nusselt,'it pools against the closed edge');
  // Coupon sealed, or without suction: it takes nothing, and the film is bit for bit the film alone.
  const alone=createThinFilm2D({nx:24,ny:12,length:TRAY.length,width:TRAY.width,slope:TRAY.slope,viscosity:TRAY.kinematicViscosity,thickness:0,inflow:TRAY.inflow,outlet:{...TRAY.outlet}});
  for(let i=0;i<3000;i++)alone.advance(.1);
  for(const change of [{permeability:0},{suction:0}]){
    const sealed=trayRecipe(change), dry=run(sealed,300);
    assert.equal(dry.absorbed,0,JSON.stringify(change));
    assert.deepEqual(sealed.port.side('film').thickness,[...alone.thickness()]);
    near(dry.exited-reference.exited,reference.absorbed,1e-12,'what the coupon would have drunk ran off instead');
  }
  // No gravity: what is fed stays at the uphill edge. Nothing reaches the coupon, nothing leaves.
  const weightless=trayRecipe({gravity:0}), still=run(weightless,300);
  assert.deepEqual([still.absorbed,still.exited],[0,0]);
  near(still.contained,still.entered,1e-15);
  assert.ok(weightless.port.side('film').thickness.every((value,cell)=>cell%24===0||value===0),'the liquid has not left the first column');
  // …and suction does not need gravity: the flooded weightless coupon of the test above does fill.
  // A film thinner than the wetting thickness (a nanometre) wets nothing; just above it, the coupon drinks.
  const trace=trayRecipe({gravity:0,inflow:0,thickness:1e-10}), wetted=trayRecipe({gravity:0,inflow:0,thickness:2e-9});
  assert.equal(run(trace,5).absorbed,0);
  near(run(wetted,5).absorbed,2e-9*.01,1e-22,'a two-nanometre film over the coupon is drunk whole');

  // A convention inverted on both sides: the coupon would give. It refuses, and nothing is published.
  const uptake=capillaryUptake();
  const backwards={id:'backwards',reads:uptake.reads,exchange(film,coupon,dt,intoFilm,intoCoupon){
    uptake.exchange(film,coupon,dt,intoFilm,intoCoupon);
    for(let i=0;i<intoFilm.length;i++)intoFilm[i]=-intoFilm[i];
    for(let i=0;i<intoCoupon.length;i++)intoCoupon[i]=-intoCoupon[i];
  }};
  // Inverted on one side only: the port sees liquid made from nothing.
  const oneSided={id:'one-sided',reads:uptake.reads,exchange(film,coupon,dt,intoFilm,intoCoupon){
    uptake.exchange(film,coupon,dt,intoFilm,intoCoupon);
    for(let i=0;i<intoFilm.length;i++)intoFilm[i]=-intoFilm[i];
  }};
  // The coupon served twice what the film holds: the film refuses to give what it lacks.
  const greedy={id:'greedy',reads:uptake.reads,exchange(film,coupon,dt,intoFilm,intoCoupon){
    for(let column=0;column<coupon.columns;column++){
      const volume=2*film.thickness[coupon.cells[column]]*film.cellArea;
      intoCoupon[column]+=volume;intoFilm[coupon.cells[column]]-=volume;
    }
  }};
  for(const [law,pattern] of [[backwards,/a coupon gives nothing back/],[oneSided,/not conservative/],[greedy,/cannot give or hold that volume|more than it can take/]]){
    const wrong=trayRecipe({law,gravity:0,inflow:0,thickness:1e-4}), before=wrong.port.checkpoint();
    assert.throws(()=>wrong.port.advance(0),pattern,law.id);
    assert.deepEqual(wrong.port.checkpoint(),before,law.id+' published nothing');
  }
});

test('replay and budgets: a checkpoint taken while the coupon drinks resumes bit for bit; a step too costly is refused whole',()=>{
  for(const closure of ['front','brooks-corey']){
    const whole=trayRecipe({closure});
    let saved=null;
    for(let i=0;i<1200;i++){
      whole.port.advance(i);
      if(i+1===850)saved=JSON.parse(JSON.stringify(whole.port.checkpoint()));
    }
    const drinking=saved.sides[1].received.reduce((sum,volume)=>sum+volume,0);
    assert.ok(drinking>1e-6&&drinking<9e-6,'saved while the coupon holds '+millilitres(drinking)+' mL');
    const resumed=trayRecipe({closure,options:{checkpoint:saved}});
    for(let i=850;i<1200;i++)resumed.port.advance(i);
    assert.deepEqual(resumed.port.checkpoint(),whole.port.checkpoint());
    assert.deepEqual(trayBalance(resumed.port),trayBalance(whole.port));
    // Another tray does not take it.
    assert.throws(()=>trayRecipe({closure,nx:12,ny:6,options:{checkpoint:saved}}),/another port/);
    assert.throws(()=>trayRecipe({closure:closure==='front'?'linear':'front',options:{checkpoint:saved}}),/another port/);
  }
  // Budgets. A film this deep needs more substeps than a step may take: the film refuses, the port publishes nothing.
  const deep=trayRecipe({thickness:.2,inflow:0,dt:1}), before=deep.port.checkpoint();
  assert.throws(()=>deep.port.advance(0),/more than 20000 substeps/);
  assert.deepEqual(deep.port.checkpoint(),before);
  // The film has stepped and is staged when the coupon refuses: a column handed more than it can take.
  const dt=.1, film=thinFilmSide({nx:16,ny:4,length:.2,width:.05,slope:.1,viscosity:1e-4,thickness:1e-3},{period:dt});
  const coupon=porousCouponSide(trayRecipe().spec,{period:dt,cells:trayRecipe().footprint.cells.map((_,i)=>i)});
  const overfeed={id:'overfeed',reads:['m','m³'],exchange(a,b,step,intoFilm,intoCoupon){intoCoupon[0]+=1e-9;intoFilm[0]-=1e-9;}};
  const port=createCouplingPort({dt,quantity:VOLUME,sides:[film,coupon],law:overfeed});
  port.advance(0);
  const kept=port.checkpoint();
  for(let i=1;i<200;i++){
    try{port.advance(port.tick);}catch(error){assert.match(error.message,/more than it can take|cannot give/);break;}
    assert.ok(i<199,'the overfed column never refused');
  }
  assert.notDeepEqual(port.checkpoint(),kept);
  const last=port.checkpoint();
  assert.throws(()=>port.advance(port.tick));
  assert.deepEqual(port.checkpoint(),last,'the refused window, film staged, published nothing');
  // A window refused late, then the run goes on: it is the run that never met the refusal. First the film has
  // stepped when the coupon refuses; then, the film stepping every other fine tick, the coupon has stepped when
  // the film refuses.
  const once=(sabotage,at)=>{
    const uptake=capillaryUptake();
    let calls=0;
    return {id:uptake.id,reads:uptake.reads,exchange(a,b,step,intoFilm,intoCoupon){uptake.exchange(a,b,step,intoFilm,intoCoupon);if(++calls===at)sabotage(a,b,intoFilm,intoCoupon);}};
  };
  // Column 0 is under the uphill edge of the coupon: full by then, under a film that could give more.
  const overfed=(a,b,intoFilm,intoCoupon)=>{intoCoupon[0]+=1e-9;intoFilm[b.cells[0]]-=1e-9;};
  const overdrawn=(a,b,intoFilm,intoCoupon)=>{const all=2*a.thickness[b.cells[3]]*a.cellArea+1e-9;intoFilm[b.cells[3]]-=all;intoCoupon[3]+=all;};
  for(const [filmStride,sabotage,at,pattern] of [[1,overfed,1051,/more than it can take/],[2,overdrawn,902,/cannot give or hold that volume|more than it can take/]]){
    const twin=trayRecipe({filmStride}), tried=trayRecipe({filmStride,law:once(sabotage,at)});
    assert.equal(tried.port.signature,twin.port.signature);
    const windows=1100/filmStride;
    let refusals=0;
    for(let i=0;i<windows;i++){
      twin.port.advance(i);
      try{tried.port.advance(i);}catch(error){assert.match(error.message,pattern);refusals++;tried.port.advance(i);}
    }
    assert.equal(refusals,1,'one window was refused, with a film stride of '+filmStride);
    assert.ok(trayBalance(twin.port).absorbed>4e-6,'the coupon was drinking');
    assert.deepEqual(tried.port.checkpoint(),twin.port.checkpoint(),'film stride '+filmStride);
  }
  // Cost: the recipe's substeps are few, and counted.
  const receipt=createThinFilm2D({nx:24,ny:12,length:TRAY.length,width:TRAY.width,slope:TRAY.slope,viscosity:TRAY.kinematicViscosity,thickness:trayRecipe().nusselt}).advance(.1);
  assert.equal(receipt.substeps,1);
});
