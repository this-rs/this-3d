import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';
import {resolveCinematicCamera} from '@this-rs/3d/cinematic';
import {solveTwoBoneIk} from '@this-rs/3d/inverse-kinematics';
import {DT,GAP,HALF,SKIN,TOLERANCE,about,near,random,slab,sole,step,world} from '../support/actor-fixture.mjs';

// The contract these tests hold is docs/actor-locomotion.md.

test('ten thousand ticks straight ahead: never blocked, exactly speed × dt every tick, and one height',async t=>{
  for(const [name,bodies,speed,from,top] of [['the implicit floor',[],.12,-10,0],['a fixed box',[{id:'floor',at:[0,-.25,0],half:[60,.25,60]}],.3,-25,0],
    ['a fixed box above the floor',[{id:'floor',at:[0,.75,0],half:[60,.25,60]}],.3,-25,1]]){
    const w=await world(t,{bodies,actors:[{id:'p',at:[from,top,0],speed}]}), heights=new Set();
    let x=w.pose('p').position[0], wrong=0, blocked=0;
    for(let i=0;i<10000;i++){
      const e=step(w,{p:[1,0]}).p, expected=Math.fround(x+speed*DT);
      if(e.position[0]!==expected)wrong++;
      if(e.blocked||!e.grounded)blocked++;
      x=e.position[0];
      if(i>0)heights.add(e.position[1]);
    }
    deepEqual({wrong,blocked,heights:heights.size},{wrong:0,blocked:0,heights:1},name);
    near([...heights][0],top+GAP+HALF+.35,TOLERANCE,'height on '+name);
    near(x,from+10000*speed*DT,.02,'way walked on '+name);
  }
});

test('the sole of an actor stays 20 mm above its support, idle, walking and across seams',async t=>{
  const table=[
    ['idle on the floor',{},[0,0,0],[0,0],0],
    ['walking on the floor',{},[-3,0,0],[1,0],0],
    ['walking on one box',{bodies:[{id:'a',at:[0,.5,0],half:[4,.5,4]}]},[-3,1,0],[1,0],1],
    ['walking over a seam',{bodies:[{id:'a',at:[-1,.5,0],half:[1,.5,1]},{id:'b',at:[1,.5,0],half:[1,.5,1]}]},[-.8,1,-.5],[1,0],1],
    ['over a seam slowly, there and back',{bodies:[{id:'a',at:[-1,.5,0],half:[1,.5,1]},{id:'b',at:[1,.5,0],half:[1,.5,1]}]},[-.06,1,0],i=>[i<120?1:-1,0],1,.06],
    ['walking over many seams, askew',{bodies:Array.from({length:120},(_,i)=>({id:'t'+i,at:[(i%12)*.7-4,.15,Math.floor(i/12)*.7-3],half:[.35,.15,.35]}))},[-3.6,.3,-2.6],[.8,.55],.3],
    ['walking on a box flush with the floor',{bodies:[{id:'a',at:[0,-.25,0],half:[60,.25,60]}]},[-3,0,-3],[.7,.7],0]];
  for(const [name,scene,at,move,top,speed=2] of table){
    const w=await world(t,{...scene,actors:[{id:'p',at,speed}]});
    let low=Infinity,high=-Infinity,jump=0,last=sole(w.pose('p').position,top);
    const heights=new Set();
    for(let i=0;i<(speed<1?240:name==='walking over a seam'?50:120);i++){
      const e=step(w,{p:typeof move==='function'?move(i):move}).p, gap=sole(e.position,top);
      equal(e.blocked,false,name+', tick '+i);equal(e.grounded,true,name);
      low=Math.min(low,gap);high=Math.max(high,gap);jump=Math.max(jump,Math.abs(gap-last));last=gap;
      if(i>0)heights.add(e.position[1]);
    }
    equal(heights.size,1,name+': on level ground the height does not change by a bit');
    near(low,GAP,TOLERANCE,name+', lowest');near(high,GAP,TOLERANCE,name+', highest');ok(jump<=TOLERANCE,name+', largest change in a tick: '+jump);
  }
  // Tiles of a height field, across their common edge, against the height that was given.
  const physics=await PhysicsWorld.create();t.after(()=>physics.dispose());
  const cells=8,size=8,ground=x=>1+.3*x,heights=ox=>Float32Array.from({length:(cells+1)**2},(_,k)=>ground(ox+Math.floor(k/(cells+1))*size/cells));
  for(const ox of [-8,0])physics.addTerrainTile('t'+ox,{cells,size,origin:[ox,0,-4],heights:heights(ox)});
  physics.addActor('p',0,0);physics.resizeActor('p',.35);
  physics.pets.get('p').body.setTranslation({x:-3,y:ground(-3)+.35*Math.hypot(1,.3)+HALF+GAP,z:.2},true);physics.refreshQueries();
  for(let i=0;i<200;i++){
    const move=physics.movePetDelta('p',2*DT,-.0027,.3*DT);physics.step();
    const {x,y}=physics.getPosition('p');
    equal(move.blocked,false,'tile tick '+i);
    near(y-HALF-.35*Math.hypot(1,.3)-ground(x),GAP,TOLERANCE,'above the tiles at x = '+x);
  }
});

test('an actor walks to the same bits whatever the others do, on the scene of issue 340',async t=>{
  for(const floor of [true,false]){
    let reference;
    for(const speed of [0,2,3,4,6]){
      const w=await world(t,{bodies:floor?[{id:'ground',at:[0,-.25,0],half:[30,.25,30]}]:[],
        actors:[{id:'a',at:[-4,0,0],radius:.3},{id:'b',at:[-4,0,3],radius:.3,speed}]});
      const path=[],blocked=[];
      for(let i=0;i<240;i++){const {a}=step(w,{a:[1,0],b:[0,1]});path.push(a.position);if(a.blocked)blocked.push(i);}
      deepEqual(blocked,[],`floor ${floor}, other at ${speed} m/s`);
      near(path.at(-1)[0],4,1e-4,'where it ends');
      reference??=path;deepEqual(path,reference,`floor ${floor}, other at ${speed} m/s`);
    }
  }
});

test('the same holds along walls, over slopes, seams and stairs made of many bodies',async t=>{
  const row=(n,make)=>Array.from({length:n},(_,i)=>make(i));
  const courses={
    'a box flush with the floor':[[{id:'f',at:[0,-.25,0],half:[50,.25,50]}],[0,0,0]],
    'walls of boxes':[[...row(14,i=>({id:'n'+i,at:[i-6.5,.6,2.5],half:[.5,.6,.25]})),...row(14,i=>({id:'s'+i,at:[i-6.5,.6,-2.5],half:[.5,.6,.25]})),...row(6,i=>({id:'e'+i,at:[4,.6,i-2.5],half:[.25,.6,.5]}))],[0,0,0]],
    'a slope of tiles':[row(12,i=>({id:'t'+i,at:[(i-6)*Math.cos(.35),(i-6)*Math.sin(.35)+2.2,0],half:[.5,.1,6],q:about([0,0,1],.35)})),[0,3.5,0]],
    stairs:[row(14,i=>({id:'t'+i,at:[i*.6-2,.09*(i+1),0],half:[.3,.09*(i+1),5]})),[-3.2,0,0]]};
  for(const [name,[bodies,at]] of Object.entries(courses)){
    let reference;
    // The last world holds the same bodies, declared the other way round.
    for(const [speed,given] of [[0,bodies],[2,bodies],[9,bodies],[0,bodies.toReversed()]]){
      const others=[[30,0,0],[-30,0,5],[0,0,30]].map((place,i)=>({id:'o'+i,at:place,speed}));
      const w=await world(t,{bodies:given,actors:[{id:'p',at},...others]}),r=random(5),path=[];
      let move=[1,0];
      for(let i=0;i<700;i++){
        if(i%45===0){const [x,,z]=w.pose('p').position,a=Math.hypot(x,z)>6?Math.atan2(-z,-x)+r(-.5,.5):r(0,2*Math.PI);move=[.999*Math.cos(a),.999*Math.sin(a)];}
        path.push(step(w,{p:move,...Object.fromEntries(others.map((o,j)=>[o.id,[.99*Math.cos(i*.03+j),.99*Math.sin(i*.03+j)]]))}).p.position);
      }
      reference??=path;
      equal(path.findIndex((p,i)=>p.some((v,k)=>v!==reference[i][k])),-1,`${name}, others at ${speed} m/s${given===bodies?'':', bodies declared in reverse'}: first tick that differs`);
    }
  }
});

test('an actor comes to rest in a corner, and what it meets at one instant acts in an order of its own',async t=>{
  // Two walls that open at 135°, mirror images about the line it walks on: both are met at the same instant.
  const walls=[1,-1].map(side=>({id:side>0?'left':'right',at:[2+.1*Math.cos(.39)+Math.sin(.39)*-1.5,1,side*(1.5*Math.cos(.39)+.1*Math.sin(.39))],half:[.1,1,1.5],q:about([0,1,0],side*-.39)}));
  const paths=[];
  for(const bodies of [walls,walls.toReversed()]){
    const w=await world(t,{bodies,actors:[{id:'p',at:[0,0,0]}]}),path=[];
    for(let i=0;i<120;i++)path.push(step(w,{p:[1,0]}).p.position);
    paths.push(path);
  }
  deepEqual(paths[0],paths[1]);
  ok(paths[0].at(-1)[0]>1.6&&paths[0].at(-1)[0]<1.62,'it reached them: '+paths[0].at(-1));
  deepEqual(paths[0].slice(-60),Array(60).fill(paths[0].at(-1)),'and does not move any more');
  // Two boulders overhead, mirror images as well: a jump meets both with the head at one instant.
  const boulders=[1,-1].map(side=>({id:side>0?'near':'far',at:[.4,2.9,side*.5],shape:{kind:'sphere',radius:1.5}})),jumps=[];
  for(const bodies of [boulders,boulders.toReversed()]){
    const w=await world(t,{bodies,actors:[{id:'p',at:[0,0,0],jumpSpeed:5}]}),path=[];
    for(let i=0;i<60;i++)path.push(step(w,{p:[1,0]},{p:{jump:i===2}}).p);
    ok(path.some(e=>e.ceilingHit),'the head meets them');jumps.push(path);
  }
  deepEqual(jumps[0],jumps[1]);
});

test('a ledge is climbed up to the same height at any speed, without a jump in height, and is reported as an obstacle meanwhile',async t=>{
  const over=async(h,speed,radius=.35)=>{
    const w=await world(t,{bodies:[{id:'s',at:[3,h/2,0],half:[1.5,h/2,2]}],actors:[{id:'p',at:[1.35-radius,0,0],radius,speed}]});
    let last=w.pose('p').position,rise=0,blocked=0,top=false;
    for(let i=0;i<Math.ceil(1/speed/DT)+90&&!top;i++){
      const e=step(w,{p:[1,0]}).p;
      rise=Math.max(rise,e.position[1]-last[1]-speed*DT);if(e.blocked)blocked++;last=e.position;
      top=e.position[0]>1.6;
    }
    return {top,rise,blocked,height:sole(last,h,radius)};
  };
  for(const [radius,most] of [[.15,.28],[.35,.36],[.6,.49]])for(const speed of [.5,2,6]){
    const last=await over(most,speed,radius);
    ok(last.top,`${most} m with a radius of ${radius} m at ${speed} m/s`);
    near(last.height,GAP,TOLERANCE,'height on top');
    // Never more than the walk itself, and the 10 mm between leaning on an edge and standing on it.
    ok(last.rise<=GAP-SKIN+TOLERANCE,'rise in a tick beyond the walk: '+last.rise);ok(last.blocked>0,'the ledge is an obstacle while it is climbed');
    equal((await over(most+.03,speed,radius)).top,false,`${most+.03} m with a radius of ${radius} m at ${speed} m/s`);
  }
  equal((await over(.1,2)).blocked,0,'a low step is walked over');
  // There is no standing on a ledge under a beam that leaves no room…
  const beam=async(h,clear)=>{
    const w=await world(t,{bodies:[{id:'s',at:[3,h/2,0],half:[1.5,h/2,2]},{id:'l',at:[3,h+clear+.2,0],half:[1.5,.2,2]}],actors:[{id:'p',at:[1.1,0,0],speed:.3}]});
    for(let i=0;i<300;i++)step(w,{p:[1,0]});
    return w.pose('p').position[0]>1.6;
  };
  equal(await beam(.33,1.05),false);
  // …and there is as soon as the capsule fits, though not with the height of a full step above it.
  equal(await beam(.33,1.135),true);
});

test('slopes: held to 45°, climbed to 60°, and only what stops a walk is reported as blocked',async t=>{
  for(const degrees of [10,30,44]){
    const angle=degrees*Math.PI/180,w=await world(t,{bodies:[slab('s',angle,{at:[0,5,0]})],actors:[{id:'p',at:[0,5+.35*(1/Math.cos(angle)-1)+.01,0]}]});
    step(w);const start=w.pose('p').position;
    for(let i=0;i<120;i++)step(w);
    deepEqual(w.pose('p').position,start,`idle on ${degrees}°`);
    for(const [move,way] of [[[1,0],Math.cos(angle)**2],[[-1,0],-1]]){
      const before=w.pose('p').position;
      for(let i=0;i<30;i++){
        const e=step(w,{p:move}).p;
        equal(e.blocked,false,`${degrees}°, ${move}`);
        near(e.position[1]-HALF-.35/Math.cos(angle)-5-e.position[0]*Math.tan(angle),GAP,TOLERANCE,`above ${degrees}°`);
      }
      near(w.pose('p').position[0]-before[0],way,.005,`way on ${degrees}°, ${move}`);
    }
  }
  const climbs=async degrees=>{
    const angle=degrees*Math.PI/180,w=await world(t,{bodies:[slab('s',angle,{at:[0,5,0]})],actors:[{id:'p',at:[-.5,5-.5*Math.tan(angle)+.35*(1/Math.cos(angle)-1)+.01,0]}]});
    step(w);const start=w.pose('p').position[1];let idle=0;
    for(let i=0;i<30;i++)step(w);
    idle=w.pose('p').position[1]-start;
    const low=w.pose('p').position[1];
    for(let i=0;i<30;i++)step(w,{p:[1,0]});
    return {idle,up:w.pose('p').position[1]-low};
  };
  const steep=await climbs(55),wall=await climbs(62);
  ok(steep.idle<-.02&&steep.up>.2,JSON.stringify(steep));ok(wall.idle<-.02&&wall.up<.01,JSON.stringify(wall));
});

test('an actor keeps its height under something that leans over it',async t=>{
  // A slab leaning at 50° over the floor: the head meets it before the foot does.
  const angle=50*Math.PI/180,w=await world(t,{bodies:[{id:'s',at:[1.2+.1*Math.sin(angle),1.2+.1*Math.cos(angle),0],half:[2,.1,3],q:about([0,0,1],-angle)}],actors:[{id:'p',at:[-1,0,0]}]});
  for(let i=0;i<200;i++){
    const e=step(w,{p:i<120?[1,0]:[.6,.7]}).p;
    near(sole(e.position,0),GAP,TOLERANCE,'tick '+i);
  }
  ok(w.pose('p').position[2]>.5,'it goes along the slab: '+w.pose('p').position);
});

test('between two banks too steep to stand on, an actor goes along the edge where they meet',async t=>{
  // 69° on either side, and an edge that climbs at 29°.
  const banks=[-1,1].map(side=>{
    const [,,z,w]=about([0,0,1],.5),[x,,,v]=about([1,0,0],-side*1.2),q=[w*x,z*x,z*v,w*v],from=[0,-.1,side*1.5];
    const u=[q[1]*from[2]-q[2]*from[1],q[2]*from[0]-q[0]*from[2],q[0]*from[1]-q[1]*from[0]].map(c=>2*c);
    const off=[from[0]+q[3]*u[0]+q[1]*u[2]-q[2]*u[1],from[1]+q[3]*u[1]+q[2]*u[0]-q[0]*u[2],from[2]+q[3]*u[2]+q[0]*u[1]-q[1]*u[0]];
    return {id:'bank'+side,at:[off[0],3+off[1],off[2]],half:[2.9,.1,1.5],q};
  });
  const w=await world(t,{bodies:banks,actors:[{id:'p',at:[0,3.85,0]}]});
  for(let i=0;i<40;i++)step(w);
  const [x,y]=w.pose('p').position;
  for(let i=0;i<60;i++)step(w);
  ok(w.pose('p').position[0]<x-.03&&w.pose('p').position[1]<y-.01,'it slides down along the edge: '+w.pose('p').position);
  const low=w.pose('p').position;
  for(let i=0;i<60;i++)equal(step(w,{p:[1,0]}).p.blocked,false,'uphill, tick '+i);
  ok(w.pose('p').position[0]>low[0]+1.3&&w.pose('p').position[1]>low[1]+.7,'and walks up along it: '+w.pose('p').position);
});

test('a moving body carries what stands on it and pushes what is in its way, to the tenth of a millimetre',async t=>{
  const away=async(name,body,to,ticks,{at=[0,0,0],move=[0,0],check})=>{
    const w=await world(t,{bodies:[{...body,id:'m',path:[[0,body.at],[ticks,to]]}],actors:[{id:'p',at}]});
    step(w);const relative=()=>w.pose('p').position.map((v,k)=>v-w.pose('m').position[k]),first=relative();
    for(let i=1;i<ticks-1;i++){const e=step(w,{p:move}).p;check(e,relative().map((v,k)=>v-first[k]),i);}
    ok(true,name);
  };
  const still=name=>(e,off,i)=>{equal(e.grounded,true,name);ok(Math.hypot(...off)<=TOLERANCE,`${name}, tick ${i}: moved by ${off}`);};
  const plate=(at,half=[1.5,.1,1.5])=>({at,half});
  for(const speed of [1,3]){
    await away('sideways',plate([0,1,0]),[4,1,2],Math.round(Math.hypot(4,2)/speed*60),{at:[0,1.1,0],check:still(`sideways at ${speed} m/s`)});
    await away('up',plate([0,1,0]),[0,4,0],Math.round(3/speed*60),{at:[0,1.1,0],check:still(`up at ${speed} m/s`)});
    await away('down',plate([0,6,0]),[0,1,0],Math.round(5/speed*60),{at:[0,6.1,0],check:still(`down at ${speed} m/s`)});
    // A wall comes at it: 10 mm between them, whether it stands or walks into it.
    for(const move of [[0,0],[-1,0]])await away('wall',{at:[-1.5,1,0],half:[.1,1,2]},[2.5,1,0],Math.round(4/speed*60),{move,
      check:e=>{const wall=e.position[0]-.35;ok(wall-(-1.5+.1)>0);}});
  }
  const w=await world(t,{bodies:[{id:'wall',at:[-1.5,1,0],half:[.1,1,2],path:[[0,[-1.5,1,0]],[80,[2.5,1,0]],[200,[2.5,1,0]]]},{id:'stop',at:[2.2,1,0],half:[.2,1,2]},
    {id:'door',at:[0,1,6],half:[2,1,.1],path:[[0,[0,1,6]],[120,[8,1,6]]]}],actors:[{id:'p',at:[0,0,0]},{id:'q',at:[0,0,5.4]}]});
  let least=Infinity;
  for(let i=0;i<120;i++){
    const {p,q}=step(w),wall=w.pose('wall').position[0]+.1;
    if(p.position[0]<1.64-1e-3)least=Math.min(least,p.position[0]-.35-wall);
    ok(p.position[0]<=2-.35-SKIN+1e-4,'never into the fixed wall it is pushed against: '+p.position[0]);
    deepEqual([q.position[0],q.position[2]],[0,Math.fround(5.4)],'a door that slides past does not drag it');
  }
  near(least,SKIN,TOLERANCE,'distance to the wall that pushes');
  // A kinematic body that goes nowhere stops what another one carries.
  const lift=await world(t,{bodies:[{id:'plate',at:[-1.8,.1,0],half:[2.5,.1,1],path:[[0,[-1.8,.1,0]],[120,[.2,.1,0]]]},{id:'gate',at:[1.1,1.25,0],half:[.1,1,1],path:[[0,[1.1,1.25,0]]]}],actors:[{id:'p',at:[0,.2,0]}]});
  for(let i=0;i<110;i++)step(lift);
  near(lift.pose('p').position[0],1-.35-SKIN,TOLERANCE,'carried up to the gate');
  // A turning plate, which paths cannot describe: the host's own loop.
  const physics=await PhysicsWorld.create();t.after(()=>physics.dispose());
  physics.addRigidBody('t',{kinematic:true,shape:{kind:'cylinder',radius:3,halfHeight:.1},position:[0,1,0]});physics.attachActorAtFeet('p',2,1.1,0,.35);physics.refreshQueries();
  const plateBody=physics.props.get('t').body;
  for(let i=1;i<=240;i++){
    const angle=i*DT*1.2,[,y,,q]=about([0,1,0],angle);
    plateBody.setNextKinematicRotation({x:0,y,z:0,w:q});physics.movePetDelta('p',0,-.0027,0);physics.step();
    const p=physics.getPosition('p');
    near(Math.hypot(p.x-2*Math.cos(angle),p.z+2*Math.sin(angle)),0,5e-4,'on the turning plate, tick '+i);near(p.y,1.1+GAP+HALF+.35,TOLERANCE,'height on it');
  }
});

test('actors: head on they stop 10 mm apart at any speed, and one on top does not pin the other',async t=>{
  for(const speed of [1,4,12]){
    const w=await world(t,{bodies:[{id:'f',at:[0,-.25,0],half:[60,.25,60]}],actors:[{id:'a',at:[-2,0,0],speed},{id:'b',at:[2,0,0],speed}]});
    let least=Infinity;
    for(let i=0;i<160;i++){const {a,b}=step(w,{a:[1,0],b:[-1,0]});least=Math.min(least,b.position[0]-a.position[0]-.7);}
    ok(least>=SKIN-2e-3,`${speed} m/s: ${least}`);ok(least<.03);
  }
  const w=await world(t,{actors:[{id:'low',at:[-4,0,0],radius:.5,speed:1.5},{id:'top',at:[-4,1.42,0],radius:.3,speed:1.5}]});
  for(let i=0;i<200;i++){
    const {low,top}=step(w,{low:[1,0],top:[1,0]});
    equal(low.blocked,false,'the carrier, tick '+i);near(sole(low.position,0,.5),GAP,TOLERANCE,'the carrier');near(sole(top.position,1.42,.3),GAP,1e-3,'its passenger');
  }
  near(w.pose('low').position[0],1,1e-4,'way of the carrier');
  // On a lift that rises by more than a skin a tick, the one below still goes up with it.
  const lift=await world(t,{bodies:[{id:'plate',at:[0,1,0],half:[1,.1,1],path:[[0,[0,1,0]],[100,[0,5,0]]]}],actors:[{id:'low',at:[0,1.1,0],radius:.5},{id:'top',at:[0,2.52,0],radius:.3}]});
  for(let i=0;i<90;i++){
    const {low,top}=step(lift),floor=lift.pose('plate').position[1]+.1;
    if(i<3)continue;
    near(sole(low.position,floor,.5),GAP,TOLERANCE,'the one below, tick '+i);ok(top.position[1]-low.position[1]>.5+.3+2*HALF-1e-3,'the one on top stays out of it');
  }
});

test('an actor that has left the place where it was born is met where it is now, and not where it was',async t=>{
  const w=await world(t,{bodies:[{id:'f',at:[0,-.25,0],half:[60,.25,60]}],actors:[{id:'a',at:[-3,0,0],speed:2},{id:'b',at:[.2,0,0],speed:2}]});
  while(w.pose('b').position[0]<1.2)step(w,{b:[1,0]});
  // Were it still where it was born, one that has passed that place would only be leaving it, and would be let through.
  for(let i=0;i<200;i++)step(w,{a:[1,0]});
  const gap=w.pose('b').position[0]-w.pose('a').position[0]-.7;
  ok(gap>=SKIN-2e-3&&gap<.03,String(gap));
});

test('what reads the pose of an actor: a camera that follows it, a foot planted from its hip, a pressure plate',async t=>{
  const top=.3,w=await world(t,{bodies:Array.from({length:120},(_,i)=>({id:'t'+i,at:[(i%12)*.7-4,.15,Math.floor(i/12)*.7-3],half:[.35,.15,.35]})),actors:[{id:'p',at:[-3.6,top,-2.6]}]});
  const eyes=[],bends=[];let released=0;
  const camera={position:null,follow:{node:'p',offset:[-3,1.5,0]},target:null,lookAt:{node:'p',offset:[0,.3,0]},fov:null,shot:0};
  for(let i=0;i<150;i++){
    step(w,{p:i<40?[0,0]:[.8,.55]});
    const [x,y,z]=w.pose('p').position,view=resolveCinematicCamera(camera,id=>w.pose(id).position);
    eyes.push(view.position[1]);
    // The hip is fixed to the capsule, the ankle is planted 80 mm above the ground.
    const hip=[x,y+.33,z],leg=solveTwoBoneIk({root:hip,mid:[x+.08,hip[1]-.45,z],tip:[x+.05,hip[1]-.91,z],target:[x+.05,top+.08,z],pole:[1,0,0]});
    equal(leg.reached,true);bends.push(leg.bend);
    // A plate 25 mm thick: the foot of who stands on it is 20 mm above the ground.
    if(w.overlapBox({center:[x,top+.0125,z],halfExtents:[.5,.0125,.5],targets:['actors']}).hits.length!==1)released++;
  }
  const spread=list=>Math.max(...list)-Math.min(...list);
  ok(spread(eyes)<=TOLERANCE,'height of the camera: '+spread(eyes));
  ok(spread(bends)<=1e-3,'bend of the knee, radians: '+spread(bends));
  equal(released,0,'ticks at which the plate is not pressed');
});

test('at the level of the host: raised ground, the border of a terrain, a body born around an actor, pushing',async t=>{
  // Ground raised under an actor lifts it at once, by the height that was added.
  const physics=await PhysicsWorld.create();t.after(()=>physics.dispose());
  const tile=y=>({cells:4,size:8,origin:[-4,0,-4],heights:new Float32Array(25).fill(y)}),tick=(dx=0)=>{physics.refreshQueries();const move=physics.movePetDelta('p',dx,-.0027,0);physics.step();return move;};
  physics.addTerrainTile('t',tile(1));physics.attachActorAtFeet('p',0,1,0,.35);tick();
  physics.replaceTerrainTile('t',tile(1.25));tick();
  near(physics.getPosition('p').y,1.25+GAP+HALF+.35,TOLERANCE,'on the raised ground');
  // A seat that appears around it leaves it where it is; it can walk out.
  const before=physics.getPosition('p').y;
  physics.addRigidBody('seat',{fixed:true,shape:{kind:'box',halfExtents:[.3,.25,.3]},position:[.05,1.5,0]});
  for(let i=0;i<30;i++)tick();
  deepEqual([physics.getPosition('p').x,physics.getPosition('p').y],[0,before]);
  for(let i=0;i<60;i++)tick(2*DT);
  ok(physics.getPosition('p').x>1.9,'it walks out');
  // Past the border of a mesh there is nothing to stand on.
  const vertices=[],triangles=[];
  for(let i=0;i<5;i++)for(let j=0;j<5;j++)vertices.push(i-2,1,j-2);
  for(let i=0;i<4;i++)for(let j=0;j<4;j++){const a=i*5+j,b=a+5;triangles.push(a,a+1,b,b,a+1,b+1);}
  const w=await world(t,{terrain:{vertices,triangles},actors:[{id:'p',at:[1,1,0]}]});
  for(let i=0;i<120;i++)step(w,{p:[1,0]});
  ok(w.pose('p').position[1]<-2,'it fell: '+w.pose('p').position);
  // Nor is an actor that is under the border lifted through it.
  const under=await PhysicsWorld.create({terrain:{vertices:Float32Array.from(vertices),triangles:Uint32Array.from(triangles)}});t.after(()=>under.dispose());
  under.attachActorAtFeet('p',2.2,.4,0,.35);under.refreshQueries();
  for(let i=0,fall=0;i<60;i++){fall-=9.81*DT;if(under.movePetDelta('p',0,fall*DT,0).grounded)fall=0;under.step();}
  ok(under.getPosition('p').y<-1,'it falls from under the border: '+under.getPosition('p').y);
  // The host that names the height itself (movePet) gets the way it asks for too, beside another actor or not.
  const herd=await PhysicsWorld.create();t.after(()=>herd.dispose());
  herd.addActor('a',-5,0,.35);herd.addActor('b',-5,.72,.35);herd.refreshQueries();
  for(let i=0;i<300;i++){for(const id of ['a','b'])herd.movePet(id,2*DT,0);herd.step();}
  for(const [id,z] of [['a',0],['b',.72]]){const p=herd.getPosition(id);near(p.x,5,1e-3,'way of '+id);near(p.z,z,1e-3,'side of '+id);near(p.y,GAP+HALF+.35,TOLERANCE,'height of '+id);}
  // Pushing dynamic bodies is the host's choice, made on the controller.
  for(const pushes of [false,true]){
    const yard=await PhysicsWorld.create();t.after(()=>yard.dispose());
    yard.controller.setApplyImpulsesToDynamicBodies(pushes);yard.controller.setCharacterMass(70);
    yard.addRigidBody('crate',{shape:{kind:'box',halfExtents:[.3,.3,.3]},position:[1.2,.3,0],density:100});yard.attachActorAtFeet('p',0,0,0,.35);
    let blocked=0;
    for(let i=0;i<120;i++){yard.refreshQueries();if(yard.movePetDelta('p',2*DT,-.0027,0).blocked)blocked++;yard.step();}
    const crate=yard.getRigidPose('crate').position[0];
    ok(pushes?crate>1.6:Math.abs(crate-1.2)<1e-3&&blocked>60,`pushes ${pushes}: crate at ${crate}, blocked ${blocked}`);
  }
});

test('while it looks for its way an actor asks the backend about a place once, whatever stands around it',async()=>{
  const {default:backend}=await import('@dimforge/rapier3d-compat'), {loadCorpus}=await import('../examples/load-budget/corpus.mjs');
  const world=await createWorld(loadCorpus(1)), own=backend.Collider.prototype.projectPoint, walkers=['walker-0','walker-1'];
  let asked=0,again=0,seen=new Set();
  backend.Collider.prototype.projectPoint=function(place,...rest){
    const key=[this.handle,...['x','y','z'].map(axis=>Object.is(place[axis],-0)?'-0':place[axis])].join(':');
    asked++;if(seen.has(key))again++;seen.add(key);
    return own.call(this,place,...rest);
  };
  try{
    for(let tick=0;tick<200;tick++){
      seen=new Set();
      world.step(walkers.map((actor,n)=>({actor,observedAt:world.tick,move:[.99*Math.cos(tick/40+n),.99*Math.sin(tick/40+n)]})));
    }
    equal(again,0);
    ok(asked>2000&&asked<200*100,asked+' questions in 200 ticks');
  }finally{backend.Collider.prototype.projectPoint=own;world.dispose();}
});
