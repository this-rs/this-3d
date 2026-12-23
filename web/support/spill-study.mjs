// How the tray, the spill and the tank converge, and what they cost: the tables of docs/liquid-sides.md.
//   node support/spill-study.mjs [grid] [step] [spill] [tank]
import {machine} from './machine.mjs';
import {SPILL,spillBalance,spillRecipe,tankBalance,tankRecipe,trayRecipe} from './spill-recipe.mjs';

const wanted=process.argv.slice(2), asked=name=>!wanted.length||wanted.includes(name), mL=v=>(v*1e6).toFixed(3);
const run=(net,until,given)=>{const start=performance.now(), before=net.tick;while(net.time<until-1e-9)net.advance(net.tick,given?.(net.time));return (performance.now()-start)/Math.max(1,net.tick-before);};
const tray=options=>{const net=trayRecipe(options), told=[];let cost=0;for(const t of [100,200]){cost=run(net,t);const [film,body]=net.report().sides.map(({measure})=>measure);told.push(t===100?mL(body.held):mL(film.left));}return told.join(' | ')+' | '+cost.toFixed(1)+' ms a tick';};
console.log(JSON.stringify(machine()));
if(asked('grid')){console.log('tray: cells x layers | drunk at 100 s, mL | gone at 200 s, mL | from 100 to 200 s');for(const nx of [12,24,48,72,96])console.log(nx+' x '+nx/2+' x '+nx/3,'|',tray({nx,dt:.1}));}
if(asked('step')){console.log('tray, 24 x 12 x 8: step');for(const dt of [.4,.2,.1,.05])console.log(dt+' s |',tray({nx:24,dt}));}
if(asked('spill')){
  console.log('spill: cells for 5 cm, parts of each for the disc | in the disc and in the floor at 120 and 200 s, mL | left over, m³');
  for(const [fine,parts] of [[2,1],[2,2],[2,4],[4,2],[4,4]]){
    const net=spillRecipe({fine,parts}), told=[];let cost=0;
    for(const t of [120,200]){cost=run(net,t,time=>({given:{tray:{inflow:time<120-1e-9?SPILL.feed:0}}}));const b=spillBalance(net);told.push(mL(b.disc)+', '+mL(b.floor));}
    console.log(fine+', '+parts,'|',told.join(' | '),'|',spillBalance(net).left.toExponential(1),'|',cost.toFixed(1)+' ms a tick');
  }
}
if(asked('tank')){
  console.log('tank: cells of, tick | in the tank, in its floor, through the hole at 10 s, mL | left over, m³');
  // The last alone takes a quarter of an hour.
  for(const [cells,dt] of [[1,.1],[1,.05],[2,.1],[3,.1],[4,.1]]){
    const net=tankRecipe({cells,dt}), first=tankBalance(net).left, cost=run(net,10,time=>({given:{tray:{inflow:time<8-1e-9?4e-5:0}}})), b=tankBalance(net);
    console.log((25/cells).toFixed(1)+' mm, '+dt+' s |',[b.tank,b.floor,b.gone].map(v=>(1e6*v).toFixed(1)).join(', '),'|',(b.left-first).toExponential(1),'|',cost.toFixed(0)+' ms a tick');
  }
}
