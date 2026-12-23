// Liquids that pass from one solver to another: a pond sinks into its floor, a film runs off into a basin that comes back
// over the foot of the plane, a coupon drinks on a tray and gives back. Against closed forms; every drop is somewhere.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {LIQUID,alongEdge,filmSide,mediumSide,shore,soaking} from '@this-rs/3d/liquid-sides';
import {basinSide} from '@this-rs/3d/water-sides';
import {SPILL,spillBalance,spillRecipe} from '../support/spill-recipe.mjs';

const g=9.81, rho=1000, mu=1e-3, quantities=[{name:LIQUID,unit:'m³'}], sum=list=>{let s=0;for(const v of list)s+=v;return s;}, row=(count,of)=>Array.from({length:count},(_,i)=>of(i));
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const film=more=>({format:'this.film/1',nx:24,ny:12,length:.6,width:.3,slope:10*Math.PI/180,viscosity:1e-4,...more}), body=more=>({format:'this.porous-medium/1',nx:3,ny:3,dx:.1,dy:.1,thickness:.4,layers:40,porosity:.4,permeability:1e-11,viscosity:mu,gravity:[0,0,-g],closure:{kind:'brooks-corey',entry:3000,lambda:40},...more});
const run=(net,until,given)=>{let last;while(net.time<until-1e-9)last=net.advance(net.tick,given);return last;};
const closes=(net,by=1e-15)=>{for(const {id,worstResidual} of net.report().sides)ok(worstResidual[LIQUID][0]<by,id+' does not close: '+worstResidual[LIQUID][0]);};

test('a pond goes down into its floor as Green and Ampt say of one that is not refilled',()=>{
  // φ L dL/dt = Ks (L + ψ + H − φ L): t = φ/(Ks (1 − φ)) (L − a ln(1 + L/a)), a = (ψ + H)/(1 − φ).
  const deep=.12, Ks=1e-11*rho*g/mu, psi=3000*(1+1/121)/(rho*g), a=(psi+deep)/.6, t=250;let L=.1;
  for(let i=0;i<200;i++)L-=(.4/Ks/.6*(L-a*Math.log(1+L/a))-t)*Ks*(.6*L+psi+deep)/(.4*L);
  const net=createCouplingNetwork({dt:1,quantities,sides:[basinSide({nx:3,nz:3,dx:.1,dz:.1,boundary:'reflecting',allowDry:true,depth:Array(9).fill(deep),order:2},{period:1,momentum:false,volume:LIQUID}),mediumSide(body(),{period:1})],
    links:[{between:['water','body'],quantity:LIQUID,law:soaking({from:'basin'})}]});
  run(net,t);const {depth}=net.peek('water');
  near((deep-depth[4])/(.4*L),1,1e-3,'gone in');depth.forEach(h=>near(h,depth[4],1e-9,'level'));near(net.report().sides[1].measure.held,.09*deep-.01*sum(depth),1e-15);closes(net);
});

test('a basin rises over the foot of a plane until one level goes from one to the other, and a film fills it as it is fed',()=>{
  const slope=.1, width=.12, side=.2, height=.01, deep=.02, basin={nx:4,nz:3,dx:side/4,dz:width/3}, water={...basin,boundary:'reflecting',allowDry:true,order:2,friction:{laminar:1e-4}};
  const join=(nx,more,depth)=>createCouplingNetwork({dt:.05,quantities,sides:[filmSide(film({nx,ny:4,length:.4,width,slope,...more}),{period:.05}),basinSide({...water,depth:Array(12).fill(depth)},{period:.05,momentum:false,volume:LIQUID})],links:[{between:['film','water'],quantity:LIQUID,law:shore({height,pairs:alongEdge({ny:4,width},basin)})}]});
  // All of it: A η + W (η − z)²/(2 sin θ cos θ).
  let low=height, high=deep;for(let i=0;i<100;i++){const m=(low+high)/2;if(side*m+(m-height)**2/(2*Math.sin(slope)*Math.cos(slope))>side*deep)high=m;else low=m;}
  const gaps=[20,40].map(nx=>{
    const net=join(nx,{},deep);run(net,40);const {depth}=net.peek('water'), {thickness}=net.peek('film').film, level=i=>height+thickness[i]*Math.cos(slope)+(nx-i%nx-.5)*.4/nx*Math.sin(slope);let wet=0;
    depth.forEach(h=>near(h,depth[0],1e-9,'the basin'));thickness.forEach((h,i)=>{if(h>1e-5){wet++;near(level(i),depth[0],2e-6,'on the plane, cell '+i);}});ok(wet>=4*4*nx/20);closes(net);
    return depth[0]-low;
  });
  ok(gaps.every(gap=>Math.abs(gap)<3e-6),'level: '+gaps);
  // Fed 0.2 mL/s, once the tray is full of it the basin rises by as much, as long as it is lower than the edge.
  const net=join(20,{inflow:2e-7,thickness:Math.cbrt(3*1e-4*2e-7/(g*Math.sin(slope)*width))},0);run(net,80);const before=sum(net.peek('water').depth)*basin.dx*basin.dz;run(net,120);
  near((sum(net.peek('water').depth)*basin.dx*basin.dz-before)/40,2e-7,1e-10,'what runs off');closes(net);
});

test('on a tray what a coupon has drunk does not depend on the grid, nor on the step',()=>{
  const drunk=(nx,layers,dt)=>{
    const cell=.6/nx, net=createCouplingNetwork({dt,quantities,sides:[filmSide(film({nx,ny:nx/2,inflow:1e-6,outlet:{from:.1,to:.2}}),{period:dt,density:1200}),
      mediumSide(body({nx,ny:nx/2,dx:cell,dy:cell,footprint:{points:[[.25,.1],[.35,.1],[.35,.2],[.25,.2]]},thickness:2e-3,layers,porosity:.5,permeability:1e-12,viscosity:.12,density:1200,gravity:[g*Math.sin(10*Math.PI/180),0,-g*Math.cos(10*Math.PI/180)],closure:{kind:'brooks-corey',entry:3000,lambda:2}}),{period:dt})],
      links:[{between:['film','body'],quantity:LIQUID,law:soaking()}]});
    run(net,100);closes(net);return net.report().sides[1].measure.held*1e6;
  };
  // 6.40, 6.22, 6.38 and 6.37 mL on 12, 24, 48 and 72 cells (docs/tray-recipe.md).
  const [coarse,fine,slow]=[drunk(12,4,.2),drunk(24,8,.2),drunk(24,8,.4)];
  near(coarse,6.37,.2,'on 12 cells');near(fine,6.37,.2,'on 24');near(slow,fine,.04,'in steps twice as long');
});

test('a spill goes round a disc that drinks through its rim, into a basin that sinks into its floor; four solvers, every drop somewhere',()=>{
  const feed=time=>({given:{tray:{inflow:time<60-1e-9?SPILL.feed:0}}}), go=(net,until)=>{while(net.time<until-1e-9)net.advance(net.tick,feed(net.time));}, short={slope:.35,thickness:5e-4};
  const net=spillRecipe({parts:1,dt:.2,tray:short}), dry=spillRecipe({parts:1,dt:.2,tray:short,disc:{permeability:0}}), first=.18*5e-4-Math.PI*.05**2*5e-4;
  go(net,90);go(dry,90);
  const now=spillBalance(net), without=spillBalance(dry);
  ok(Math.abs(now.left+first)<1e-15,'every drop: '+(now.left+first));near(now.came,60e-6,1e-18);
  ok(now.disc>5e-7&&now.basin>1e-6&&now.floor>5e-6,JSON.stringify(now));equal(without.disc,0);
  // Beside the disc the film is thicker than before it came, and none is on it.
  const {thickness}=net.peek('tray').film, at=(x,y)=>thickness[Math.floor(y/.025)*24+Math.floor(x/.025)];equal(at(.3,.15),0);ok(at(.3,.21)>at(.1,.21));
  closes(net);
  // Kept half-way through JSON, it goes on to the bit.
  const one=spillRecipe({parts:1,dt:.2,tray:short});go(one,30);const two=spillRecipe({parts:1,dt:.2,tray:short,checkpoint:JSON.parse(JSON.stringify(one.checkpoint()))});go(one,50);go(two,50);deepEqual(two.checkpoint(),one.checkpoint());
});

test('a full block on a dry slope gives back what it cannot hold, through its rim, and the air takes what it is given leave to',()=>{
  const slope=.3, tilted=[g*Math.sin(slope),0,-g*Math.cos(slope)], make=air=>{
    const net=createCouplingNetwork({dt:.5,quantities,sides:[filmSide(film({slope,thickness:0,islands:[{points:[[.2,.1],[.3,.1],[.3,.2],[.2,.2]]}]}),{period:.5}),
      mediumSide(body({nx:24,ny:12,dx:.025,dy:.025,footprint:{points:[[.2,.1],[.3,.1],[.3,.2],[.2,.2]]},thickness:.02,layers:4,permeability:1e-10,gravity:tilted,saturation:1,closure:{kind:'brooks-corey',entry:100,lambda:3}}),{period:.5})],
      links:[{between:['film','body'],quantity:LIQUID,law:soaking({top:false,rim:true})}]});
    run(net,60,air?{given:{body:{top:{drying:1e-6}}}}:undefined);closes(net);return net.report().sides.map(({measure})=>measure);
  };
  const [on,left]=make(false), [wet,dried]=make(true);
  ok(on.volume>5e-6,'given back: '+on.volume);near(on.volume,on.exchanged,1e-18);near(left.held+on.volume,.4*2e-4,1e-15);equal(left.dried,0);
  near(dried.dried,1e-6*.01*60,1e-12,'dried');near(dried.held+dried.dried+wet.volume,.4*2e-4,1e-15);ok(wet.volume<on.volume);
});

test('what does not fit together is refused, and nothing is lost of what was there',()=>{
  const grid={nx:24,ny:12,dx:.025,dy:.025}, sides=(f,b)=>[filmSide(film(f),{period:.5}),mediumSide(body({...grid,thickness:.01,layers:2,...b}),{period:.5})], join=(all,law)=>createCouplingNetwork({dt:.5,quantities,sides:all,links:[{between:['film','body'],quantity:LIQUID,law}]});
  const net=join(sides({thickness:1e-3},{nx:20}),soaking()), before=JSON.stringify(net.checkpoint());throws(()=>net.advance(0),/another grid/);equal(JSON.stringify(net.checkpoint()),before);
  throws(()=>join(sides({},{}),soaking({from:'basin'})),/incompatible observables/);
  for(const [make,why] of [[()=>filmSide(film(),{period:0}),/film side/],[()=>filmSide(film(),{period:1,hands:['x']}),/film side/],[()=>mediumSide(body(),{period:1,colour:1}),/unknown/],[()=>soaking({top:false}),/soaking/],[()=>shore({height:0,pairs:[]}),/shore/],[()=>alongEdge({ny:4,width:1},{nx:4,nz:4,dx:.25,dz:.25},'x'),/side/]])throws(make,why);
  // A film with too little for what lies on it gives all it has, and no more.
  const thin=join(sides({thickness:1e-5,slope:0},{permeability:1e-10}),soaking());thin.advance(0);const [a,b]=thin.report().sides.map(({measure})=>measure);near(b.held,.18*1e-5,1e-18);near(a.volume,0,1e-18);closes(thin);
  // What each row of the plane faces, whatever the cells of the basin.
  const pairs=alongEdge({ny:4,width:.12},{nx:5,nz:3,dx:.04,dz:.04});near(sum(pairs.map(({width})=>width)),.12,1e-15);deepEqual(pairs.map(({row,cell})=>[row,cell]),[[0,0],[1,0],[1,5],[2,5],[2,10],[3,10]]);
});
