import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {createCouplingPort} from '@this-rs/3d/coupling-port';
import {nodeCellDrag,shallowWaterSide,springLatticeSide} from '@this-rs/3d/coupling-sides';
import {createLatticeWorld,latticeSide,LATTICE_QUANTITIES} from '@this-rs/3d/lattice-world';
import {LATTICE_FORMAT,ropeLattice,sheetLattice} from '@this-rs/3d/spring-lattice';
import {basinSide,waterOnLattice} from '@this-rs/3d/water-sides';

const G=9.81, near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const total=list=>list.reduce((sum,v)=>sum+v,0), volume=radius=>4/3*Math.PI*radius**3;
const join=(spec,basin,law,{pace=1,origin=[0,0,0],...options}={})=>createCouplingNetwork({dt:spec.dt,quantities:[LATTICE_QUANTITIES[0]],scheme:'foreseen',sides:[latticeSide(spec,{turns:false}),basinSide(basin,{period:spec.dt*pace,origin,turns:false})],
  links:[{between:['lattice','water'],quantities:['momentum'],law:waterOnLattice(law)}]},options);
const lattice=(nodes,links=[],dt=1/240)=>({format:LATTICE_FORMAT,dt,gravity:[0,-G,0],nodes,links});
const run=(net,ticks,each=()=>{})=>{for(let t=0;t<ticks;t++)each(net.advance(net.tick),t);};

test('what is lighter than water floats as Archimedes says, and what is held under pulls by what it lacks in weight',()=>{
  const r=.05, V=volume(r), basin={nx:6,nz:6,dx:.5,dz:.5,boundary:'reflecting',depth:Array(36).fill(1),bedElevation:Array(36).fill(.4)};
  // Three balls let go near the surface, and two held to the ground by a spring.
  const light=[.5,.2,.85], nodes=[...light.map((share,i)=>({mass:V*1000*share,position:[.7+.6*i,1.52,1.3]})),{mass:V*300,position:[1.1,.8,2.3]},{mass:V*300,position:[1.1,.5,2.3],pinned:true},{mass:V*1700,position:[1.9,.8,2.3]},{mass:V,position:[1.9,1.3,2.3],pinned:true}];
  const net=join(lattice(nodes,[{a:3,b:4,stiffness:500,rest:.3},{a:5,b:6,stiffness:500,rest:.5}]),basin,{volume:V,drag:.6},{origin:[0,.1,0]});
  run(net,6000);
  const {positions}=net.peek('lattice'), surface=1.5;
  light.forEach((share,i)=>{
    // A ball sunk by z has π z² (3r − z)/3 of it under water: what it weighs.
    let z=r;for(let k=0;k<60;k++)z-=(z*z*(3*r-z)/(4*r**3)-share)/((6*r*z-3*z*z)/(4*r**3));
    near(positions[3*i+1],surface+r-z,2e-6,'a ball of '+share+' of the weight of water floats at');
  });
  near(positions[10]-.5,.3+V*700*G/500,1e-6,'held under, it stretches its spring to');
  near(1.3-positions[16],.5+V*700*G/500,1e-6,'heavier, it hangs from its own by');
  // The ground bears what the water has lifted.
  const {links:[{passed}]}=net.report();near(passed.momentum[1]/net.time,-(total(nodes.filter(({pinned})=>!pinned).slice(0,3).map(({mass})=>mass))+2*V*1000)*G,.02,'on the ground, in newtons');
});

test('what weighs as water goes as the water goes: in a wave that swings in a basin, and round again',()=>{
  const nx=96, L=16, dx=L/nx, H=1, a=.01, k=Math.PI/L, rate=Math.sqrt(G*H)*k;
  const basin={nx,nz:3,dx,dz:1,boundary:'reflecting',depth:Array.from({length:3*nx},(_,i)=>H+a*Math.cos(k*((i%nx)+.5)*dx))};
  const net=join(lattice([.25,.5,.65].map(share=>({mass:1,position:[share*L,.5,1.5]}))),basin,{volume:1e-3},{pace:4});
  let apart=0, fast=0, far=0;
  run(net,Math.round(2*Math.PI/rate*60),()=>{
    const {velocities:v,positions:x}=net.peek('lattice'), {dischargeX,depth}=net.peek('water');
    for(let i=0;i<3;i++){const cell=nx+Math.floor(x[3*i]/dx), u=dischargeX[cell]/depth[cell];apart=Math.max(apart,Math.abs(v[3*i]-u));if(i===1){fast=Math.max(fast,Math.abs(v[3*i]));far=Math.max(far,x[3]-L/2);}}
  });
  // Half-way the water of such a wave goes at a √(g/H) at most.
  near(fast/(a*Math.sqrt(G/H)),1,.04,'the fastest it goes, over that of a long wave');
  ok(apart<.08*a*Math.sqrt(G/H),'and it is never far from the water around it: '+apart/(a*Math.sqrt(G/H)));
  near(far*rate/(2*a*Math.sqrt(G/H)),1,.04,'the furthest it goes, over that of the same wave');
  net.peek('lattice').positions.forEach((x,i)=>near(x,[.25*L,.5,1.5,.5*L,.5,1.5,.65*L,.5,1.5][i],far/8,'back where it was'));
});

test('a tethered float leans in a stream by what drags it over what lifts it, and the water loses what it gains',()=>{
  const V=volume(.05), m=300*V, U=.8, square=.9, basin={nx:32,nz:24,dx:1,dz:1,depth:Array(768).fill(2),dischargeX:Array(768).fill(2*U*.6),dischargeZ:Array(768).fill(2*U*.8)};
  const net=join(lattice([{mass:m,position:[16.5,1.2,12.5]},{mass:m,position:[16.5,.2,12.5],pinned:true}],[{a:0,b:1,stiffness:5000,rest:1,damping:2}],1/960),basin,{volume:V,resistance:square},{pace:16});
  const flow=()=>{const {dischargeX:X,dischargeZ:Z}=net.peek('water');return [1000*total(Array.from(X)),1000*total(Array.from(Z))];}, first=flow();
  run(net,9600);
  const {positions:x}=net.peek('lattice'), lean=[x[0]-x[3],x[1]-x[4],x[2]-x[5]], along=Math.hypot(lean[0],lean[2]);
  const {depth,dischargeX:X,dischargeZ:Z}=net.peek('water'), cell=Math.floor(x[2])*32+Math.floor(x[0]), speed=Math.hypot(X[cell],Z[cell])/depth[cell];
  near(along/lean[1],square*speed*speed/(V*700*G),.01,'it leans by');near(lean[2]/lean[0],8/6,.03,'the way the water goes');
  const last=flow(), {links:[{passed}],sides:[,water]}=net.report();
  [0,1].forEach(c=>near(last[c]-first[c],passed.momentum[2*c],1e-6*first[c],'what the water has lost'));ok(passed.momentum[0]<-1);
  ok(water.verified&&water.worstResidual.momentum.every(left=>left<1e-14*first[0]),JSON.stringify(water.worstResidual));
});

test('the account of the water closes with walls, slopes, dry ground and outlets, however many cells are pushed',()=>{
  const nx=40, nz=30, n=nx*nz, spacing=.16, columns=36, rows=26;
  const hills=share=>Array.from({length:n},(_,i)=>share*Math.sin((i%nx)/5)*Math.cos(Math.floor(i/nx)/4)), swell=i=>.12*Math.sin((i%nx)/3)*Math.sin(Math.floor(i/nx)/5);
  for(const [name,boundary,share,more] of [['level, round again','periodic',0],['level, walls','reflecting',0],['hills, round again','periodic',.3],['hills, walls','reflecting',.3],['islands','reflecting',.9,{allowDry:true}],['islands and outlets','reflecting',.9,{allowDry:true,outlets:[{side:'-x',index:9,crest:.1,coefficient:1},{side:'+z',index:30,crest:-.2,coefficient:.7}]}]]){
    const bedElevation=hills(share), basin={nx,nz,dx:spacing,dz:spacing,boundary,...(share?{bedElevation}:{}),...more,depth:Array.from({length:n},(_,i)=>Math.max(0,(more?.allowDry?.5:1)+swell(i)-bedElevation[i]))};
    const net=sheetLattice({dt:1/240,gravity:[0,-G,0],columns,rows,origin:[.3,.55,.3],spacing,mass:.02,stiffness:40,shear:20,damping:.05});
    const pair=join(net,basin,{volume:3e-5,drag:2},{pace:2}), all=()=>{const l=pair.peek('lattice'), w=pair.peek('water');return [0,2].map(c=>total(Array.from({length:columns*rows},(_,i)=>.02*l.velocities[3*i+c]))+1000*spacing*spacing*total(Array.from(c?w.dischargeZ:w.dischargeX)));}, first=all();
    let pushed=0;
    run(pair,60,(receipt,t)=>{if(t===0){const {dischargeX:X}=pair.peek('water');pushed=X.filter(v=>v!==0).length;}});
    ok(pushed>256,name+': '+pushed+' cells have been given something');
    const {sides:[,water]}=pair.report(), scale=1000*G*n*spacing/480;
    ok(water.verified&&water.worstResidual.momentum.every(left=>left<1e-12*scale),name+': '+JSON.stringify(water.worstResidual));
    if(boundary==='periodic'&&!share)all().forEach((v,c)=>near(v,first[c],1e-10*scale,name+': the two together keep all'));
    else ok(pair.peek('water').outside.some(v=>Math.abs(v)>.1),name+': walls and bed did push');
    if(more?.outlets)ok(water.measure.drained>0);
  }
});

test('the reach of a port accounts for its walls and its slopes, and takes more than 256 pushes',()=>{
  const cells=400, bed=Array.from({length:cells},(_,i)=>.2*Math.sin(i/30)), spec={format:LATTICE_FORMAT,dt:1/240,nodes:Array.from({length:390},(_,i)=>({mass:2,position:[i+5.5,0,0],velocity:[.5,0,0]})),links:[]};
  for(const [boundary,bedElevation] of [['periodic',bed],['reflecting',undefined],['reflecting',bed]]){
    const port=createCouplingPort({dt:1/240,quantity:{name:'streamwise momentum',unit:'kg·m/s'},
      sides:[springLatticeSide(spec,{axis:0}),shallowWaterSide({cellWidth:1,boundary,depth:Array.from({length:cells},(_,i)=>1.5+.1*Math.cos(i/20)),...(bedElevation?{bedElevation}:{})},{period:1/60})],law:nodeCellDrag({coefficient:400,scheme:'relaxed'})});
    for(let t=0;t<120;t++)port.advance(t);
    const {sides:[,water]}=port.report();
    ok(water.verified&&water.worstResidual<1e-6,boundary+': '+water.worstResidual);ok(Math.abs(water.measure.momentum)>10);
    const saved=JSON.parse(JSON.stringify(port.checkpoint())), again=createCouplingPort({dt:1/240,quantity:{name:'streamwise momentum',unit:'kg·m/s'},
      sides:[springLatticeSide(spec,{axis:0}),shallowWaterSide({cellWidth:1,boundary,depth:Array.from({length:cells},(_,i)=>1.5+.1*Math.cos(i/20)),...(bedElevation?{bedElevation}:{})},{period:1/60})],law:nodeCellDrag({coefficient:400,scheme:'relaxed'})},{checkpoint:saved});
    for(let t=120;t<140;t++){port.advance(t);again.advance(t);}
    deepEqual(JSON.parse(JSON.stringify(again.checkpoint())),JSON.parse(JSON.stringify(port.checkpoint())));
  }
});

test('no drag is too stiff, what is refused changes nothing, and what is kept goes on to the bit',()=>{
  const basin={nx:8,nz:8,dx:.5,dz:.5,boundary:'reflecting',allowDry:true,bedElevation:Array.from({length:64},(_,i)=>i%8<2?2:0),depth:Array.from({length:64},(_,i)=>i%8<2?0:1)};
  const spec=lattice([{mass:.1,position:[2.2,.5,2.2],velocity:[3,0,-2]},{mass:.1,position:[.3,.5,2.2],velocity:[0,0,1]},{mass:.1,position:[40,.5,2.2],velocity:[0,0,1]},{mass:.1,position:[3.2,-2,2.2],velocity:[0,0,1]}]);
  const law={volume:1e-4,drag:1e6,resistance:1e6}, net=join(spec,basin,law,{pace:2});
  run(net,30);
  const {velocities:v}=net.peek('lattice'), {dischargeX:X,depth}=net.peek('water');
  ok(Math.hypot(v[0]-X[4*8+4]/depth[4*8+4],v[2])<.05,'it goes with its cell: '+[v[0],v[2]]);
  // On dry ground, outside, or under it, water does nothing.
  for(const i of [1,2,3])near(v[3*i+2],1,1e-12,'node '+i);
  const saved=JSON.parse(JSON.stringify(net.checkpoint())), again=join(spec,basin,law,{pace:2,checkpoint:saved});
  run(net,20);run(again,20);equal(JSON.stringify(again.checkpoint()),JSON.stringify(net.checkpoint()));
  for(const [bad,why] of [[()=>basinSide(basin,{}),/options/],[()=>basinSide({...basin,snapshot:{}},{period:1/60}),/plain/],[()=>waterOnLattice({volume:-1}),/water options/],[()=>waterOnLattice({drag:[1,NaN]}),/water options/],[()=>waterOnLattice({tide:1}),/unknown/]])throws(bad,why);
  throws(()=>join(spec,basin,{volume:[1e-4]}).advance(0),/one value for each node/);
  const forged=structuredClone(saved);forged.sides[1].depth[20]=-1;throws(()=>join(spec,basin,law,{pace:2,checkpoint:forged}),RangeError);
});

test('in one World, a rope holds a buoy to the ground of a pool where a ball is moored, wherever the zero is',async()=>{
  const make=()=>createWorld({format:'this.world/1',scene:{version:'2',nodes:[{id:'crate',position:[2,3.2,2],primitive:{kind:'box',width:.1,height:.1,depth:.1}}]},simulation:{bodies:[{id:'crate',mode:'dynamic',shape:{kind:'box',halfExtents:[.1,.1,.1]},density:100}]}});
  const V=volume(.04), basin={nx:12,nz:12,dx:.4,dz:.4,boundary:'reflecting',depth:Array.from({length:144},(_,i)=>1+.05*Math.sin(i%12)),bedElevation:Array(144).fill(0)};
  // A rope of beads lighter than water, tied to a crate that hangs above the pool from a pin.
  const rope=ropeLattice({dt:1/480,gravity:[0,-G,0],segments:20,from:[2,4.3,2],direction:[0,-1,0],spacing:.1,mass:.02,stiffness:1500,damping:.4,pinned:[0]});
  const config={steps:8,basins:[{id:'pool',basin,origin:[0,1.4,0],every:4}],lattices:[{id:'rope',spec:rope,radius:.015,friction:.3,attach:[{node:10,body:'crate',point:[0,.1,0]}],water:{pool:{volume:V,drag:.2,resistance:.5}}}]};
  const world=await make(), other=await make(), host=createLatticeWorld(world,config), moved=createLatticeWorld(other,config);
  let lifted=0, apart=0, origin=[0,0,0];
  for(let t=0;t<56;t++){
    if(t===30)origin=[5,-1,3];
    const {lattices}=host.step();moved.step([],t===30?{origin}:{});
    lifted=Math.max(lifted,Math.abs(lattices.rope.water.pool[1]));
    host.peek('rope').positions.forEach((x,i)=>{apart=Math.max(apart,Math.abs(x-origin[i%3]-moved.peek('rope').positions[i]));});
  }
  ok(lifted>1e-3,'the pool lifts the end of the rope');ok(apart<1e-4,'wherever the zero is: '+apart);
  equal(host.basin('pool').depth.length,144);throws(()=>host.basin('rope'),/no basin/);
  ok(host.report().sides[1].worstResidual.momentum.every(left=>left<1e-9));
  for(const [bad,why] of [[{...config,basins:[{...config.basins[0],every:3}]},/whole share/],[{...config,lattices:[{...config.lattices[0],water:{sea:{}}}]},/unknown/],[{...config,lattices:[{...config.lattices[0],water:{}}]},/no lattice is in the water/],[{...config,basins:[{...config.basins[0],id:'rope'}]},/two of them|unknown/]])throws(()=>createLatticeWorld(other,bad),why);
});
