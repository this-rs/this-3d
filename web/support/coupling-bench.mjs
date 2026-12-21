// Cost of a lattice tick and of a port window, on this machine. Prints medians and peaks in microseconds;
// nothing here is asserted by a test.   node web/support/coupling-bench.mjs
import {createCouplingPort} from '../src/coupling-port.js';
import {nodeCellDrag,shallowWaterSide,springLatticeSide} from '../src/coupling-sides.js';
import {createSpringLattice,ropeLattice,sheetLattice} from '../src/spring-lattice.js';
import {MOMENTUM} from './coupling-fixture.mjs';

const figures=samples=>{
  const sorted=[...samples].sort((a,b)=>a-b);
  return {median:sorted[Math.floor(sorted.length/2)],p99:sorted[Math.floor(sorted.length*.99)],peak:sorted.at(-1)};
};
const micro=value=>Math.round(value*1000);
function time(step,ticks){
  const samples=[];
  for(let i=0;i<ticks;i++){const start=performance.now();step(i);samples.push(performance.now()-start);}
  return figures(samples);
}

console.log('lattice tick (velocity Verlet, two force passes), µs: median / p99 / peak — first 200 ticks, then the next 800');
for(const side of [8,16,32,64]){
  const spec=sheetLattice({dt:1/480,gravity:[0,-9.81,0],columns:side,rows:side,spacing:.05,along:[0,-1,0],mass:.01,stiffness:400,shear:150,damping:.2,breakStrain:.5,pinned:[0,side-1]});
  const lattice=createSpringLattice(spec), cold=time(()=>lattice.step(),200), warm=time(()=>lattice.step(),800);
  const start=performance.now();
  for(let i=0;i<50;i++)lattice.checkpoint();
  const saved=(performance.now()-start)/50;
  console.log('  sheet '+side+'×'+side+' ('+spec.nodes.length+' nodes, '+spec.links.length+' links): '+[cold,warm].map(f=>micro(f.median)+' / '+micro(f.p99)+' / '+micro(f.peak)).join('   then   ')+'   checkpoint '+micro(saved));
}

console.log('port window (one lattice step, one water step, relaxed drag), µs: median / p99 / peak — first 200 windows, then the next 800');
for(const [nodes,cells] of [[8,64],[64,256],[256,1024],[256,4096]]){
  const dt=1/240, cellWidth=.5;
  const rope=ropeLattice({dt,segments:nodes-1,from:[cellWidth/2,0,0],spacing:cellWidth*Math.min(1,cells/nodes),mass:2,stiffness:2000,damping:20});
  const net=springLatticeSide(rope,{id:'net'});
  const water=shallowWaterSide({cellWidth,depth:Array(cells).fill(2),discharge:Array(cells).fill(.6)},{period:dt});
  const port=createCouplingPort({dt,quantity:MOMENTUM,sides:[net,water],law:nodeCellDrag({coefficient:20,scheme:'relaxed'})});
  const cold=time(i=>port.advance(i),200), warm=time(i=>port.advance(200+i),800);
  console.log('  '+nodes+' nodes in '+cells+' cells: '+[cold,warm].map(f=>micro(f.median)+' / '+micro(f.p99)+' / '+micro(f.peak)).join('   then   '));
}
