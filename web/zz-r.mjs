import {createCouplingNetwork} from './src/coupling-network.js';
import {LIQUID,filmSide,mediumSide,soaking} from './src/liquid-sides.js';
const q=[{name:LIQUID,unit:'m³'}], sum=l=>{let s=0;for(const v of l)s+=v;return s;};
const run=({nx,ny,layers,dt,until=[60,100,200],more={},law={}})=>{
  const common={nx,ny}, dx=.6/nx, dy=.3/ny, g=9.81, slope=10*Math.PI/180;
  const film=filmSide({format:'this.film/1',...common,length:.6,width:.3,slope,viscosity:1e-4,inflow:1e-6,outlet:{from:.1,to:.2},...more.film},{period:dt,density:1200});
  const body=mediumSide({format:'this.porous-medium/1',...common,dx,dy,footprint:{points:[[.25,.1],[.35,.1],[.35,.2],[.25,.2]]},thickness:2e-3,layers,porosity:.5,permeability:1e-12,viscosity:.12,density:1200,gravity:[g*Math.sin(slope),0,-g*Math.cos(slope)],closure:{kind:'brooks-corey',entry:3000,lambda:2},...more.body},{period:dt});
  const net=createCouplingNetwork({dt,quantities:q,sides:[film,body],links:[{between:['film','body'],quantity:LIQUID,law:soaking(law)}]});
  const t0=performance.now(), out=[];
  for(const t of until){while(net.time<t-1e-9)net.advance(net.tick);const r=net.report();out.push((r.sides[1].measure.held*1e6).toFixed(4)+' / '+(r.sides[0].measure.left*1e6).toFixed(3));}
  const r=net.report();return {out,ms:(performance.now()-t0).toFixed(0),bad:r.sides.map(s=>s.worstResidual[LIQUID][0].toExponential(1))+'',net};
};
if(process.argv[2]==='grille')for(const [nx,ny,layers] of [[12,6,4],[24,12,8],[48,24,16],[72,36,24]]){const r=run({nx,ny,layers,dt:.1});console.log(nx,ny,layers,'absorbé/parti mL à 60,100,200 s:',r.out.join('  '),r.ms+' ms',r.bad);}
if(process.argv[2]==='pas')for(const dt of [.4,.2,.1,.05]){const r=run({nx:24,ny:12,layers:8,dt});console.log('dt',dt,r.out.join('  '),r.ms+' ms');}
