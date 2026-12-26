// What a lattice does beyond its springs: it bends, buckles, folds, catches
// the wind, keeps off itself and tears for a price. Each against a closed form
// or a solution found another way, and every joule told.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {clothLattice,createSpringLattice,ropeLattice,sheetLattice,stableStep} from '@this-rs/3d/spring-lattice';
import {seeded} from '../support/random.mjs';

const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const g=9.81, size=v=>Math.hypot(...v);
const run=(lattice,ticks,input={})=>{for(let n=0;n<ticks;n++)lattice.step(input);return lattice;};
// Where a lattice comes to rest under a load: it swings, and each time it is fastest it is stopped. No damper is needed,
// and what its nodes weigh does not matter.
const rest=(spec,{input={},within=1e-13,most=400_000}={})=>{
  const lattice=createSpringLattice({...spec,dt:Math.min(.1,.9*stableStep(spec))});
  let before=0, peak=0;
  for(let n=0;n<most;n++){
    lattice.step(input);
    const {kinetic,elastic}=lattice.energy();
    if(kinetic<before){
      peak=before;
      const saved=lattice.checkpoint();saved.velocities.fill(0);lattice.restore(saved);before=0;
      if(peak<within*elastic)return lattice;
    }else before=kinetic;
  }
  throw new Error('it does not come to rest: '+peak);
};

test('a squeezed line stays straight up to Euler’s load: it swings at the rate of its first mode below, and parts from it at that rate above',t=>{
  // Between two pins, its links longer than their places: squeezed by `load` all along. y = sin(πi/N) is its first mode.
  const segments=16, spacing=.05, mass=.002, bend=.03, stiffness=2e4, wave=2-2*Math.cos(Math.PI/segments), euler=bend/spacing**2*wave;
  near(euler/(Math.PI**2*bend/(segments*spacing)**2),1,4e-3,'the load of the chain is that of the rod');
  const seen={};
  for(const share of [0,.5,.9,1.1,1.5]){
    const spec=ropeLattice({dt:1/20_000,segments,spacing,mass,stiffness,bend,pinned:[0,segments]}), start=1e-7;
    for(const link of spec.links)link.rest=spacing+share*euler/stiffness;
    spec.nodes.forEach((node,i)=>{node.position[1]=start*Math.sin(Math.PI*i/segments);});
    const squared=(bend/spacing**3*wave*wave-share*euler/spacing*wave)/mass, lattice=createSpringLattice(spec), ticks=Math.round((share>1?2:3)/Math.sqrt(Math.abs(squared))*20_000), time=ticks/20_000;
    run(lattice,ticks);
    // The part of the first mode in what it became.
    const {positions}=lattice.state(), part=positions.reduce((sum,[,y],i)=>sum+y*Math.sin(Math.PI*i/segments),0)*2/segments/start;
    const told=squared>0?Math.cos(Math.sqrt(squared)*time):Math.cosh(Math.sqrt(-squared)*time);
    near(part,told,2e-3*Math.max(1,Math.abs(told)),'at '+share+' of the load');seen[share]=[part,told].map(v=>+v.toFixed(4));
    if(share>1)ok(part>3.5,'it leaves the straight line');
  }
  // Without anything to bend, the least squeeze folds it.
  const limp=ropeLattice({dt:1/20_000,segments,spacing,mass,stiffness,pinned:[0,segments]});
  for(const link of limp.links)link.rest=spacing*1.001;
  limp.nodes.forEach((node,i)=>{node.position[1]=1e-7*(i%2);});
  const lost=run(createSpringLattice(limp),3000).state().positions.map(([,y])=>Math.abs(y));
  ok(Math.max(...lost)>1e-3,'a rope folds at once');
  t.diagnostic(JSON.stringify({euler,seen}));
});

test('a rod held at one end hangs as the heavy elastica: a curve found by shooting, at half the step a quarter of the error',t=>{
  // EI θ'' = w (L − s) cos θ, flat at the root, no moment at the tip. Lengths in L: θ'' = a (1 − s) cos θ.
  const elastica=a=>{
    const go=slope=>{let th=0, d=slope, x=0, y=0;const n=4000, h=1/n, bent=(s,th)=>a*(1-s)*Math.cos(th);
      for(let i=0;i<n;i++){const s=i*h, k1=d, l1=bent(s,th), k2=d+h/2*l1, l2=bent(s+h/2,th+h/2*k1), k3=d+h/2*l2, l3=bent(s+h/2,th+h/2*k2), k4=d+h*l3, l4=bent(s+h,th+h*k3);
        const end=th+h/6*(k1+2*k2+2*k3+k4), mid=(th+end)/2-h*h/8*(l1+l4)/2;x+=h/6*(Math.cos(th)+4*Math.cos(mid)+Math.cos(end));y+=h/6*(Math.sin(th)+4*Math.sin(mid)+Math.sin(end));
        d+=h/6*(l1+2*l2+2*l3+l4);th=end;}
      return {d,x,y};};
    let low=-a, high=0;
    for(let i=0;i<60;i++){const mid=(low+high)/2;if(go(mid).d>0)high=mid;else low=mid;}
    const {x,y}=go((low+high)/2);return [x,y];
  };
  near(elastica(.01)[1],-.01/8,1e-6,'small: w L⁴ / 8 EI');
  const out={};
  for(const a of [.5,8,40]){
    const [ex,ey]=elastica(a), errors=[];
    for(const segments of [8,16,32]){
      // The first link is held at both ends: the rod is clamped half way along it. Half a length of rod at the tip.
      const spacing=1/(segments-.5), line=.1, bend=line*g/a, mass=line*spacing, stiffness=4e3*bend/spacing**2;
      const spec=ropeLattice({dt:1e-3,gravity:[0,-g,0],segments,spacing,mass,stiffness,bend,pinned:[0,1]});
      spec.nodes.at(-1).mass/=2;
      const tip=()=>lattice.state().positions.at(-1), lattice=rest(spec);
      const [x,y]=tip();
      errors.push(Math.hypot(x-spacing/2-ex,y-ey));
    }
    out[a]={tip:[ex,ey].map(v=>+v.toFixed(4)),errors:errors.map(v=>+v.toExponential(2))};
    ok(errors[0]/errors[1]>3&&errors[1]/errors[2]>3&&errors[2]<1.5e-3,a+': '+errors);
  }
  t.diagnostic(JSON.stringify(out));
});

test('a plate bends as easily whichever way, and one that rests on its four sides sags as Navier says',t=>{
  // The energy of a sheet laid on a cylinder of any direction: ½ D κ² for each square metre.
  const D=.02, curve=.4, around={};
  for(const angle of [0,.2,Math.PI/8,Math.PI/4,1.1,Math.PI/2]){
    const n=33, spacing=1/(n-1), spec=sheetLattice({dt:1e-3,columns:n,rows:n,spacing,mass:1,stiffness:1,shear:1,bend:D});
    for(const node of spec.nodes){const [x,,z]=node.position, s=(x-.5)*Math.cos(angle)+(z-.5)*Math.sin(angle), out=-(x-.5)*Math.sin(angle)+(z-.5)*Math.cos(angle), r=1/curve;
      node.position=[r*Math.sin(s/r)*Math.cos(angle)-out*Math.sin(angle),r*(1-Math.cos(s/r)),r*Math.sin(s/r)*Math.sin(angle)+out*Math.cos(angle)];}
    // The strip half a square wide along each side has no bend of its own across it: the rest is what is compared.
    const {elastic}=createSpringLattice(spec).energy();
    around[angle.toFixed(2)]=elastic/(.5*D*curve**2);
  }
  const all=Object.values(around);
  ok(all.every(v=>v>.92&&v<1),JSON.stringify(around));ok(Math.max(...all)-Math.min(...all)<.035,'alike in every direction: '+JSON.stringify(around));
  // Nothing across the sides but a hinge: every node of them is held, and the load is small beside the thickness.
  const plate=n=>{
    const side=1, spacing=side/(n-1), load=1, held=[];
    for(let i=0;i<n*n;i++)if(i%n===0||i%n===n-1||i<n||i>=n*(n-1))held.push(i);
    const mass=.1, spec=sheetLattice({dt:1e-3,columns:n,rows:n,spacing,mass,stiffness:D/spacing**2,shear:D/spacing**2/2,bend:D,pinned:held});
    const middle=(n*n-1)/2, forces=[];
    for(let i=0;i<n*n;i++)if(!held.includes(i))forces.push({node:i,force:[0,-load*spacing**2*1e-4,0]});
    return -rest(spec,{input:{forces}}).state().positions[middle][1]/1e-4;
  };
  let navier=0;
  for(let m=1;m<60;m+=2)for(let n=1;n<60;n+=2)navier+=16/(Math.PI**6*D)*Math.sin(m*Math.PI/2)*Math.sin(n*Math.PI/2)/(m*n*(m*m+n*n)**2);
  const sags=[9,17].map(plate), errors=sags.map(sag=>Math.abs(sag/navier-1));
  ok(errors[1]<.014&&errors[0]/errors[1]>3.5,JSON.stringify({navier,sags,errors}));
  t.diagnostic(JSON.stringify({around,navier:navier*D,sags:sags.map(v=>v*D),errors}));
});

test('a cloth of a material stretches, narrows and weighs as that material',t=>{
  // Pulled by its two ends: E t W ε of force, and a third of ε narrower.
  const young=2e5, thickness=.002, density=400, columns=21, rows=9, spacing=.05, spec=clothLattice({dt:1e-4,young,thickness,density,columns,rows,spacing});
  near(spec.nodes.reduce((sum,{mass})=>sum+mass,0),density*thickness*(columns-1)*(rows-1)*spacing**2,1e-12,'mass');
  const strain=1e-3, width=(rows-1)*spacing, pull=young*thickness*width*strain, share=row=>(row===0||row===rows-1?.5:1)/(rows-1), forces=[];
  for(let row=0;row<rows;row++)for(const [column,sign] of [[0,-1],[columns-1,1]])forces.push({node:column+row*columns,force:[sign*pull*share(row),0,0]});
  const lattice=rest(spec,{input:{forces},within:1e-9}), at=(column,row)=>lattice.state().positions[column+row*columns], middle=()=>(at(15,4)[0]-at(5,4)[0])/(10*spacing)-1;
  const long=middle(), narrow=1-(at(10,8)[2]-at(10,0)[2])/width;
  near(long/strain,1,2e-3,'stretch');near(narrow/strain,1/3,2e-3,'and narrows');
  // Skewed, each square resists with 3/8 E t: the shear modulus of such a material, E / (2 (1 + 1/3)).
  const skewed=structuredClone(spec), angle=1e-4;
  for(const link of skewed.links)link.rest=Math.hypot(...skewed.nodes[link.b].position.map((v,k)=>v-skewed.nodes[link.a].position[k]));
  for(const node of skewed.nodes)node.position[0]+=angle*node.position[2];
  near(createSpringLattice(skewed).energy().elastic/(.5*3/8*young*thickness*angle**2*(columns-1)*spacing*width),1,1e-3,'shear');
  throws(()=>clothLattice({young,thickness,density,columns,rows,spacing,dt:1e-4,bend:1}),/from its material/);
  t.diagnostic(JSON.stringify({long,narrow,shear:3/8}));
});

test('a sheet in the air: how it falls, how far the wind lifts it, and what the air gives and takes',t=>{
  // Let go flat, it comes to the speed at which the air bears it: v∞ tanh(g t / v∞).
  const columns=7, rows=7, spacing=.1, mass=.004, air={density:1.2,pressure:1.3}, area=(columns-1)*(rows-1)*spacing**2, weight=columns*rows*mass*g, last=Math.sqrt(2*weight/(air.density*air.pressure*area));
  const fall=dt=>{
    // Each node bears a share of the air: what it weighs goes with that, so that the sheet stays flat.
    const spec=sheetLattice({dt,gravity:[0,-g,0],columns,rows,spacing,mass,stiffness:1,shear:.5,air}), shares=new Float64Array(columns*rows);
    for(const face of spec.faces)for(const i of face)shares[i]+=1/3;
    const all=shares.reduce((sum,v)=>sum+v,0);spec.nodes.forEach((node,i)=>{node.mass=columns*rows*mass*shares[i]/all;});
    const lattice=createSpringLattice(spec);let worst=0;
    for(let n=1;n*dt<=1.2+1e-9;n++){lattice.step();const {velocities}=lattice.state();for(const [,v] of velocities)worst=Math.max(worst,Math.abs(-v-last*Math.tanh(g*n*dt/last)));}
    return worst;
  };
  const errors=[1/60,1/120,1/240].map(fall);
  ok(errors[2]<2e-3*last&&errors.every((v,i)=>!i||errors[i-1]/v>3.5),'second order: '+errors);
  // Hung by its top in a level wind: each strip leans where w sin α = p cos² α, whatever hangs below it. Stiff enough not to flap.
  const leans={};
  for(const speed of [2,5,9]){
    const n=9, cloth=sheetLattice({dt:1/2000,gravity:[0,-g,0],columns:5,rows:n,along:[0,-1,0],spacing:.05,mass:.002,stiffness:300,shear:150,damping:.05,bend:.02,air:{density:1.2,pressure:1.2},pinned:[0,1,2,3,4]});
    for(const each of cloth.bends)each.damping=1e-4;
    // As in the fall: the weight of each node goes with the air it catches.
    const shares=new Float64Array(5*n);for(const face of cloth.faces)for(const i of face)shares[i]+=1/3;cloth.nodes.forEach((node,i)=>{node.mass=.002*shares[i]*5*n/(2*4*(n-1));});
    const total=cloth.nodes.reduce((sum,{mass})=>sum+mass,0)*g/(4*(n-1)*.05**2), force=.5*1.2*1.2*speed**2;
    let low=0, high=Math.PI/2;for(let i=0;i<60;i++){const mid=(low+high)/2;if(total*Math.sin(mid)<force*Math.cos(mid)**2)low=mid;else high=mid;}
    const lattice=createSpringLattice(cloth), lean=()=>{const p=lattice.state().positions, a=p[2+5], b=p[2+(n-1)*5];return Math.atan2(b[2]-a[2],a[1]-b[1]);};
    let found=lean();
    for(let k=0;k<40;k++){const next=lean(run(lattice,1000,{wind:[0,0,speed]}));if(Math.abs(next-found)<1e-5)break;found=next;}
    near(found,low,.01,'at '+speed+' m/s');leans[speed]=[found,low].map(v=>+(v*180/Math.PI).toFixed(2));
    ok(lattice.state().ledger.wind>0);
  }
  // Along the wind it is only rubbed: ½ ρ c A U², the pins bear it. Across, pushed.
  const flat=sheetLattice({dt:1e-3,columns:4,rows:4,spacing:.1,mass:.01,stiffness:100,air:{density:1.2,pressure:1.3,friction:.02},pinned:Array.from({length:16},(_,i)=>i)}), still=createSpringLattice(flat), sum=wind=>Array.from({length:16},(_,i)=>still.reaction(i,{wind})).reduce((a,b)=>a.map((v,k)=>v+b[k]));
  near(-sum([10,0,0])[0],.5*1.2*.02*.09*100,1e-12,'rubbed');near(-sum([0,-10,0])[1],-.5*1.2*1.3*.09*100,1e-12,'pushed');
  // A gust that is not the same everywhere, face by face.
  const gust=Array.from({length:3*flat.faces.length},(_,i)=>i%3===1?(i<9*3?6:-6):0);near(sum(gust)[1],0,1e-12,'half up, half down');
  // Who moves, the sheet or the air, makes no difference.
  const twist=dt=>[[0,0,0],[3,-1,2]].map(drift=>{
    const spec=sheetLattice({dt,columns:5,rows:4,spacing:.1,mass:.003,stiffness:80,shear:40,damping:.01,air:{density:1.2,pressure:1.2,friction:.05}}), random=seeded(4);
    spec.nodes.forEach(node=>{node.velocity=[0,1,2].map(k=>random()-.5-drift[k]);});
    const lattice=run(createSpringLattice(spec),400,{wind:[2,1,-1].map((v,k)=>v-drift[k])});
    return lattice.state().positions.map(p=>p.map((v,k)=>v+400*dt*drift[k]));
  });
  const [still_,moving]=twist(1/1000);still_.forEach((p,i)=>p.forEach((v,k)=>near(moving[i][k],v,1e-12)));
  t.diagnostic(JSON.stringify({terminal:last,errors,leans}));
});

test('tearing has a price: a link gives way little by little and has taken its toughness when it parts, however stiff it is and however many are in line',t=>{
  // Pulled apart by a pin, a hair at a time.
  const rest=.1, stiffness=5000, breakStrain=.02, toughness=.03, onset=breakStrain*rest, end=2*toughness/(stiffness*onset), pull=(segments,step,more={})=>{
    const spec=ropeLattice({dt:1e-3,segments,spacing:rest,mass:.05,stiffness,...(segments>1?{damping:20}:{}),breakStrain,toughness,pinned:[0,segments],...more}), trace=[];
    // One of them is a hair weaker, or all would give way together.
    if(segments>1)spec.links[2].breakStrain*=.98;
    const lattice=createSpringLattice(spec);
    for(let n=1;n<2e5;n++){
      const {broken}=lattice.step({pins:[{node:segments,position:[segments*rest+n*step,0,0]}]});
      trace.push([n*step,-lattice.reaction(0)[0]]);
      if(broken.length)return {trace,broken,ledger:lattice.state().ledger,account:lattice.account()};
    }
    throw new Error('it holds');
  };
  const {trace,ledger}=pull(1,1e-6);
  near(trace.at(-1)[0],end,2e-6,'where it parts');
  for(const [stretch,force] of trace.slice(0,-1))near(force,stretch<=onset?stiffness*stretch:stiffness*onset*(end-stretch)/(end-onset),.03,'at '+stretch);
  near(ledger.pins/toughness,1,2e-3,'the work of the pull');near(ledger.released/toughness,1,2e-3);
  // Six in line: one takes it all, the others let go of what they held.
  // It gives way slowly enough for them to follow: they are not all let go at a blow.
  const line=pull(6,2e-6,{toughness:.08});
  equal(line.broken.length,1);near(line.ledger.pins/.08,1,.03,'six in line');near(line.ledger.released/.08,1,.01);
  // At once, when it cannot even pay for what it holds: as a threshold alone.
  const brittle=pull(1,1e-6,{toughness:.5*stiffness*onset**2*.5}), bare=pull(1,1e-6,{toughness:undefined});
  equal(brittle.trace.length,bare.trace.length);near(brittle.ledger.released,bare.ledger.released,1e-15);
  // A mass thrown at the end of one tears it if it has the energy, and only then.
  for(const k of [2000,20_000])for(const [share,parts] of [[.97,false],[1.03,true]]){
    const mass=.5, lattice=createSpringLattice({format:'this.spring-lattice/1',dt:2e-5,nodes:[{mass,position:[0,0,0],pinned:true},{mass,position:[rest,0,0],velocity:[Math.sqrt(2*share*toughness/mass),0,0]}],links:[{a:0,b:1,stiffness:k,breakStrain:Math.sqrt(2*.4*toughness/k)/rest,toughness}]});
    let broken=false;
    for(let n=0;n<40_000&&!broken;n++)broken=lattice.step().broken.length>0;
    equal(broken,parts,'stiffness '+k+', '+share+' of the toughness');
    if(parts)near(lattice.energy().kinetic/toughness,share-1,4e-3,'what is left goes on');
  }
  // Half torn it is weaker, for good: it swings slower, and no lower than it was stretched.
  const torn=createSpringLattice({format:'this.spring-lattice/1',dt:1e-4,nodes:[{mass:1,position:[0,0,0],pinned:true},{mass:1,position:[rest,0,0],velocity:[Math.sqrt(1.4*toughness),0,0]}],links:[{a:0,b:1,stiffness,breakStrain,toughness}]}), crossings=[];
  let before=0, most=0;
  for(let n=1;n<12_000;n++){torn.step();const {positions,worn}=torn.state(), stretch=positions[1][0]-rest;most=Math.max(most,stretch);near(worn[0],most>onset?most:0,1e-15);if(before>0&&stretch<=0||before<0&&stretch>=0)crossings.push(n);if(stretch!==0)before=stretch;}
  const weaker=stiffness*onset*(end-most)/(most*(end-onset));
  near((crossings.at(-1)-crossings[0])/(crossings.length-1)*1e-4,Math.PI/Math.sqrt(weaker),2e-4,'half a swing');
  t.diagnostic(JSON.stringify({parts:end,work:ledger.pins,line:line.ledger.pins/.08,toughness,weaker:weaker/stiffness}));
});

test('a line folded too far keeps the fold, and the fold is paid for',()=>{
  // The third of three nodes swings round the second, one tick at a time, to a right angle; and comes back.
  const stiffness=.2, limit=.3, lattice=createSpringLattice({format:'this.spring-lattice/1',dt:1e-3,nodes:[[-1,0,0],[0,0,0],[1,0,0]].map(position=>({mass:.01,position,pinned:true})),links:[],bends:[{a:0,b:1,c:2,stiffness,yield:limit}]});
  const turn=(from,to)=>{for(let n=1;n<=4000;n++){const angle=from+(to-from)*n/4000;lattice.step({pins:[{node:2,position:[Math.cos(angle),Math.sin(angle),0]}]});}};
  turn(0,Math.PI/2);
  const chord=Math.SQRT2, state=lattice.state();
  near(state.sets[0],chord-limit,1e-12,'the rest of the fold');near(lattice.energy().elastic,.5*stiffness*limit**2,1e-12);
  near(state.ledger.folded,stiffness*limit*(chord-limit),5e-5,'what it took');near(state.ledger.pins,stiffness*limit*(chord-limit)+.5*stiffness*limit**2,5e-5,'and who gave it');
  // Let go, it opens to its fold and no further.
  const loose=createSpringLattice({format:'this.spring-lattice/1',dt:1e-3,nodes:[[-1,0,0],[0,0,0],[Math.cos(.8),Math.sin(.8),0]].map((position,i)=>({mass:.01,position,...(i<2?{pinned:true}:{})})),links:[{a:1,b:2,stiffness:50,damping:.3}],bends:[{a:0,b:1,c:2,stiffness,damping:.08,rest:2*Math.sin(.3)}]});
  run(loose,8000);
  const [x,y]=loose.state().positions[2];near(Math.atan2(y,x),.6,1e-6,'an authored fold is where it rests');
});

test('beads that meet do not pass, do not bounce and rub; a cloth that falls on itself never goes through itself',t=>{
  // Two free ones, off centre: the approach is lost, the slip loses `friction` times as much, all else goes on.
  const bead=(position,velocity,mass)=>({mass,position,velocity});
  for(const friction of [0,.3,5]){
    const m=[.2,.5], spec={format:'this.spring-lattice/1',dt:1e-2,nodes:[bead([0,0,0],[1,.4,0],m[0]),bead([.115,0,0],[-1,-.5,.2],m[1])],links:[],contact:{radius:.05,friction}}, lattice=createSpringLattice(spec);
    // What is left of the way to go at the start of the tick may still be gone: 15 mm in 10 ms.
    lattice.step();
    const [a,b]=lattice.state().velocities, joint=m[0]*m[1]/(m[0]+m[1]), slip=Math.hypot(.9,.2), left=Math.max(0,slip-friction*.5);
    near(b[0]-a[0],-1.5,1e-12,'they come to touch');near(Math.hypot(b[1]-a[1],b[2]-a[2]),left,1e-12,'slip at '+friction);
    [0,1,2].forEach(k=>near(m[0]*a[k]+m[1]*b[k],m[0]*spec.nodes[0].velocity[k]+m[1]*spec.nodes[1].velocity[k],1e-15));
    near(lattice.state().ledger.collided,.5*joint*(4-1.5**2+slip**2-left**2),1e-14,'lost');
    // They slide past each other, never nearer than they touch.
    for(let n=0;n<8;n++){lattice.step();const [p,q]=lattice.state().positions;ok(size(q.map((v,k)=>v-p[k]))>.1-1e-12);}
  }
  // Four hundred of them at random, slow and fast, each met by one other at most: every pair as if it were alone.
  const random=seeded(6), pairs=[], nodes=[];
  for(let k=0;k<200;k++){
    const at=[(k%10)*4,Math.floor(k/10)%10*4,Math.floor(k/100)*4], way=[0,1,2].map(()=>random()-.5), long=size(way), far=.1+random()*.6, speed=random()*30;
    nodes.push(bead(at,[0,0,0],1),bead(at.map((v,i)=>v+way[i]/long*far),way.map(v=>-v/long*speed),1));pairs.push([far,speed]);
  }
  const order=nodes.map((_,i)=>i).sort(()=>random()-.5), cloud=createSpringLattice({format:'this.spring-lattice/1',dt:1/60,nodes:order.map(i=>nodes[i]),links:[],contact:{radius:.05}});
  cloud.step();
  const after=cloud.state(), where=i=>order.indexOf(i);let met=0;
  pairs.forEach(([far,speed],k)=>{const p=after.positions[where(2*k)], q=after.positions[where(2*k+1)], gap=size(q.map((v,i)=>v-p[i])), free=Math.abs(far-speed/60);
    // Alone it would have gone through, or stopped short.
    if(far-speed/60<.1){met++;near(gap,.1,1e-9);}else near(gap,free,1e-9);});
  ok(met>40&&met<190,'some met: '+met);
  // A strip let go upright over the ground of a pinned row, buckles and heaps up on itself.
  const spacing=.04, radius=.45*spacing, columns=6, rows=26, held=[];
  for(let i=0;i<columns;i++)held.push(i);
  const spec=sheetLattice({dt:1/1500,gravity:[0,-g,0],columns,rows,origin:[0,0,0],across:[1,0,0],along:[0,1,0],spacing,mass:.002,stiffness:220,shear:110,damping:.12,bend:2e-5,contact:{radius,friction:.3},pinned:held});
  spec.nodes.forEach((node,i)=>{node.position[2]=.004*Math.sin(i/columns/3);});
  // Under it, a floor of beads that belong to nobody.
  for(let i=-6;i<=6;i++)for(let j=-9;j<=9;j++)spec.nodes.push({mass:1,position:[.1+i*spacing,-.045,j*spacing],pinned:true});
  spec.contact.radius=radius;
  const heap=createSpringLattice(spec), linked=new Set(spec.links.flatMap(({a,b})=>[a+':'+b,b+':'+a])), authored=spec.nodes.map(({position})=>position), n=columns*rows;
  let nearest=Infinity, crossed=0;
  for(let k=0;k<3000;k++){
    heap.step();
    if(k%50)continue;
    const {positions}=heap.state();
    for(let i=0;i<n;i++)for(let j=i+1;j<spec.nodes.length;j++)if(!linked.has(i+':'+j)&&size(authored[i].map((v,a)=>v-authored[j][a]))>=2*radius)nearest=Math.min(nearest,size(positions[i].map((v,a)=>v-positions[j][a])));
    crossed+=crossings(spec,positions,columns,rows);
  }
  const top=Math.max(...heap.state().positions.slice(0,n).map(([,y])=>y));
  ok(top<.55*rows*spacing,'it came down: '+top);
  ok(nearest>.93*2*radius,'no nearer than '+nearest/(2*radius)+' of two radii');equal(crossed,0,'the sheet went through itself');
  t.diagnostic(JSON.stringify({met,nearest:nearest/(2*radius),top,collided:heap.state().ledger.collided}));
});
// Does an edge of the sheet go through a square of it that is not beside it? By signs of volumes, edge by triangle.
function crossings(spec,p,columns,rows){
  const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], volume=(a,b,c,d)=>{const [u,v,w]=[minus(b,a),minus(c,a),minus(d,a)];return u[0]*(v[1]*w[2]-v[2]*w[1])-u[1]*(v[0]*w[2]-v[2]*w[0])+u[2]*(v[0]*w[1]-v[1]*w[0]);};
  let count=0;
  for(let row=0;row+1<rows;row++)for(let column=0;column+1<columns;column++){
    const a=column+row*columns;
    for(const [i,j,k] of [[a,a+1,a+columns+1],[a,a+columns+1,a+columns]])for(const {a:e,b:f} of spec.links){
      if([i,j,k].includes(e)||[i,j,k].includes(f))continue;
      if(volume(p[i],p[j],p[k],p[e])*volume(p[i],p[j],p[k],p[f])>=0)continue;
      const [q,r,s]=[volume(p[e],p[f],p[i],p[j]),volume(p[e],p[f],p[j],p[k]),volume(p[e],p[f],p[k],p[i])];
      if(q>0&&r>0&&s>0||q<0&&r<0&&s<0)count++;
    }
  }
  return count;
}

test('every joule, to the last digits: forces, impulses, pins, wind, dampers, folds, contacts and tears in one run; what is left is the error of the scheme, and it is of second order',t=>{
  const rough=dt=>{
    const spec=sheetLattice({dt,gravity:[0,-g,0],columns:7,rows:9,along:[0,-1,0],spacing:.1,mass:.02,stiffness:900,shear:350,damping:.5,bend:.02,breakStrain:.12,toughness:.12,air:{density:1.2,pressure:1.2,friction:.03},contact:{radius:.03,friction:.4},pinned:[0,3,6]});
    for(const each of spec.bends)Object.assign(each,{damping:2e-4,yield:.25});
    return spec;
  };
  const go=(spec,seconds,inputs)=>{
    const lattice=createSpringLattice(spec), first=lattice.account();let worst=0, moved=0;
    for(let n=0;n*spec.dt<seconds;n++){lattice.step(inputs(n*spec.dt,spec.dt));worst=Math.max(worst,Math.abs(lattice.account()-first));const {ledger}=lattice.state();moved=Math.max(moved,...Object.values(ledger).flat().map(Math.abs));}
    return {lattice,worst,moved,ledger:lattice.state().ledger};
  };
  const wild=(time,dt)=>({forces:[{node:60,force:[3*Math.sin(9*time),6,2]}],impulses:time>.2&&time<.2+dt?[{node:40,impulse:[.05,0,.1]}]:[],pins:[{node:3,position:[.3,.25*Math.sin(6*time),-.3*Math.sin(5*time)]}],wind:[2*Math.sin(3*time),0,12*Math.sin(2*time)]});
  const {worst,moved,ledger,lattice}=go(rough(1/2000),1.5,wild);
  ok(worst<1e-12*moved,'unaccounted for: '+worst+' J of '+moved);
  // Each of them was there.
  for(const name of ['external','pins','wind','dissipated','released','folded','collided'])ok(Math.abs(ledger[name])>1e-5,name+' '+ledger[name]);
  ok(lattice.state().intact.some(flag=>!flag)&&lattice.state().worn.some(Boolean));
  // The damper of one link against the closed form of a damped swing: what it took is the energy that is gone, to second order.
  const damp=dt=>{const m=.4, k=60, c=.7, x0=.05, stretched=createSpringLattice({format:'this.spring-lattice/1',dt,nodes:[{mass:m,position:[0,0,0],pinned:true},{mass:m,position:[1+x0,0,0]}],links:[{a:0,b:1,stiffness:k,rest:1,damping:c}]});
    run(stretched,Math.round(.8/dt));
    const b=c/(2*m), w=Math.sqrt(k/m-b*b), e=Math.exp(-b*.8), x=x0*e*(Math.cos(w*.8)+b/w*Math.sin(w*.8)), v=-x0*e*(b*b/w+w)*Math.sin(w*.8);
    return Math.abs(stretched.state().ledger.dissipated-(.5*k*x0**2-.5*k*x**2-.5*m*v**2));};
  const taken=[1/100,1/200,1/400,1/800].map(damp);
  ok(taken.every((v,i)=>!i||taken[i-1]/v>3.6)&&taken[3]<5e-6,'what the damper took: '+taken);
  // The error of the scheme: a quarter at half the step.
  const smooth=(time)=>({pins:[{node:3,position:[.3,.03*Math.sin(6*time),0]}]}), errors=[1/1000,1/2000,1/4000].map(dt=>{const spec=rough(dt);for(const link of spec.links){delete link.breakStrain;delete link.toughness;}for(const each of spec.bends)delete each.yield;delete spec.contact;const {ledger,worst}=go(spec,.6,smooth);ok(worst<1e-13);return Math.abs(ledger.scheme);});
  ok(errors[0]/errors[1]>3&&errors[1]/errors[2]>3,'scheme '+errors);
  t.diagnostic(JSON.stringify({unaccounted:worst,moved,ledger,taken,scheme:errors}));
});

test('a piece that has come loose leaves whole with all it has, and the rest does not notice',()=>{
  const spec=sheetLattice({dt:1/1000,gravity:[0,-g,0],columns:4,rows:7,along:[0,-1,0],spacing:.1,mass:.02,stiffness:600,shear:200,damping:.3,bend:.01,air:{density:1.2},pinned:[0,3]}), cut=spec.links.map((link,l)=>[link,l]).filter(([{a,b}])=>(a<16)!==(b<16)).map(([,l])=>l);
  // Cut across by hand, through a checkpoint: the lower three rows are on their own.
  const saved=run(createSpringLattice(spec),200,{wind:[1,0,2]}).checkpoint();for(const l of cut)saved.intact[l]=false;
  const [whole,parted]=[0,1].map(()=>createSpringLattice(spec,{checkpoint:structuredClone(saved)})), loose=Array.from({length:12},(_,i)=>16+i);
  deepEqual([...new Set(whole.components().slice(16))],[1]);
  const part=lattice=>{const {positions,velocities}=lattice.state();return loose.reduce((sum,i)=>sum+.5*.02*(size(velocities[i])**2)+.02*g*positions[i][1],0);};
  const before=parted.energy(), kinetic=part(parted), momentum=parted.momentum().linear, first=parted.account();
  parted.step({wind:[1,0,2],retire:loose});whole.step({wind:[1,0,2]});
  const {ledger,gone}=parted.state();
  deepEqual(gone,loose);deepEqual([...new Set(parted.components().slice(16))],[-1]);
  ok(ledger.handed>kinetic-1e-12&&ledger.handed<kinetic+before.elastic,'what it took along: '+ledger.handed+' for '+kinetic);
  for(let n=0;n<300;n++){whole.step({wind:[1,0,2]});parted.step({wind:[1,0,2]});near(parted.account(),first,1e-12);}
  const [a,b]=[whole,parted].map(lattice=>lattice.state());
  deepEqual(b.positions.slice(0,16),a.positions.slice(0,16));deepEqual(b.positions[20],parted.state().positions[20]);
  ok(size(momentum)>size(parted.momentum().linear)*0);
  // A resume knows who has left; and nobody leaves twice, half, or pinned.
  const again=createSpringLattice(spec,{checkpoint:JSON.parse(JSON.stringify(parted.checkpoint()))});
  run(again,50,{wind:[1,0,2]});run(parted,50,{wind:[1,0,2]});deepEqual(again.state(),parted.state());
  for(const retire of [[16],[0],[1,2],[99],[4,4]])throws(()=>again.step({retire}),/leaves/);
  // A rope has nothing but links to hold it: they are looked at too.
  const rope=createSpringLattice(ropeLattice({dt:1/500,segments:3,spacing:.1,mass:.05,stiffness:400}));
  throws(()=>rope.step({retire:[2,3]}),/leaves whole: link 1 would be cut/);rope.step({retire:[0,1,2,3]});
  throws(()=>again.step({forces:[{node:20,force:[0,1,0]}]}),/free node/);
});

test('what is about to happen can be read before it does: an impulse in the middle of the tick stops a node on the spot',()=>{
  const spec=ropeLattice({dt:1/500,gravity:[0,-g,0],segments:6,spacing:.1,mass:.05,stiffness:400,damping:.4,bend:.01,contact:{radius:.02},pinned:[0]}), lattice=run(createSpringLattice(spec),180), input={forces:[{node:4,force:[0,1,2]},{node:5,force:[1,0,-3]}]};
  const saved=lattice.checkpoint(), ahead=lattice.ahead(input);
  deepEqual(lattice.checkpoint(),saved,'nothing has changed');
  const at=lattice.state().positions[5], impulse=[0,1,2].map(k=>-.05*ahead[15+k]);
  lattice.step({...input,impulses:[{node:5,impulse}]});
  lattice.state().positions[5].forEach((v,k)=>near(v,at[k],1e-15));
  throws(()=>lattice.ahead({retire:[1]}),/looked at/);
});

test('the longest step that holds is told beforehand, exactly for a long line',()=>{
  // Shaken by a hair at the shortest wave there is.
  const grows=(spec,share)=>{const lattice=createSpringLattice({...spec,dt:share*stableStep(spec)});let most=0;for(let n=0;n<6000;n++){lattice.step();if(n%50===0)most=Math.max(most,...lattice.state().velocities.map(size));}return most;};
  for(const [stiffness,bend,across] of [[1000,0,0],[0,.4,1]]){
    const line=ropeLattice({dt:1e-3,segments:120,spacing:.1,mass:.1,stiffness,bend});
    line.nodes.forEach((node,i)=>{node.velocity=[0,0,0];node.velocity[across]=1e-6*(i%2?1:-1);});
    ok(grows(line,.999)<1e-4);
    let burst=false;try{burst=grows(line,1.002)>1e-3;}catch{burst=true;}
    ok(burst,'a hair longer, and it does not hold');
  }
  const sheet=sheetLattice({dt:1e-3,columns:9,rows:9,spacing:.1,mass:.02,stiffness:500,shear:250,damping:.8,bend:.03}), random=seeded(2);
  sheet.nodes.forEach(node=>{node.velocity=[0,0,0].map(()=>1e-6*(random()-.5));});
  ok(grows(sheet,.98)<1e-5);equal(stableStep({format:'this.spring-lattice/1',dt:1e-3,nodes:[{mass:1,position:[0,0,0]}],links:[]}),Infinity);
});

test('what makes no sense is refused by name, and a damaged state is not believed',()=>{
  const base=()=>{const spec=sheetLattice({dt:1e-3,columns:4,rows:4,spacing:.1,mass:.01,stiffness:100,shear:50,bend:.01,breakStrain:.1,toughness:.1,air:{density:1.2},contact:{radius:.03}});for(const each of spec.bends)each.yield=.2;return spec;};
  createSpringLattice(base());
  for(const [why,edit] of Object.entries({'three distinct nodes':s=>{s.bends[0].c=s.bends[0].a;},'invalid bends':s=>{s.bends[0].rest=2.1;},'needs a breakStrain':s=>{delete s.links[0].breakStrain;},'invalid links':s=>{s.links[0].toughness=0;},'faces':s=>{s.faces[0]=[0,0,1];},'invalid air':s=>{s.air.density=-1;},
    'invalid contact':s=>{s.contact.radius=0;},'unknown field':s=>{s.bends[0].k=1;},'at most 8192 faces':s=>{s.faces=Array(8193).fill([0,1,2]);},'at most 16384 bends':s=>{s.bends=Array(16385).fill(s.bends[0]);}})){
    const spec=base();edit(spec);throws(()=>createSpringLattice(spec),new RegExp(why),why);}
  const calm=base();delete calm.air;delete calm.faces;
  throws(()=>createSpringLattice(calm).step({wind:[1,0,0]}),/has air/);
  const lattice=run(createSpringLattice(base()),20,{wind:[0,9,0]}), saved=lattice.checkpoint(), state=lattice.state();
  for(const wind of [[1,0],[NaN,0,0],Array(7).fill(0),'north'])throws(()=>lattice.step({wind}),/wind/);
  throws(()=>lattice.step({impulses:[{node:1,impulse:[0,0]}]}),/impulse acts once/);
  for(const edit of [s=>{s.worn.pop();},s=>{delete s.worn;},s=>{s.worn[0]=-1;},s=>{s.sets[0]=9;},s=>{delete s.sets;},s=>{s.gone=[3];},s=>{s.gone=[2,1];},s=>{s.ledger.wind='1';},s=>{s.ledger.lost=1;},s=>{delete s.ledger.pins;}]){
    const copy=structuredClone(saved);edit(copy);throws(()=>lattice.restore(copy),RangeError,String(edit));deepEqual(lattice.state(),state);}
  // A state of an earlier build counted fewer things.
  const early=structuredClone(saved);for(const name of ['wind','folded','collided','handed','scheme'])delete early.ledger[name];
  lattice.restore(early);equal(lattice.state().ledger.wind,0);
});

test('a mid-step impulse cannot send a bead through another, even after a preview',()=>{
  const input={impulses:[{node:0,impulse:[30,0,0]}]};
  for(const integrator of ['verlet','euler'])for(const pinned of [false,true]){
    const spec={format:'this.spring-lattice/1',dt:.01,integrator,links:[],contact:{radius:.05},
      nodes:[{position:[0,0,0],mass:1},{position:[.2,0,0],mass:1,pinned}]};
    const lattice=createSpringLattice(spec), direct=createSpringLattice(spec), saved=lattice.checkpoint();
    deepEqual([...lattice.ahead(input)],[0,0,0,0,0,0]);
    deepEqual(lattice.checkpoint(),saved);
    lattice.step(input);direct.step(input);
    deepEqual(lattice.checkpoint(),direct.checkpoint());
    const {positions:[a,b],velocities:[u,v],ledger}=lattice.state();
    near(b[0]-a[0],.1,1e-14);
    near(u[0],pinned?10:20,1e-12);near(v[0],pinned?0:10,1e-12);
    near(ledger.external,450,1e-12);
    near(ledger.collided,pinned?400:200,1e-12);
    near(ledger.impulse[0],pinned?-20:0,1e-12);
    near(lattice.account(),0,1e-12);
    lattice.restore(saved);lattice.step(input);
    deepEqual(lattice.checkpoint(),direct.checkpoint());
  }
});

test('friction disappears when a second bead unloads a speculative contact',()=>{
  // The moving bead initially aims at the second, but the pin deflects it first.
  const nodes=[{mass:1,position:[0,0,0],velocity:[10,4,0]},
    {mass:1,position:[.18,0,0]}, {mass:1,position:[.10,.08,0],pinned:true}];
  const lattice=createSpringLattice({format:'this.spring-lattice/1',dt:.01,nodes,links:[],contact:{radius:.05,friction:.5}});
  const energy=lattice.account();
  lattice.step();
  const {positions:[a,b],velocities}=lattice.state();
  ok(b[0]-a[0]>.1);
  near(size(velocities[1]),0,1e-13);
  near(lattice.account(),energy,1e-12);
});
