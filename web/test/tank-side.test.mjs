// A tank of liquid resolved in every direction, in a network with a film that runs off into it and a porous body under it:
// it goes down into its floor as a pond does, it comes up over the foot of the plane, it runs out of a hole; every drop is
// somewhere.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {FREE_SURFACE_FORMAT} from '@this-rs/3d/free-surface';
import {LIQUID,alongWall,filmSide,mediumSide,shore,soaking,tankSide} from '@this-rs/3d/liquid-sides';
import {tankBalance,tankRecipe} from '../support/spill-recipe.mjs';

const g=9.81, rho=1000, mu=1e-3, quantities=[{name:LIQUID,unit:'m³'}];
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const run=(net,until,given)=>{while(net.time<until-1e-9)net.advance(net.tick,given);};
const closes=(net,by=1e-15)=>{for(const {id,worstResidual} of net.report().sides)ok(worstResidual[LIQUID][0]<by,id+' does not close: '+worstResidual[LIQUID][0]);};
// Full up to `level` cells.
const filled=(nx,ny,nz,level)=>Array.from({length:nx*ny*nz},(_,q)=>Math.max(0,Math.min(1,level-Math.floor(q/nx)%ny)));

test('a tank goes down into its floor as Green and Ampt say of a pond that is not refilled',()=>{
  // As for a basin in liquid-sides.test.mjs: φ L dL/dt = Ks (L + ψ + H − φ L).
  const deep=.12, Ks=1e-11*rho*g/mu, psi=3000*(1+1/121)/(rho*g), a=(psi+deep)/.6, t=100;let L=.05;
  for(let i=0;i<200;i++)L-=(.4/Ks/.6*(L-a*Math.log(1+L/a))-t)*Ks*(.6*L+psi+deep)/(.4*L);
  const net=createCouplingNetwork({dt:1,quantities,sides:[tankSide({format:FREE_SURFACE_FORMAT,nx:4,ny:4,nz:4,cell:.1,slip:true,open:['+y'],liquid:{density:rho,viscosity:mu},gas:{density:1e-3,viscosity:0},fill:filled(4,4,4,1.2)},{period:1}),
    mediumSide({format:'this.porous-medium/1',nx:4,ny:4,dx:.1,dy:.1,thickness:.2,layers:50,porosity:.4,permeability:1e-11,viscosity:mu,gravity:[0,0,-g],closure:{kind:'brooks-corey',entry:3000,lambda:40}},{period:1})],
    links:[{between:['tank','body'],quantity:LIQUID,law:soaking({from:'tank'})}]});
  run(net,t);const [tank,body]=net.report().sides.map(({measure})=>measure);
  near(body.held/(.16*.4*L),1,2e-3,'gone in');near(tank.volume+body.held,.16*deep,1e-15);ok(tank.moving<1e-6);closes(net);
});

test('a tank rises over the foot of a plane until one level goes from one to the other',()=>{
  const slope=.1, width=.12, cell=.03, high=.045, deep=.075, nx=5, tank={format:FREE_SURFACE_FORMAT,nx,ny:5,nz:4,cell,slip:true,open:['+y'],liquid:{density:1000,viscosity:.1},fill:filled(nx,5,4,deep/cell)};
  const net=createCouplingNetwork({dt:.05,quantities,sides:[filmSide({format:'this.film/1',nx:30,ny:4,length:.6,width,slope,viscosity:1e-4},{period:.05}),tankSide(tank,{period:.05})],
    links:[{between:['film','tank'],quantity:LIQUID,law:shore({side:'-x',pairs:alongWall({ny:4,width},{nx,ny:5,nz:4,cell},{side:'-x',high})})}]});
  run(net,40);
  const {thickness}=net.peek('film').film, on=net.report().sides[0].measure.volume;let low=high, up=deep;
  // All of it: A η + W (η − z)²/(2 sin θ cos θ).
  for(let i=0;i<100;i++){const m=(low+up)/2;if(nx*cell*m+(m-high)**2/(2*Math.sin(slope)*Math.cos(slope))>nx*cell*deep)up=m;else low=m;}
  const level=i=>high+thickness[i]*Math.cos(slope)+(30-i%30-.5)*.02*Math.sin(slope), wet=[];thickness.forEach((h,i)=>{if(h>1e-4)wet.push(level(i));});
  ok(wet.length>=4*7&&Math.max(...wet)-Math.min(...wet)<1e-4,'one level on the plane: '+Math.min(...wet)+' to '+Math.max(...wet));
  near(wet[0],low,3e-4,'level');near((net.report().sides[1].measure.volume+on)/(nx*4*cell*cell),deep,1e-12);closes(net);
});

test('a film falls over its edge into a tank that runs out of a hole and sinks into the rest of its floor',()=>{
  const net=tankRecipe({}), first=tankBalance(net);
  // 40 mL/s for eight seconds: down the tray, over its edge, through the hole and into the floor.
  while(net.time<10-1e-9)net.advance(net.tick,{given:{tray:{inflow:net.time<8-1e-9?4e-5:0}}});
  const now=tankBalance(net);
  near(now.came,3.2e-4,1e-18);ok(Math.abs(now.left-first.left)<1e-16,'every drop: '+(now.left-first.left));
  // What was over the foot of the hole has gone through it, but for what the tray still brings; the rest stands there.
  ok(now.tank>9.4e-4&&now.tank<1.6e-3&&now.floor>1.5e-4&&now.gone>3e-4,JSON.stringify(now));closes(net);
  // Kept through JSON, it goes on to the bit.
  const one=tankRecipe({});for(let q=0;q<40;q++)one.advance(one.tick,{given:{tray:{inflow:4e-5}}});
  const two=tankRecipe({checkpoint:JSON.parse(JSON.stringify(one.checkpoint()))});for(let q=0;q<5;q++){one.advance(one.tick);two.advance(two.tick);}deepEqual(two.checkpoint(),one.checkpoint());
});

test('what lay against a wall when it was promised, and has slid away since, is taken from where it went',()=>{
  // Four cells of water that slide along the smooth floor of a tank without an end, two and a half cells in a tick; all that
  // lies on a face of the floor falls into a tank below, which leaks.
  const nx=12, ny=6, spec={format:FREE_SURFACE_FORMAT,nx,ny,cell:.01,slip:true,liquid:{density:1000,viscosity:1e-3}}, row=of=>Array.from({length:nx*ny},(_,c)=>of(c%nx,Math.floor(c/nx)));
  const falls=part=>({id:'falls/'+part,reads:['tank','tank'],exchange(over,under,dt,from,to){over.wall('-y').holds.forEach((v,c)=>{const some=part*v*dt/over.period;(from[LIQUID]??from)[over.start['-y']+c]-=some;(to[LIQUID]??to)[under.start['+y']+c]+=some;});}});
  for(const part of [.5,1]){
    const net=createCouplingNetwork({dt:.05,quantities,sides:[tankSide({...spec,wrap:['x'],open:['+y'],fill:row((i,j)=>j===0&&i>1&&i<6?1:0),flow:{x:row((i,j)=>j===0&&i>1&&i<7?.8:0)}},{id:'over',period:.05}),tankSide({...spec,open:['-x'],fill:row((i,j)=>j<2?1:0)},{id:'under',period:.05})],links:[{between:['over','under'],quantity:LIQUID,law:falls(part)}]});
    for(let q=1;q<=6;q++){net.advance(net.tick);const [over,under]=net.report().sides.map(({measure})=>measure);near(over.volume,4e-6*(1-part)**q,1e-18,'left over');near(over.volume+under.volume+under.left,28e-6,1e-18,'in all');}
    closes(net);
  }
});

test('what does not fit a tank is refused',()=>{
  const spec={format:FREE_SURFACE_FORMAT,nx:4,ny:4,nz:4,cell:.1,liquid:{density:1000,viscosity:1e-3},fill:0};
  throws(()=>tankSide(spec,{period:0}),/tank side/);throws(()=>soaking({from:'tank',rim:true}),/soaking/);throws(()=>shore({side:'-x',height:1,pairs:[{row:0,cell:0,width:1}]}),/height of the edge|wall of a tank/);
  throws(()=>shore({pairs:[{row:0,cell:0,width:1}]}),/height of the edge/);throws(()=>alongWall({ny:4,width:.4},{nx:4,ny:4,nz:4,cell:.1},{side:'-y',high:0}),/a wall/);throws(()=>alongWall({ny:4,width:.4},{nx:4,ny:4,nz:4,cell:.1},{high:1}),/a wall/);
  const pairs=alongWall({ny:2,width:.4},{nx:4,ny:4,nz:4,cell:.1},{side:'+x',high:.25});deepEqual(pairs.map(({row,cell})=>[row,cell]),[[0,2],[0,6],[1,10],[1,14]]);
  equal(tankSide(spec,{period:1}).exchanges[LIQUID],6*16);
});
