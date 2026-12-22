import assert from 'node:assert/strict';
import test from 'node:test';
import {createSpringLattice,ropeLattice,sheetLattice,LATTICE_FORMAT,MAX_NODES} from '../src/spring-lattice.js';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
// Where every joule is: what the lattice holds, what left it, minus what was put in.
const account=lattice=>{const e=lattice.energy(), l=lattice.state().ledger;return e.kinetic+e.elastic+e.potential+l.dissipated+l.released-l.external-l.pins;};
// Independent oracle for the pieces: a breadth-first walk over the intact links, pieces numbered by lowest node.
function pieces(spec,intact){
  const next=spec.nodes.map(()=>[]);
  spec.links.forEach((link,l)=>{if(intact[l]){next[link.a].push(link.b);next[link.b].push(link.a);}});
  const label=spec.nodes.map(()=>-1);
  let count=0;
  for(let start=0;start<label.length;start++){
    if(label[start]>=0)continue;
    const queue=[start];label[start]=count;
    while(queue.length)for(const other of next[queue.shift()])if(label[other]<0){label[other]=count;queue.push(other);}
    count++;
  }
  return label;
}

// A chain held at both ends, started in its first longitudinal mode. The discrete chain has an exact solution:
// u_i(t) = A sin(pi i/(N+1)) cos(w t), with w = 2 sqrt(k/m) sin(pi/(2(N+1))).
function modeError(dt,integrator,N=8){
  const k=400, m=.5, a=.1, A=1e-3, w=2*Math.sqrt(k/m)*Math.sin(Math.PI/(2*(N+1)));
  const spec=ropeLattice({dt,integrator,segments:N+1,spacing:a,mass:m,stiffness:k,pinned:[0,N+1]});
  spec.nodes.forEach((node,i)=>{if(!node.pinned)node.position=[i*a+A*Math.sin(Math.PI*i/(N+1)),0,0];});
  const lattice=createSpringLattice(spec), steps=Math.round(1.3*2*Math.PI/w/dt), t=steps*dt;
  for(let s=0;s<steps;s++)lattice.step();
  const {positions,velocities}=lattice.state();
  let worst=0;
  for(let i=1;i<=N;i++){
    const shape=A*Math.sin(Math.PI*i/(N+1));
    worst=Math.max(worst,Math.hypot(positions[i][0]-i*a-shape*Math.cos(w*t),(velocities[i][0]+shape*w*Math.sin(w*t))/w)/A);
  }
  return worst;
}

test('a held chain follows its exact normal mode: second order with Verlet, first with Euler',()=>{
  const steps=[1/250,1/500,1/1000,1/2000];
  const verlet=steps.map(dt=>modeError(dt,'verlet')), euler=steps.map(dt=>modeError(dt,'euler'));
  for(let i=1;i<steps.length;i++){
    near(verlet[i-1]/verlet[i],4,.2,'Verlet error ratio when the step halves');
    near(euler[i-1]/euler[i],2,.2,'Euler error ratio when the step halves');
  }
  assert.ok(verlet[3]<1.2e-5&&verlet[0]<7e-4,'Verlet errors '+verlet);
  assert.ok(euler[3]>100*verlet[3],'at the same step Euler is far from Verlet: '+euler[3]+' against '+verlet[3]);
  // The mode is that of the discrete chain. Against a continuous string of the same length and wave speed, the
  // frequency is low by 1 - sin(x)/x, x = pi/(2(N+1)): the resolution the documentation publishes.
  for(const [N,gap] of [[8,5.07e-3],[16,1.42e-3],[32,3.78e-4]]){
    const x=Math.PI/(2*(N+1));
    near(1-Math.sin(x)/x,gap,gap*.01,'frequency gap to the string at N='+N);
  }
});

test('a hanging rope and a hanging cloth settle on their own weight',()=>{
  const N=6, m=.2, k=500, rest=.1, g=9.81;
  const rope=createSpringLattice(ropeLattice({dt:1/240,gravity:[0,-g,0],segments:N,direction:[0,-1,0],spacing:rest,mass:m,stiffness:k,damping:8,pinned:[0]}));
  const start=account(rope);
  for(let i=0;i<240*12;i++)rope.step();
  // Link j, counted from the top, carries the N-j+1 nodes below it.
  let y=0;
  const {positions,ledger}=rope.state();
  for(let j=1;j<=N;j++){y-=rest+(N-j+1)*m*g/k;near(positions[j][1],y,1e-7,'rope node '+j);}
  const pull=rope.reaction(0);
  near(pull[1],(N+1)*m*g,5e-5,'the pin carries the whole rope');
  near(pull[0],0,1e-12);near(pull[2],0,1e-12);
  assert.ok(ledger.dissipated>.3,'settling dissipated '+ledger.dissipated+' J');
  // The damper ledger is first order in the step: at 1/240 s it closes to a part in a thousand of what it counts.
  near(account(rope),start,1e-3*ledger.dissipated,'energy account of the rope');
  assert.deepEqual(rope.reaction(3),[0,0,0],'a free node has no reaction');

  const spec=sheetLattice({dt:1/480,gravity:[0,-g,0],columns:9,rows:9,spacing:.1,along:[0,-1,0],mass:.02,stiffness:800,shear:300,damping:.6,pinned:[0,8]});
  const cloth=createSpringLattice(spec), before=account(cloth);
  for(let i=0;i<480*30;i++)cloth.step();
  const left=cloth.reaction(0), right=cloth.reaction(8), weight=81*.02*g;
  // Link dampers barely slow a swing that stretches nothing: after 30 s the load still breathes by a part in 10⁵.
  near(left[1]+right[1],weight,5e-4,'the two pins carry the cloth');
  near(left[1],right[1],1e-7,'equal shares');
  near(left[0],-right[0],1e-7,'opposite inward pulls');
  assert.ok(left[0]<-1,'the left pin is pulled inward: '+left[0]);
  assert.ok(cloth.energy().kinetic<1e-8,'the cloth is at rest');
  assert.ok(cloth.state().intact.every(Boolean)&&new Set(cloth.components()).size===1);
  near(account(cloth),before,1e-3*cloth.state().ledger.dissipated,'energy account of the cloth');
});

test('momentum: nothing is made inside the lattice, and what pins and gravity give is counted',()=>{
  // A free sheet thrown and spun, stretched from the start: no pin, no gravity.
  const free=sheetLattice({dt:1/1000,columns:5,rows:4,spacing:.1,mass:.05,stiffness:600,shear:200,damping:.4});
  let seed=7;
  const random=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648-.5;};
  free.nodes.forEach(node=>{node.velocity=[2*random(),2*random(),2*random()];node.position=node.position.map(value=>value+.02*random());});
  free.links.forEach(link=>{link.rest=.1*(link.stiffness===600?1:Math.SQRT2);});
  const sheet=createSpringLattice(free), start=sheet.momentum();
  for(let i=0;i<3000;i++)sheet.step();
  const end=sheet.momentum();
  for(let k=0;k<3;k++){
    near(end.linear[k],start.linear[k],1e-13,'linear momentum '+k);
    near(end.angular[k],start.angular[k],1e-13,'angular momentum '+k);
  }
  assert.deepEqual(sheet.state().ledger.impulse,[0,0,0]);
  assert.ok(sheet.state().ledger.dissipated>.01,'the dampers worked');

  // The same sheet under gravity, hung by two pins and pushed by a force: the free nodes gain exactly
  // what the force, gravity and the pins give them.
  const hung=sheetLattice({dt:1/1000,gravity:[0,-9.81,0],columns:5,rows:4,spacing:.1,along:[0,-1,0],mass:.05,stiffness:600,shear:200,damping:.4,pinned:[0,4]});
  const lattice=createSpringLattice(hung), force=[.3,0,.2];
  for(let i=0;i<2000;i++)lattice.step({forces:[{node:17,force}]});
  const {ledger}=lattice.state(), momentum=lattice.momentum().linear, time=2000/1000;
  for(let k=0;k<3;k++)near(momentum[k],ledger.impulse[k]+force[k]*time,1e-12,'momentum '+k+' of the hung sheet');
  // Gravity alone would have given 18 free nodes -0.05*9.81*2 each; the pins gave the rest.
  const pins=ledger.impulse[1]+18*.05*9.81*time;
  assert.ok(pins>15,'the pins held the sheet up: '+pins+' N·s');
});

test('a link breaks at its threshold and not before: slow pull, and sudden load',()=>{
  // Slow pull between two pins. The threshold stretch is 0.02 m; the pin moves 0.15 mm a tick.
  const k=800, rest=.25, strain=.08, move=1.5e-4;
  const pulled=createSpringLattice({format:LATTICE_FORMAT,dt:1/240,nodes:[{mass:1,position:[0,0,0],pinned:true},{mass:1,position:[rest,0,0],pinned:true}],
    links:[{a:0,b:1,stiffness:k,breakStrain:strain}]});
  let brokeAt=null, last=0;
  for(let i=1;i<=200&&brokeAt===null;i++){
    last=pulled.reaction(1)[0];
    if(pulled.step({pins:[{node:1,position:[rest+i*move,0,0]}]}).broken.length)brokeAt=i;
  }
  assert.equal(brokeAt,Math.floor(strain*rest/move)+1,'the first tick whose stretch exceeds the threshold');
  near(last,k*(brokeAt-1)*move,1e-9,'force the pin held on the last intact tick');
  assert.ok(last<k*strain*rest&&k*brokeAt*move>k*strain*rest,'the breaking force '+k*strain*rest+' N lies between the last two ticks');
  const {ledger,intact}=pulled.state();
  assert.deepEqual(intact,[false]);
  near(ledger.released,.5*k*(brokeAt*move)**2,1e-12,'energy the link held when it broke');
  near(ledger.pins,ledger.released,1e-12,'all of it was the work of the pin');
  assert.deepEqual(pulled.reaction(1),[0,0,0]);
  assert.deepEqual(pulled.step({pins:[{node:1,position:[rest,0,0]}]}).broken,[],'a broken link does not heal or break twice');
  assert.deepEqual(pulled.components(),[0,1]);

  // Sudden load: a mass let go under gravity on an unstretched link swings to twice its static stretch, m g / k.
  const drop=breakStrain=>{
    const lattice=createSpringLattice({format:LATTICE_FORMAT,dt:1/2000,gravity:[0,-9.81,0],
      nodes:[{mass:1,position:[0,0,0],pinned:true},{mass:1,position:[0,-.5,0]}],links:[{a:0,b:1,stiffness:1000,...(breakStrain?{breakStrain}:{})}]});
    let most=0, at=null;
    for(let i=1;i<=4000&&at===null;i++){
      if(lattice.step().broken.length)at=i;
      else most=Math.max(most,(-lattice.state().positions[1][1]-.5)/.5);
    }
    return {most,at,lattice};
  };
  const still=9.81/1000/.5;
  near(drop().most,2*still,1e-6*still,'peak strain of the sudden load');
  assert.equal(drop(2.01*still).at,null,'a threshold just above the peak holds');
  const broke=drop(1.99*still);
  assert.ok(broke.at>150&&broke.at<200,'a threshold just below the peak breaks near the bottom of the swing: tick '+broke.at);
  assert.ok(drop(1.5*still).at<broke.at,'a lower threshold breaks sooner');
  // Squeezing never breaks a link.
  const squeezed=createSpringLattice({format:LATTICE_FORMAT,dt:1/240,nodes:[{mass:1,position:[0,0,0],pinned:true},{mass:1,position:[1,0,0],pinned:true}],
    links:[{a:0,b:1,stiffness:10,breakStrain:.01}]});
  assert.deepEqual(squeezed.step({pins:[{node:1,position:[.2,0,0]}]}).broken,[]);
});

test('a sheet torn in two: the cut, the pieces and what each carries away',()=>{
  const tear=(speed,dt=1/1000)=>{
    const spec=sheetLattice({dt,columns:6,rows:4,spacing:.1,mass:.05,stiffness:600,shear:200,breakStrain:.25});
    spec.nodes.forEach((node,i)=>{node.velocity=[i%6<3?-speed:speed,0,0];});
    const lattice=createSpringLattice(spec), start=account(lattice), broken=[];
    let lastBreak=0;
    for(let i=1;i<=1500;i++){
      const result=lattice.step();
      if(result.broken.length){broken.push(...result.broken);lastBreak=i;}
      assert.deepEqual(lattice.components(),pieces(spec,lattice.state().intact),'pieces at tick '+i);
    }
    return {spec,lattice,start,broken,lastBreak};
  };
  // Slow halves: the sheet stretches, holds and comes back.
  const held=tear(1);
  assert.deepEqual(held.broken,[]);
  assert.equal(new Set(held.lattice.components()).size,1);
  // Fast halves: exactly the links that cross the middle break, and nothing else.
  const {spec,lattice,start,broken,lastBreak}=tear(3);
  const crossing=spec.links.map((link,l)=>(link.a%6<3)!==(link.b%6<3)?l:-1).filter(l=>l>=0);
  assert.equal(crossing.length,10,'four structural links and six diagonals cross the cut');
  assert.deepEqual([...broken].sort((a,b)=>a-b),crossing);
  assert.equal(new Set(broken).size,broken.length,'no link broke twice');
  assert.ok(lastBreak<30,'the tear is over by tick '+lastBreak);
  const labels=lattice.components();
  assert.deepEqual(labels,spec.nodes.map((_,i)=>i%6<3?0:1),'two pieces: the left half and the right half');
  // The two halves carry equal and opposite momentum, less than they started with: the links slowed them.
  const {positions,velocities,ledger}=lattice.state(), carried=[0,0], spin=[0,0];
  spec.nodes.forEach((node,i)=>{carried[labels[i]]+=node.mass*velocities[i][0];spin[labels[i]]+=node.mass*(positions[i][2]*velocities[i][0]-positions[i][0]*velocities[i][2]);});
  near(carried[0]+carried[1],0,1e-13,'total momentum');
  assert.ok(carried[1]>1.2&&carried[1]<12*.05*3,'the right half leaves with '+carried[1]+' kg·m/s of its 1.8');
  near(lattice.momentum().angular[1],0,1e-12,'total angular momentum');
  // Energy: what the links held when they broke is gone from the model, and counted.
  assert.ok(ledger.released>1&&ledger.released<5.4,'released '+ledger.released+' J of the 5.4 J the halves started with');
  near(account(lattice),start,.002*5.4,'energy account at 1 ms');
  const fine=tear(3,1/4000);
  near(account(fine.lattice),fine.start,.002*5.4/10,'the remainder shrinks with the step');
  assert.deepEqual([...fine.broken].sort((a,b)=>a-b),crossing,'the same cut at a quarter of the step');
});

test('every joule is accounted for across forces, moving pins, damping and rupture',()=>{
  const run=dt=>{
    const spec=sheetLattice({dt,gravity:[0,-9.81,0],columns:6,rows:5,spacing:.1,along:[0,-1,0],mass:.04,stiffness:900,shear:300,damping:.5,breakStrain:.3,pinned:[0,5]});
    const lattice=createSpringLattice(spec), start=account(lattice), ticks=Math.round(1.6/dt);
    let broken=0;
    for(let i=1;i<=ticks;i++){
      const t=i*dt;
      // The right pin is carried away and up; a gust pushes the bottom row.
      const pins=[{node:5,position:[.5+.5*Math.min(t,1),.1*Math.sin(3*Math.min(t,1)),0]}];
      const forces=[25,26,27,28,29].map(node=>({node,force:[0,0,1.5*Math.sin(5*t)]}));
      broken+=lattice.step({pins,forces}).broken.length;
    }
    const {ledger}=lattice.state();
    return {remainder:account(lattice)-start,ledger,broken,energy:lattice.energy()};
  };
  const coarse=run(1/500), fine=run(1/2000);
  for(const {ledger,broken} of [coarse,fine]){
    assert.ok(broken>=3,'the pull tore '+broken+' links');
    assert.ok(ledger.pins>.5&&ledger.released>.2&&ledger.dissipated>.05&&Math.abs(ledger.external)>1e-3,'each ledger moved: '+JSON.stringify(ledger));
  }
  const scale=coarse.ledger.pins+coarse.ledger.released+coarse.ledger.dissipated;
  assert.ok(Math.abs(coarse.remainder)<.01*scale,'remainder '+coarse.remainder+' J of '+scale+' J at 2 ms');
  assert.ok(Math.abs(fine.remainder)<.0025*scale,'remainder '+fine.remainder+' J at 0.5 ms');
});

test('a checkpoint resumes bit for bit, in place and afresh; a foreign or damaged one changes nothing',()=>{
  const spec=sheetLattice({dt:1/500,gravity:[0,-9.81,0],columns:6,rows:5,spacing:.1,along:[0,-1,0],mass:.04,stiffness:900,shear:300,damping:.5,breakStrain:.3,pinned:[0,5]});
  const input=i=>({pins:[{node:5,position:[.5+.5*Math.min(i/500,1),0,0]}],forces:[{node:29,force:[0,0,Math.sin(i/40)]}]});
  const whole=createSpringLattice(spec), brokenWhole=[];
  let saved=null;
  for(let i=1;i<=700;i++){
    brokenWhole.push(whole.step(input(i)).broken);
    if(i===150)saved=JSON.parse(JSON.stringify(whole.checkpoint()));
  }
  assert.ok(brokenWhole.slice(0,150).some(list=>list.length)&&brokenWhole.slice(150).some(list=>list.length),'links broke before and after the checkpoint');
  const resumed=createSpringLattice(spec,{checkpoint:saved});
  assert.equal(resumed.tick,150);
  for(let i=151;i<=700;i++)assert.deepEqual(resumed.step(input(i)).broken,brokenWhole[i-1],'rupture at tick '+i);
  assert.deepEqual(resumed.state(),whole.state());
  assert.deepEqual(resumed.checkpoint(),whole.checkpoint());
  assert.deepEqual(resumed.reaction(0),whole.reaction(0));
  // In place: the lattice that ran to the end goes back and runs again.
  whole.restore(saved);
  for(let i=151;i<=700;i++)whole.step(input(i));
  assert.deepEqual(whole.state(),resumed.state());

  const other=createSpringLattice({...spec,dt:1/250});
  assert.throws(()=>other.restore(saved),/another lattice/);
  const reference=resumed.checkpoint();
  const damaged=[
    {...saved,format:'this.spring-lattice/0'},{...saved,producer:'someone else'},{...saved,tick:-1},{...saved,positions:saved.positions.slice(1)},
    {...saved,velocities:saved.velocities.map((value,i)=>i===7?NaN:value)},{...saved,intact:saved.intact.map(()=>1)},
    {...saved,ledger:{...saved.ledger,impulse:[0,0]}},{...saved,ledger:{...saved.ledger,released:'much'}},{...saved,extra:1},
    {...saved,velocities:saved.velocities.map((value,i)=>i===0?1:value)},
  ];
  for(const bad of damaged){
    assert.throws(()=>resumed.restore(bad),/RangeError|TypeError|spring lattice|checkpoint/i);
    assert.throws(()=>createSpringLattice(spec,{checkpoint:bad}));
  }
  assert.deepEqual(resumed.checkpoint(),reference,'refused checkpoints left the lattice as it was');
  // A checkpoint of another build is refused unless the caller asks for the migration by name; it is then
  // read as data and stamped with this build. Its continuation is not promised to be the original one.
  const elsewhere={...saved,producer:'this-3d.web-checkpoint-producer/1:sha256:'+'a'.repeat(64)};
  assert.throws(()=>createSpringLattice(spec,{checkpoint:elsewhere}),/producer does not match this build/);
  assert.throws(()=>createSpringLattice(spec,{checkpoint:elsewhere,checkpointMigration:'yes'}),/Invalid checkpoint migration mode/);
  const migrated=createSpringLattice(spec,{checkpoint:elsewhere,checkpointMigration:'accept-physics-change'});
  assert.deepEqual(migrated.checkpoint(),saved);
  assert.throws(()=>createSpringLattice(spec,{checkpoint:{...elsewhere,stateCodec:'this-3d.numeric-state/1:other'},checkpointMigration:'accept-physics-change'}),/Unsupported checkpoint producer migration/);
});

test('admission is bounded and a refused step changes nothing',()=>{
  const good=ropeLattice({dt:1/240,segments:3,spacing:.1,mass:.1,stiffness:100,pinned:[0]});
  const bad=[
    {...good,format:'this.spring-lattice/2'},{...good,dt:0},{...good,dt:.2},{...good,gravity:[0,1]},{...good,integrator:'rk4'},{...good,nodes:[]},{...good,extra:true},
    {...good,nodes:[...good.nodes,{mass:0,position:[9,0,0]}]},{...good,nodes:[...good.nodes,{mass:1,position:[9,0,Infinity]}]},{...good,nodes:[...good.nodes,{mass:1,position:[9,0,0],colour:'red'}]},
    {...good,links:[...good.links,{a:0,b:1,stiffness:1}]},{...good,links:[...good.links,{a:1,b:0,stiffness:1}]},{...good,links:[{a:0,b:0,stiffness:1}]},{...good,links:[{a:0,b:9,stiffness:1}]},
    {...good,links:[{a:0,b:1,stiffness:-1}]},{...good,links:[{a:0,b:1,stiffness:1,breakStrain:0}]},{...good,links:[{a:0,b:1,stiffness:1,rest:0}]},
    {...good,nodes:Array.from({length:MAX_NODES+1},(_,i)=>({mass:1,position:[i,0,0]})),links:[]},
  ];
  for(const spec of bad)assert.throws(()=>createSpringLattice(spec),RangeError);
  assert.throws(()=>ropeLattice({dt:1/240,segments:0,spacing:.1,mass:1,stiffness:1}),RangeError);
  assert.throws(()=>sheetLattice({dt:1/240,columns:100,rows:100,spacing:.1,mass:1,stiffness:1}),RangeError);
  assert.throws(()=>createSpringLattice(good,{snapshot:{}}),RangeError);

  const lattice=createSpringLattice({...good,gravity:[0,-9.81,0]});
  lattice.step();
  const before=lattice.checkpoint();
  const refused=[
    {forces:[{node:0,force:[1,0,0]}]},{forces:[{node:1,force:[1,0,0]},{node:1,force:[1,0,0]}]},{forces:[{node:1,force:[1,NaN,0]}]},{forces:[{node:7,force:[1,0,0]}]},
    {pins:[{node:1,position:[0,0,0]}]},{pins:[{node:0,position:[0,0]}]},{pins:[{node:0,position:[0,0,0]},{node:0,position:[0,0,0]}]},{wind:[1,0,0]},
    {forces:[{node:1,force:[1,0,0]},{node:2,force:[1,0,0],extra:1}]},
  ];
  for(const input of refused)assert.throws(()=>lattice.step(input),RangeError);
  assert.deepEqual(lattice.checkpoint(),before,'a refused step published nothing');
  assert.throws(()=>lattice.reaction(9),RangeError);
  lattice.dispose();
  for(const call of [()=>lattice.step(),()=>lattice.state(),()=>lattice.energy(),()=>lattice.momentum(),()=>lattice.components(),()=>lattice.checkpoint(),()=>lattice.reaction(0)])
    assert.throws(call,/disposed/);
});

test('the announced stability bound is where the lattice stops being stable, and a lattice that leaves its bounds is refused whole',()=>{
  // One mass on one link: w = sqrt(k/m). Velocity Verlet is stable for w dt < 2.
  const swing=product=>{
    const k=900, m=1, dt=product/Math.sqrt(k/m);
    const lattice=createSpringLattice({format:LATTICE_FORMAT,dt,nodes:[{mass:1,position:[0,0,0],pinned:true},{mass:m,position:[1.01,0,0]}],links:[{a:0,b:1,stiffness:k,rest:1}]});
    let most=0, refusedAt=null, before=null;
    for(let i=1;i<=4000&&refusedAt===null;i++){
      before=lattice.checkpoint();
      try{lattice.step();}catch(error){assert.match(error.message,/left its bounds/);assert.ok(error instanceof RangeError);refusedAt=i;}
      most=Math.max(most,Math.abs(lattice.state().positions[1][0]-1));
    }
    return {most,refusedAt,lattice,before};
  };
  const stable=swing(1.9);
  assert.equal(stable.refusedAt,null);
  assert.ok(stable.most<.04,'at w dt = 1.9 the swing stays within '+stable.most+' m of rest for 4000 ticks');
  const unstable=swing(2.1);
  assert.ok(unstable.refusedAt>20&&unstable.refusedAt<400,'at w dt = 2.1 the swing grows until the step is refused, at tick '+unstable.refusedAt);
  assert.ok(unstable.most>1e4&&unstable.most<=1e6,'it had reached '+unstable.most+' m');
  // The refused step published nothing, and is refused again.
  assert.deepEqual(unstable.lattice.checkpoint(),unstable.before);
  assert.throws(()=>unstable.lattice.step(),/left its bounds/);
  assert.deepEqual(unstable.lattice.checkpoint(),unstable.before);
  // A force too great for the bounds is refused the same way, moved pins included.
  const pushed=createSpringLattice(ropeLattice({dt:1/60,segments:2,spacing:.1,mass:1e-6,stiffness:10,pinned:[0]}));
  const start=pushed.checkpoint();
  assert.throws(()=>pushed.step({forces:[{node:2,force:[1e6,0,0]}],pins:[{node:0,position:[.01,0,0]}]}),/left its bounds/);
  assert.deepEqual(pushed.checkpoint(),start);
});
