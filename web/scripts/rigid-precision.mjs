// Cost and continuous-law errors of the two rigid solvers on the same host.
// Run with node web/scripts/rigid-precision.mjs while the machine is idle.
import {createWorld} from '@this-rs/3d/world';
import {free,G,stack,slope,incline,dot} from '../support/rigid-scenes.mjs';
import {machine} from '../support/machine.mjs';

const profiles=['standard','precision'];
async function measure(doc,solver,ticks,read) {
  doc.simulation.solver=solver;
  const w=await createWorld(doc,{journalLimit:0});
  try {
    for(let i=0;i<ticks;i++)w.step();
    return read(w);
  } finally {w.dispose();}
}

async function errors(solver) {
  const fall=await measure(free(-G),solver,60,w=>50-w.pose('probe').position[1]-G/2);
  const ramp=slope(.2),{along,angle}=incline(20);
  const slide=await measure(ramp,solver,60,w=>{
    const distance=dot(along,w.pose('block').position.map((x,i)=>x-ramp.scene.nodes[1].position[i]));
    return distance-G*(Math.sin(angle)-.2*Math.cos(angle))/2;
  });
  const [x,y,z]=await measure(stack(10),solver,600,w=>w.pose('cube9').position);
  return {fall:1000*fall,slide:1000*slide,settlement:1000*(6.75-y),drift:1000*Math.hypot(x,z)};
}

// Keep every cube awake. Sixteen columns on one slab share no contacts.
function columns(solver){
  const doc=stack(0);
  doc.simulation.solver=solver;
  for(let col=0;col<16;col++){
    const single=stack(6);
    for(let k=1;k<=6;k++){
      const node=single.scene.nodes[k], body=single.simulation.bodies[k];
      node.position[0]=col%4-1.5;
      node.position[2]=Math.floor(col/4)-1.5;
      node.id=body.id='column'+col+'-'+k;
      body.canSleep=false;
      doc.scene.nodes.push(node);
      doc.simulation.bodies.push(body);
    }
  }
  return doc;
}

const report={machine:machine(),errorMm:{},msPerTick:{}};
for (const solver of profiles) report.errorMm[solver]=await errors(solver);
const worlds=await Promise.all(profiles.map(solver=>createWorld(columns(solver),{journalLimit:0})));
const samples=[[],[]], block=30;
try {
  for(let i=0;i<40;i++)for(const p of (i%2?[1,0]:[0,1])) {
    const start=performance.now();
    for(let k=0;k<block;k++)worlds[p].step();
    if (i>=8) samples[p].push((performance.now()-start)/block);
  }
  for(const [p,solver] of profiles.entries()){
    const sorted=samples[p].sort((a,b)=>a-b);
    report.msPerTick[solver]={blocks:sorted.length,ticksPerBlock:block,p50:sorted[16],p95:sorted[30]};
  }
} finally {for(const w of worlds)w.dispose();}
console.log(JSON.stringify(report,null,2));
