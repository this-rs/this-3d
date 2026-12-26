import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {bodiesOnLattice,createLatticeWorld,rigidPiece} from '@this-rs/3d/lattice-world';
import {LATTICE_FORMAT,ropeLattice,sheetLattice} from '@this-rs/3d/spring-lattice';

const G=9.81;
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const minus=(a,b)=>a.map((v,k)=>v-b[k]), plus=(a,b)=>a.map((v,k)=>v+b[k]), times=(a,s)=>a.map(v=>v*s), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const mean=list=>list.reduce((sum,v)=>sum+v,0)/list.length;
const ball=radius=>({kind:'sphere',radius}), box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), volume=radius=>4/3*Math.PI*radius**3;
// A world of these bodies: {id, mode, shape, position, rotation?, density?, …}.
const worldOf=(bodies,{terrain,...more}={})=>createWorld({format:'this.world/1',
  scene:{version:'2',nodes:bodies.map(({id,position,rotation})=>({id,position,...(rotation?{quaternion:rotation}:{}),primitive:{kind:'box',width:.1,height:.1,depth:.1}}))},
  simulation:{...more,...(terrain?{terrain}:{}),bodies:bodies.map(({position,rotation,...body})=>body)}});
const node=(host,id,i)=>Array.from(host.peek(id).positions.slice(3*i,3*i+3));
const run=(host,ticks,each=()=>{},given)=>{for(let t=0;t<ticks;t++)each(host.step([],{},given?.(t)??{}),t);};

// A line of beads with a load under it, each link as long as what hangs from it makes it; leaning by `lean`.
function hanging({segments,spacing,mass,stiffness,load,top,lean=0}){
  const nodes=[{mass,position:top,pinned:true}];
  for(let i=0,far=0;i<segments;i++){far+=spacing+((segments-i)*mass+load)*G/stiffness;nodes.push({mass,position:[top[0]+far*Math.sin(lean),top[1]-far*Math.cos(lean),top[2]]});}
  return {format:LATTICE_FORMAT,gravity:[0,-G,0],nodes,links:Array.from({length:segments},(_,i)=>({a:i,b:i+1,stiffness,rest:spacing}))};
}
async function weightOn(line,{load,steps,damping}){
  const spec=hanging({...line,load}), end=spec.nodes.at(-1).position;
  const world=await worldOf([{id:'weight',mode:'dynamic',shape:ball(.05),density:load/volume(.05),position:end}]);
  const host=createLatticeWorld(world,{steps,lattices:[{id:'rope',spec:{...spec,dt:1/60/steps,links:spec.links.map(link=>({...link,damping}))},attach:[{node:line.segments,body:'weight',point:[0,0,0]}]}]});
  return {host,world,end,spec};
}

test('a weight hangs from a rope as long as the rope is under it, and swings as a line of beads does',async()=>{
  const line={segments:10,spacing:.1,mass:.01,stiffness:1500,top:[0,5,0]};
  const {host,world,end}=await weightOn(line,{load:1,steps:16,damping:3});
  const held=[], sunk=[];
  run(host,420,({lattices})=>{held.push(lattices.rope.given[1]*60);sunk.push(world.rigidBodyKinematics('weight').centerOfMass[1]-end[1]);});
  // It bobs a little on the rope, for ever less: four times up and down are looked at.
  const last=list=>list.slice(-124), wide=list=>Math.max(...list)-Math.min(...list);
  near(mean(last(held)),G,2e-3,'what holds the weight, in newtons');
  near(mean(last(sunk)),0,1e-5,'it hangs where the weight of all that is under each link puts it, in metres');
  ok(wide(last(sunk))<3e-4&&wide(last(sunk))<wide(sunk.slice(0,124))/2,'and comes to rest: '+wide(last(sunk))+' after '+wide(sunk.slice(0,124)));
  // Its slowest swing: M x″ = −K x for beads on a line whose tension is what hangs below.
  const lean=.05, swing=await weightOn({...line,lean},{load:1,steps:16,damping:.4}), xs=[];
  run(swing.host,720,()=>xs.push(swing.world.rigidBodyKinematics('weight').centerOfMass[0]));
  const at=[];xs.forEach((x,i)=>{if(i&&xs[i-1]>0&&x<=0)at.push((i-1+xs[i-1]/(xs[i-1]-x))/60);});
  const period=(at.at(-1)-at[0])/(at.length-1), masses=Array.from({length:10},(_,i)=>.01+(i===9?1:0)), pull=Array.from({length:10},(_,i)=>{const under=((10-i)*.01+1)*G;return under/(.1+under/1500);});
  let shape=Array(10).fill(1), rate=0;
  for(let pass=0;pass<100;pass++){
    // The deflection of a line under these loads: each link leans by the load below it over its tension.
    const next=[];let below=shape.reduce((sum,x,i)=>sum+x*masses[i],0), far=0;
    shape.forEach((x,i)=>{far+=below/pull[i];next.push(far);below-=x*masses[i];});
    rate=1/next[9];shape=next.map(x=>x/next[9]);
  }
  near(period/(2*Math.PI/Math.sqrt(rate)*(1+lean*lean/16)),1,5e-4,'its period, over that of the line');
});

test('between a rope and what it ties, neither momentum nor angular momentum is made',async()=>{
  // Two balls tied by a slack rope, thrown apart and turning, in no gravity: the rope tightens and pulls them round.
  const bodies=[{id:'left',mode:'dynamic',shape:ball(.1),density:.5/volume(.1),position:[-.5,5,0],velocity:[-1,1.5,.3]},{id:'right',mode:'dynamic',shape:ball(.08),density:300,position:[.5,5,0],velocity:[.5,-1,-.2]}];
  const world=await worldOf(bodies,{gravity:[0,0,0]}), segments=12;
  const spec=ropeLattice({dt:1/960,segments,from:[-.4,5,0],direction:[1,0,0],spacing:.82/segments,mass:.02,stiffness:900,damping:.3});
  for(const [i,each] of spec.nodes.entries()){each.position[1]+=.05*Math.sin(Math.PI*i/segments);each.velocity=[-1+1.5*i/segments,1.5-2.5*i/segments,.3-.5*i/segments];}
  const host=createLatticeWorld(world,{steps:16,lattices:[{id:'rope',spec,radius:.01,friction:.3,attach:[{node:0,body:'left',point:[.1,0,0]},{node:segments,body:'right',point:[-.08,0,0]}]}]});
  const sums=()=>{
    const {linear,angular}=host.lattice('rope').momentum(), all={linear:[...linear],angular:[...angular]};
    for(const id of ['left','right']){
      const {mass,centerOfMass:c,linearVelocity:v,angularVelocity:w,worldInverseInertia:I}=world.rigidBodyKinematics(id), p=times(v,mass);
      all.linear=plus(all.linear,p);
      // Its own spin, through the inverse of its inertia: solved by hand, three by three.
      const [a,b,d]=I, det=a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]), solve=k=>{const M=[a,b,d].map((row,r)=>row.map((x,c)=>c===k?w[r]:x));return (M[0][0]*(M[1][1]*M[2][2]-M[1][2]*M[2][1])-M[0][1]*(M[1][0]*M[2][2]-M[1][2]*M[2][0])+M[0][2]*(M[1][0]*M[2][1]-M[1][1]*M[2][0]))/det;};
      all.angular=plus(plus(all.angular,cross(c,p)),[0,1,2].map(solve));
    }
    return all;
  };
  const first=sums(), apart=[];let most=0, hardest=0;
  run(host,240,({lattices})=>{
    const now=sums();
    most=Math.max(most,...minus(now.linear,first.linear).map(Math.abs));hardest=Math.max(hardest,Math.hypot(...lattices.rope.given)*60);
    apart.push(...minus(now.angular,first.angular));
  });
  ok(hardest>5,'the rope did pull: '+hardest+' N');
  ok(most<1e-5,'momentum is kept: '+most+' of '+Math.hypot(...first.linear));
  // To what single numbers tell of it, five metres up: what a ball is given about the origin is what it gets.
  ok(Math.max(...apart.map(Math.abs))<1e-4,'and angular momentum: '+Math.max(...apart.map(Math.abs))+' of '+Math.hypot(...first.angular));
});

// Of each bead, how much of its radius is in something: asked of the World, by a query that knows nothing of lattices.
function depthOf(world,host,id,radius){
  const {positions}=host.peek(id);let worst=0;
  for(let i=0;i<positions.length;i+=3)for(const share of [.98,.9,.7,.4]){
    if(!world.overlap({shape:{kind:'sphere',radius:radius*share},center:Array.from(positions.slice(i,i+3))}).hits.length)break;
    worst=Math.max(worst,1-share);
  }
  return worst;
}
const about=(angle,[x,y,z])=>{const long=Math.hypot(x,y,z), s=Math.sin(angle/2)/long;return [x*s,y*s,z*s,Math.cos(angle/2)];};
const sheet=(origin,more={})=>sheetLattice({dt:1/480,gravity:[0,-G,0],columns:17,rows:17,origin,spacing:.06,mass:.0021,stiffness:60,shear:30,damping:.03,bend:2e-5,...more});

test('a sheet lies on whatever is there: no bead goes in, and what holds it is its weight',async()=>{
  const wave=(x,z)=>.12*Math.sin(3*x)*Math.cos(2.5*z), cells=20, wide=2.4, at=i=>(i/cells-.5)*wide, heights=[], vertices=[], triangles=[];
  for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){heights.push(wave(at(i),at(j)));vertices.push(at(i),wave(at(i),at(j)),at(j));}
  for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){const a=j*(cells+1)+i, c=a+cells+1;triangles.push(a,c,a+1,a+1,c,c+1);}
  const surface=more=>({surfaces:[{id:'s',...more}]}), lying={kind:'surface',surface:'s'};
  const grounds={
    sphere:[ball(.3)],
    capsule:[{kind:'capsule',radius:.15,halfHeight:.3},about(1.2,[1,0,.3])],
    cylinder:[{kind:'cylinder',radius:.25,halfHeight:.2},about(.5,[1,0,.7])],
    box:[box(.3,.15,.25),about(.6,[.3,.2,1])],
    hull:[{kind:'convexHull',points:[[-.3,-.2,-.3],[.3,-.2,-.25],[.25,-.2,.3],[-.25,-.2,.3],[0,.3,0],[.1,.2,.15]]}],
    compound:[{kind:'compound',parts:[{shape:box(.3,.05,.3),position:[0,0,0]},{shape:ball(.15),position:[.1,.2,0]},{shape:{kind:'capsule',radius:.08,halfHeight:.1},position:[-.2,.15,.1]}]}],
    mesh:[lying,undefined,surface({kind:'mesh',vertices,triangles})],
    heights:[lying,undefined,surface({kind:'heights',cells:[cells,cells],size:[wide,wide],heights})],
    terrain:[null,undefined,{terrain:{vertices,triangles}}],
    'flat ground':[null],
  };
  for(const [name,[shape,rotation,more]] of Object.entries(grounds)){
    const base=shape?3:0, world=await worldOf([{id:'thing',mode:'fixed',shape:shape??ball(.1),position:shape?[0,base,0]:[40,1,0],...(rotation?{rotation}:{})}],more);
    const host=createLatticeWorld(world,{steps:8,lattices:[{id:'sheet',spec:sheet([-.48,base+(shape===lying||!shape?.3:.5),-.48]),radius:.025,friction:.5}]});
    const held=[];let worst=0;
    run(host,130,({lattices},t)=>{held.push(-lattices.sheet.given[1]*60);if(t%13===12)worst=Math.max(worst,depthOf(world,host,'sheet',.025));});
    equal(worst,0,name+': a bead is in it by '+worst+' of its radius');
    near(mean(held.slice(-30))/(289*.0021*G),1,.02,name+': what it bears, over the weight of the sheet');
    // Each push is given to the thing or to the ground, and none is lost: the account of the sheet closes by itself.
    ok(host.report().sides[0].worstResidual.momentum.every(left=>left<1e-13),name);
    world.dispose();
  }
});

test('a rope rubs as Coulomb and Euler say: on a slope, and round a drum',async()=>{
  const lean=.4, down=[Math.cos(lean),-Math.sin(lean),0], up=[Math.sin(lean),Math.cos(lean),0];
  for(const friction of [0,.2,.38,.44,.6]){
    const world=await worldOf([{id:'slope',mode:'fixed',shape:box(6,.5,.5),position:[0,5,0],rotation:about(-lean,[0,0,1])}]);
    const spec=ropeLattice({dt:1/480,gravity:[0,-G,0],segments:10,from:[0,1,2].map(k=>[0,5,0][k]+up[k]*.52-down[k]*3),direction:down,spacing:.05,mass:.02,stiffness:800,damping:.5});
    const host=createLatticeWorld(world,{steps:8,lattices:[{id:'rope',spec,radius:.02,friction}]}), at=()=>mean(Array.from({length:11},(_,i)=>node(host,'rope',i)).map(p=>p[0]*down[0]+p[1]*down[1]));
    const first=at();run(host,30);const half=at();run(host,30);const last=at(), wanted=Math.max(0,G*(Math.sin(lean)-friction*Math.cos(lean)));
    near((last-2*half+first)/.25,wanted,2e-4,'friction '+friction+': it goes faster by');
    if(wanted===0)ok(Math.abs(last-first)<1e-12,'and what holds does not creep: '+(last-first));
    world.dispose();
  }
  // Pulled a quarter of the way round a drum that does not turn, against ten newtons: e^{μφ} times as hard.
  const R=.2, r=.01, spacing=.03, arc=Math.PI/2*(R+r), n=Math.round((.3+arc+.5)/spacing);
  for(const friction of [.1,.3,.5]){
    const world=await worldOf([{id:'drum',mode:'fixed',shape:{kind:'cylinder',radius:R,halfHeight:.3},position:[0,5,0],rotation:about(Math.PI/2,[1,0,0])}],{gravity:[0,0,0]});
    const nodes=Array.from({length:n+1},(_,i)=>{
      const s=i*spacing, on=(s-.3)/(R+r);
      return {mass:.02,position:s<.3?[-(R+r),5-.3+s,0]:s<.3+arc?[-(R+r)*Math.cos(on),5+(R+r)*Math.sin(on),0]:[s-.3-arc,5+R+r,0],...(i===n?{pinned:true}:{})};
    });
    const spec={format:LATTICE_FORMAT,dt:1/480,nodes,links:Array.from({length:n},(_,i)=>({a:i,b:i+1,stiffness:2000,rest:spacing,damping:1}))};
    const host=createLatticeWorld(world,{steps:8,lattices:[{id:'rope',spec,radius:r,friction}]}), pulls=[], loads=[], end=nodes[n].position;
    const tension=(a,b)=>2000*(Math.hypot(...minus(node(host,'rope',b),node(host,'rope',a)))-spacing);
    run(host,240,(_,t)=>{if(t>=120){pulls.push(tension(n-3,n-2));loads.push(tension(2,3));}},t=>({rope:{pins:[{node:n,position:[end[0]+.12*(t+1)/60,end[1],0]}],forces:[{node:0,force:[0,-10,0]}]}}));
    near(mean(loads),10,.1,'what it holds');
    near(mean(pulls)/mean(loads)/Math.exp(friction*Math.PI/2),1,.005,'friction '+friction+': how much harder it is pulled, over e^{μφ}');
    world.dispose();
  }
});

test('what falls on a net is thrown back, and what is thrown at a curtain does not go through it',async()=>{
  const n=17, frame=Array.from({length:n*n},(_,i)=>i).filter(i=>i<n||i>=n*(n-1)||i%n===0||i%n===n-1), taut={dt:1/960,spacing:.1,mass:.01,stiffness:1500,shear:750,damping:.05,bend:0};
  {
    const world=await worldOf([{id:'ball',mode:'dynamic',shape:ball(.2),density:2/volume(.2),position:[.03,3.8,.02]}]);
    const host=createLatticeWorld(world,{steps:16,lattices:[{id:'net',spec:sheet([-.8,3,-.8],{...taut,pinned:frame}),radius:.02}]});
    const all=()=>{
      const {kinetic,elastic,potential}=host.lattice('net').energy(), {mass,centerOfMass:c,linearVelocity:v,angularVelocity:w}=world.rigidBodyKinematics('ball');
      return kinetic+elastic+potential+host.lattice('net').state().ledger.dissipated+.5*mass*Math.hypot(...v)**2+.5*.4*mass*.04*Math.hypot(...w)**2+mass*G*c[1];
    };
    const first=all();let low=9, back=0, most=-Infinity;
    run(host,200,(_,t)=>{const y=world.rigidBodyKinematics('ball').centerOfMass[1];low=Math.min(low,y);if(t>40)back=Math.max(back,y);most=Math.max(most,all()-first);});
    ok(low<3.05&&low>2.6,'it sinks into the net: '+low);ok(back>3.35,'and is thrown back: '+back);
    ok(most<.02*2*G*.6,'and gets no more out of it than it brought: '+most+' J of '+2*G*.6);
    world.dispose();
  }
  for(const speed of [10,30,60]){
    const world=await worldOf([{id:'ball',mode:'dynamic',shape:ball(.2),density:.5/volume(.2),position:[.03,3,-2],velocity:[0,0,speed]}]);
    const host=createLatticeWorld(world,{steps:16,lattices:[{id:'curtain',spec:sheet([-.8,3.8,0],{...taut,along:[0,-1,0],pinned:Array.from({length:n},(_,i)=>i)}),radius:.02}]});
    let deep=0, met=0;
    run(host,60,({lattices})=>{
      const {centerOfMass:c}=world.rigidBodyKinematics('ball'), {positions}=host.peek('curtain');
      met=Math.max(met,Math.abs(lattices.curtain.given[2]));
      for(let i=0;i<positions.length;i+=3)deep=Math.max(deep,.22-Math.hypot(positions[i]-c[0],positions[i+1]-c[1],positions[i+2]-c[2]));
    });
    const {linearVelocity:v,centerOfMass:c}=world.rigidBodyKinematics('ball');
    ok(met>.02*speed,speed+' m/s: it is met: '+met);ok(v[2]<speed/8,speed+' m/s: it is stopped: '+v[2]);
    ok(deep<.22/5,speed+' m/s: a bead is in the ball by '+deep);
    world.dispose();
  }
});

test('a piece that hangs by nothing any more goes on as a rigid body, with all its momentum',async()=>{
  // A strip torn off a turning sheet, in no gravity: links across one column are weak, and give.
  const chip={id:'chip',mode:'dynamic',activation:'host',shape:box(.1,.1,.1),position:[0,50,0]}, document={format:'this.world/1',scene:{version:'2',nodes:[{id:'chip',position:chip.position,primitive:{kind:'box',width:.2,height:.2,depth:.2}}]},simulation:{gravity:[0,0,0],bodies:[{id:'chip',mode:'dynamic',activation:'host',shape:chip.shape}]}};
  const world=await createWorld(document), spec=sheetLattice({dt:1/480,columns:9,rows:6,origin:[0,3,0],spacing:.06,mass:.0021,stiffness:60,shear:30,damping:.03,bend:2e-5});
  spec.links=spec.links.map(link=>link.a%9===5&&link.b%9===6||link.a%9===6&&link.b%9===5?{...link,breakStrain:.05}:link);
  spec.nodes.forEach((each,i)=>{const [x,,z]=each.position;each.velocity=[.3-2*z+(i%9>5?1.2:0)+.2*Math.sin(i),.5+x,1+2*x+.1*Math.cos(3*i)];});
  const host=createLatticeWorld(world,{steps:8,lattices:[{id:'sheet',spec,radius:.02}]});
  const told=()=>{
    const {linear,angular}=host.lattice('sheet').momentum(), all={linear:[...linear],angular:[...angular]};
    for(const {id} of world.admitted().concat(world.pose('chip')?[{id:'chip'}]:[])){
      const {mass,centerOfMass:c,linearVelocity:v,angularVelocity:w,worldInverseInertia:I}=world.rigidBodyKinematics(id), p=times(v,mass);
      const det=m=>m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
      all.linear=plus(all.linear,p);all.angular=plus(plus(all.angular,cross(c,p)),[0,1,2].map(k=>det(I.map((row,r)=>row.map((x,j)=>j===k?w[r]:x)))/det(I)));
    }
    return all;
  };
  const first=told();let broken=0;
  run(host,40,({lattices})=>{broken+=lattices.sheet.broken.length;});
  equal(broken,16,'the seam has given');equal(Math.max(...host.lattice('sheet').components()),1);
  const {nodes,spawn,energy}=host.piece('sheet',1), before=told();
  equal(nodes.length,18);equal(spawn.solid.shape.kind,'box');ok(energy.was>0&&energy.is>0);
  const {receipt,lattices}=host.step([],{spawns:[{body:'strip',like:'chip',...spawn}]},{sheet:{retire:nodes}});
  deepEqual(lattices.sheet.broken,[],'what has left is not broken');
  equal(receipt.spawns[0].body,'strip');deepEqual(host.peek('sheet').gone,nodes);
  const after=told();
  for(const what of ['linear','angular'])for(const other of [first,before])ok(Math.max(...minus(after[what],other[what]).map(Math.abs))<3e-7,what+' momentum: '+minus(after[what],other[what]));
  ok(host.lattice('sheet').components().every((piece,i)=>piece===(nodes.includes(i)?-1:0)));
  ok(Math.abs(host.lattice('sheet').account()-host.lattice('sheet').state().ledger.external)<9,'and the account of the sheet goes on');
  // It goes on by itself, and meets the sheet it came from as anybody does.
  run(host,30);ok(world.pose('strip'));
  for(const bad of [()=>host.piece('sheet',5),()=>host.piece('rope',0),()=>rigidPiece([]),()=>rigidPiece([{mass:1,position:[0,0,0],velocity:[0,0,0]}],{radius:-1})])throws(bad,/lattice world/);
  // One bead alone is a ball.
  const one=rigidPiece([{mass:.5,position:[1,2,3],velocity:[1,0,0]}],{radius:.1,after:.5,gravity:[0,-10,0]});
  deepEqual([one.solid.shape,one.position,one.velocity,one.spin],[{kind:'sphere',radius:.1},[1.5,.75,3],[1,-5,0],[0,0,0]]);
});

test('the zero of the World moves, and what lies on it does not',async()=>{
  const make=async()=>{
    const world=await worldOf([{id:'thing',mode:'fixed',shape:ball(.3),position:[0,3,0]},{id:'load',mode:'dynamic',shape:ball(.05),density:.1/volume(.05),position:[-.48,3.45,-.48]}]);
    return {world,host:createLatticeWorld(world,{steps:8,lattices:[{id:'sheet',spec:sheet([-.48,3.5,-.48],{pinned:[16]}),radius:.025,friction:.5,attach:[{node:0,body:'load',point:[0,.05,0]}]}]})};
  };
  const still=await make(), moved=await make(), origins=new Map([[10,[3,0,-2]],[18,[3,2,-2]],[26,[-40,-1,7]]]), pin=t=>[.48+.3*Math.sin(t/20),3.5,-.48];
  let origin=[0,0,0], apart=0;
  // Forty ticks: folds make much of little, and the World tells places in single numbers.
  for(let t=0;t<40;t++){
    origin=origins.get(t)??origin;
    still.host.step([],{},{sheet:{pins:[{node:16,position:pin(t)}]}});
    moved.host.step([],origins.has(t)?{origin}:{},{sheet:{pins:[{node:16,position:minus(pin(t),origin)}]}});
    const there=still.host.peek('sheet').positions, here=moved.host.peek('sheet').positions;
    there.forEach((v,i)=>{apart=Math.max(apart,Math.abs(v-here[i]-origin[i%3]));});
    if(t<10)equal(apart,0);
    if(t===10)ok(apart<1e-14,'in the tick that moves it nothing else has changed: '+apart);
  }
  ok(apart<1e-4,'over three moves, the two sheets are apart by '+apart);
  const a=still.host.lattice('sheet'), b=moved.host.lattice('sheet');
  near(b.account(),a.account(),1e-6,'the account of the one that was moved');ok(Math.abs(b.state().ledger.reframed)>1e-3,'heights are told from elsewhere');
  ok(moved.host.report().sides[0].worstResidual.momentum.every(left=>left<1e-13));
});

test('what is kept goes on to the bit, a step that is refused moves nobody, and what is tied can be let go',async()=>{
  const bodies=[{id:'post',mode:'fixed',shape:box(.05,.5,.05),position:[0,3,0]},{id:'load',mode:'dynamic',shape:box(.08,.08,.08),density:60,position:[.5,2.6,0]},{id:'walker',mode:'kinematic',shape:ball(.12),position:[0,2.7,1.5]}];
  const source={format:'this.world/1',scene:{version:'2',nodes:[...bodies.map(({id,position})=>({id,position,primitive:{kind:'box',width:.1,height:.1,depth:.1}})),{id:'who',position:[0,0,.6],primitive:{kind:'box',width:.1,height:.1,depth:.1}}]},
    simulation:{actors:[{id:'who',speed:2}],paths:[{id:'walker',keys:[{tick:0,position:[0,2.7,1.5]},{tick:90,position:[0,2.7,-1]}]}],bodies:bodies.map(({position,...body})=>body)}};
  const config={steps:8,lattices:[
    {id:'flag',spec:sheet([-.4,1.9,.3],{across:[1,0,0],along:[0,-1,0],columns:14,rows:28,spacing:.06,pinned:Array.from({length:14},(_,i)=>i),air:{density:1.2,friction:.05}}),radius:.025,friction:.3},
    {id:'rope',spec:ropeLattice({dt:1/480,gravity:[0,-G,0],segments:12,from:[0,3.45,.08],direction:[.5,-.8,0],spacing:.075,mass:.01,stiffness:600,damping:.3,bend:1e-4}),radius:.015,friction:.4,attach:[{node:0,body:'load',point:[-.08,.08,0]}]},
  ]};
  // One end of the rope is tied to the load, the other to the post while the host says so.
  const both=[{node:0,body:'load',point:[-.08,.08,0]}], given=t=>({flag:{wind:[0,0,-2*Math.sin(t/15)]},rope:{attach:both,forces:t<50?[{node:12,force:[0,1,0]}]:[]}}), commands=t=>[{actor:'who',observedAt:t,move:[0,-1]}];
  const world=await createWorld(source), host=createLatticeWorld(world,config), hits={flag:0,rope:0};
  const go=(world,host,t)=>host.step(commands(t),{},given(t));
  for(let t=0;t<40;t++){const {lattices}=go(world,host,t);for(const id in hits)hits[id]+=Math.abs(lattices[id].given[2])>1e-4?1:0;}
  ok(hits.flag>10,'somebody walks into the flag: '+hits.flag);
  // Taken in the middle, both of them; put back; and on.
  const saved=JSON.parse(JSON.stringify(host.checkpoint())), other=await createWorld(source,{snapshot:world.checkpoint()}), again=createLatticeWorld(other,config,{checkpoint:saved});
  equal(again.tick,40);
  const whole=(world,host)=>JSON.stringify([host.checkpoint(),world.visible()]);
  for(let t=40;t<75;t++){
    if(t===50){
      // The World says no, then a lattice does: nothing has moved, and the same step can be made again.
      const before=whole(world,host);
      throws(()=>host.step([{actor:'nobody',observedAt:t,move:[0,0]}],{},given(t)),/actor|command|intent/i);
      throws(()=>host.step(commands(t),{},{...given(t),rope:{attach:both,forces:[{node:99,force:[0,0,0]}]}}),/force/);
      throws(()=>host.step(commands(t),{},{...given(t),rope:{attach:[{node:0,body:'post',point:[0,0,0]}]}}),/pushed/);
      throws(()=>host.step(commands(t),{},{...given(t),sail:{}}),/sail/);
      equal(whole(world,host),before);
    }
    go(world,host,t);go(other,again,t);
    equal(whole(other,again),whole(world,host),'tick '+t);
  }
  // Let go, the load falls away from the rope.
  const gap=()=>Math.hypot(...minus(node(host,'rope',0),plus(world.pose('load').position,[-.08,.08,0])));
  ok(gap()<.2);for(let t=75;t<110;t++)host.step(commands(t),{},{flag:{},rope:{attach:[]}});
  ok(gap()>.3||world.pose('load').position[1]<.2,'let go: '+gap());
  // Somebody else steps the World: that is seen.
  world.step();throws(()=>host.step(),/stepped by someone else/);
  for(const [bad,why] of [[{lattices:[]},/lattices/],[{steps:0,lattices:config.lattices},/steps/],[{steps:4,lattices:config.lattices},/steps every/],[{steps:8,lattices:[config.lattices[0],config.lattices[0]]},/two of them/],
    [{steps:8,lattices:[{...config.lattices[1],spec:{...config.lattices[1].spec,links:config.lattices[1].spec.links.map(link=>({...link,stiffness:60000}))}}]},/it needs \d+/],[{steps:8,lattices:[{...config.lattices[1],radius:-1}]},/contact/],[{steps:8,lattices:[{...config.lattices[1],attach:[{node:0,body:'load'}]}]},/attachment/]])throws(()=>createLatticeWorld(world,bad),why,JSON.stringify(why.source));
});

test('a body that no longer receives a normal impulse takes no friction either',()=>{
  // A fixed obstacle turns a bead away from a dynamic sphere. Observe only
  // the body's channel, independently of the pushes taken by fixed scenery.
  const bodies=[[.18,0,0],[.1,.08,0]].map((position,i)=>({kind:'body',id:'s'+i,shape:ball(.05),rotation:[0,0,0,1],
    position,velocity:[0,0,0],center:position,mass:1,spin:[0,0,0],inverse:[[1000,0,0],[0,1000,0],[0,0,1000]]}));
  const net={mass:[1],nodes:1,pinned:[0],gone:[0],position:[0,0,0],ahead:[10,4,0]};
  for(const blocked of [false,true]){
    const world={since:0,left:.01,areas:new Map(),around:()=>bodies.slice(0,blocked?2:1),find:id=>id==='s0'?0:-1,body:k=>bodies[k]};
    const bank=()=>({momentum:new Float64Array(3*257),'angular momentum':new Float64Array(3*257)});
    const onBody=bank();
    bodiesOnLattice({radius:.05,friction:.5}).exchange(net,world,.01,bank(),onBody);
    const [normal,tangent]=onBody.momentum;
    near(normal,blocked?0:1,1e-12);
    ok(Math.abs(tangent)<=.5*normal+1e-12,'friction must stay inside the final Coulomb cone');
    if(!blocked)ok(tangent>0);
  }
});
