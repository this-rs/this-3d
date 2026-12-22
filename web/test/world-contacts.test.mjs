import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector} from '@this-rs/3d/world-inspect';

const DT=1/60, G=9.81;
const box=(width,height,depth)=>({kind:'box',width,height,depth}), half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const sum=list=>list.reduce((total,value)=>total+value,0), norm=v=>Math.hypot(...v);
const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const nearAll=(a,b,limit,label)=>a.forEach((value,i)=>near(value,b[i],limit,label+'['+i+']'));
// A document from rows `id: {position, shape, …}`: every one a body with the primitive of its shape.
function document(rows,{simulation={},nodes=[]}={}){
  const primitive=shape=>shape.kind==='box'?box(...shape.halfExtents.map(v=>2*v)):shape.kind==='sphere'?{kind:'sphere',radius:shape.radius}:{kind:'sphere',radius:.1};
  return {format:'this.world/1',scene:{version:'2',nodes:[...Object.entries(rows).map(([id,{position,quaternion,shape}])=>({id,position,...(quaternion?{quaternion}:{}),primitive:primitive(shape)})),...nodes]},
    simulation:{...simulation,bodies:Object.entries(rows).map(([id,{position,quaternion,mode='dynamic',...body}])=>({id,mode,...body}))}};
}
const made=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const awake={canSleep:false};
const between=(world,a,b)=>world.contacts().contacts.filter(row=>row.a.id===a&&row.b.id===b);

test('at rest, the contacts carry the weight of what stands on them: on a body, on the flat ground, on a relief',async t=>{
  // Two stacks of three boxes of different weights: one on the implicit ground, one on a terrain; and a box on a wide slab.
  const cube=(x,y,h,density)=>({position:[x,y,0],shape:half(h,h,h),density,...awake});
  const rows={low:cube(0,.3,.3,2),mid:cube(0,.8,.2,3),top:cube(0,1.1,.1,8),slab:{position:[8,.25,0],shape:half(3.5,.25,1),mode:'fixed'},guest:cube(8,.7,.2,5)};
  const mass=(h,density)=>8*h*h*h*density, weight={low:mass(.3,2),mid:mass(.2,3),top:mass(.1,8),guest:mass(.2,5)};
  const relief={vertices:[-20,0,-20,20,0,-20,-20,0,20,20,0,20],triangles:[0,2,1,1,2,3]};
  for(const terrain of [undefined,relief]){
    const world=await made(t,document(rows,terrain&&{simulation:{terrain}}),{contacts:true});
    for(let tick=0;tick<240;tick++)world.step();
    const {tick,solved,contacts,truncated}=world.contacts();
    deepEqual([tick,solved,truncated],[240,true,false]);
    // Bodies by name, and the ground last; every row goes from the first to the second.
    deepEqual(contacts.map(({a,b})=>[a.id,b.id,b.kind]),[['guest','slab','body'],['low','mid','body'],['low','ground','terrain'],['mid','top','body']]);
    const [guest,lower,ground,upper]=contacts;
    // Newton's own account: what is above, times g, times the length of a step. The impulse is what `b` received.
    near(upper.impulse[1],weight.top*G*DT,2e-6,'mid → top');
    near(lower.impulse[1],(weight.top+weight.mid)*G*DT,2e-6,'low → mid');
    near(ground.impulse[1],-(weight.top+weight.mid+weight.low)*G*DT,4e-6,'low → ground');
    near(guest.impulse[1],-weight.guest*G*DT,2e-6,'guest → slab');
    for(const {impulse,points,asleep} of contacts){
      equal(asleep,undefined);
      near(Math.hypot(impulse[0],impulse[2]),0,1e-5,'nothing sideways');
      // The four corners; on a mesh, also where an edge between two triangles crosses the face.
      ok(points.length===4||(points.length<=8&&!('impulse' in points[0])),points.length+' points');
      // Neighbouring triangles, and two equal faces, share corners: each is told once.
      ok(points.every(({position:p},i)=>points.every(({position:q},j)=>j<=i||Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])>1e-4)),'a corner told twice');
      for(const {normal} of points)deepEqual(normal.map(v=>Math.round(v*1e3)/1e3+0),[0,Math.sign(impulse[1]),0]);
    }
    // The points are the corners of the smaller face, on the surface they are on.
    const corners=(row,h,x,y)=>{
      for(const [sx,sz] of [[1,1],[1,-1],[-1,1],[-1,-1]])ok(row.points.some(({position:p})=>Math.abs(p[0]-x-sx*h)<2e-3&&Math.abs(p[2]-sz*h)<2e-3&&Math.abs(p[1]-y)<2e-3),'a corner at '+[x+sx*h,y,sz*h]);
    };
    corners(upper,.1,0,1);corners(lower,.2,0,.6);corners(ground,.3,0,0);corners(guest,.2,8,.5);
    // Between two convex shapes the impulse is told point by point as well; on the ground and on the wide slab, which are meshes, in total only.
    for(const row of [lower,upper])near(sum(row.points.map(point=>point.impulse)),row.impulse[1],1e-7,'the points add up');
    for(const row of [ground,guest])ok(row.points.every(point=>!('impulse' in point)));
  }
});

test('every impulse the solver gave is told: without friction, each body\'s momentum changes by its contacts and its weight',async t=>{
  // A steep trough far above the ground, without friction, and shapes of every kind dropped in it. Its panels are
  // convex boxes; the walls in front and behind are wider than three metres, which the engine keeps as meshes.
  const turned=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)];
  const shapes=[{kind:'sphere',radius:.25},half(.25,.2,.15),{kind:'capsule',radius:.15,halfHeight:.2},{kind:'cylinder',radius:.2,halfHeight:.15},
    {kind:'compound',parts:[{shape:{kind:'sphere',radius:.15},position:[-.2,0,0]},{shape:half(.12,.12,.12),position:[.2,0,0]}]}];
  const total={sure:0,doubtful:0,worst:0,largest:0,off:0,rows:0,meshes:0,inexact:0};
  for(const [restitution,wall] of [[.4,4],[0,4],[.8,4],[.2,2.9]]){
    const slick={friction:0,restitution};
    const rows={left:{position:[-1.2,20,0],quaternion:turned(-.7),shape:half(1.5,.1,2),mode:'fixed',...slick},right:{position:[1.2,20,0],quaternion:turned(.7),shape:half(1.5,.1,2),mode:'fixed',...slick},
      back:{position:[0,20,-1.6],shape:half(wall,wall,.1),mode:'fixed',...slick},front:{position:[0,20,1.6],shape:half(wall,wall,.1),mode:'fixed',...slick}};
    for(let i=0;i<15;i++)rows['p'+String(i).padStart(2,'0')]={position:[(i%3-1)*.7,21+Math.floor(i/3)*.8,(i%2-.5)*.6],shape:shapes[i%5],density:1+i%4,...slick,...awake};
    const world=await made(t,document(rows),{contacts:true});
    for(let tick=0;tick<240;tick++){
      const live=Object.keys(rows).filter(id=>id.startsWith('p')&&world.pose(id)), before=new Map(live.map(id=>[id,world.rigidBodyKinematics(id)]));
      world.step();
      const received=new Map(live.map(id=>[id,[0,0,0]])), unsure=new Set();
      for(const {a,b,impulse,exact,points} of world.contacts().contacts){
        const mesh=points.some(point=>!('impulse' in point));
        total.rows++;total.meshes+=mesh;total.inexact+=!exact;
        ok(exact||mesh,'between convex shapes nothing is in doubt');
        for(const [who,sign] of [[a,-1],[b,1]]){
          if(!exact)unsure.add(who.id);
          if(received.has(who.id))impulse.forEach((value,i)=>received.get(who.id)[i]+=sign*value);
        }
      }
      for(const id of live){
        if(!world.pose(id))continue;
        const {mass,linearVelocity:from}=before.get(id), {linearVelocity:to}=world.rigidBodyKinematics(id), gave=received.get(id);
        const change=to.map((value,i)=>mass*(value-from[i])), owed=[gave[0],gave[1]-mass*G*DT,gave[2]], missing=norm(change.map((value,i)=>value-owed[i]));
        total.largest=Math.max(total.largest,norm(change));
        if(unsure.has(id)){total.doubtful++;total.off+=missing>1e-3;}
        else{total.sure++;total.worst=Math.max(total.worst,missing);}
      }
    }
  }
  const told=JSON.stringify(total);
  ok(total.sure>10_000&&total.rows>15_000&&total.meshes>700&&total.largest>1,told);
  // In newton-seconds: what is told as exact is the solver's own number, in single precision, tick after tick.
  ok(total.worst<1e-6,told);
  // The backend's total on a mesh can count a point it left out this time. Those rows say so, and some of them are indeed off.
  ok(total.off>0&&total.doubtful<total.sure/10,told);
});

test('a bounce gives m(1+e)v, and friction is what remains: the backend tells its coefficient nowhere, its effect everywhere',async t=>{
  // Dropped 1.25 m on a pad of the same restitution.
  const rows={pad:{position:[0,.25,0],shape:half(1,.25,1),mode:'fixed',restitution:.8},ball:{position:[0,2,0],shape:{kind:'sphere',radius:.25},restitution:.8,...awake},
    base:{position:[6,.25,0],shape:half(2.5,.25,1),mode:'fixed',friction:.6},puck:{position:[5,.6,0],shape:half(.2,.1,.2),friction:.2,...awake}};
  const source=document(rows), world=await made(t,source,{contacts:true});
  let given=0, fall=0, rise=0;
  for(let tick=0;tick<90&&!(rise>0);tick++){
    const {linearVelocity:[,before]}=world.rigidBodyKinematics('ball');
    world.step();
    const {linearVelocity:[,after]}=world.rigidBodyKinematics('ball'), [row]=between(world,'ball','pad');
    if(row){given+=-row.impulse[1];fall||=-before;}
    if(given&&after>0)rise=after;
  }
  const {mass}=world.rigidBodyKinematics('ball');
  near(fall,Math.sqrt(2*G*1.25),.2,'falls at √(2gh)');
  near(rise/fall,.8,.02,'restitution');
  // The weight acts during those steps too; the rest is the bounce.
  near(given,mass*(fall+rise),.02*given,'m(1+e)v');

  // A puck thrown along the base: its impulse is straight up, and what slows it is not in it.
  for(let tick=world.tick;tick<100;tick++)world.step();
  const puck=world.rigidBodyKinematics('puck');
  world.step([],{wrenches:[{body:'puck',atTick:world.tick,force:[puck.mass*60*1.5,0,0]}]});
  for(let i=0;i<10;i++){
    const {linearVelocity:[from]}=world.rigidBodyKinematics('puck');
    world.step();
    const {linearVelocity:[to]}=world.rigidBodyKinematics('puck'), [row]=between(world,'base','puck');
    near(row.impulse[1],puck.mass*G*DT,1e-4,'its weight');
    deepEqual([row.impulse[0],row.impulse[2]],[0,0]);
    // Two coefficients combine by their mean, 0.4 here: Coulomb's µN, found in the momentum that is left.
    near(puck.mass*(from-to)/row.impulse[1],.4,.01,'µ');
  }
});

test('contacts name parts, actors and the ground, and one body\'s can be asked for alone',async t=>{
  const rows={dumbbell:{position:[3,.26,0],shape:{kind:'compound',parts:[{shape:{kind:'sphere',radius:.25},position:[-.5,0,0]},{shape:{kind:'sphere',radius:.25},position:[.5,0,0]}]},...awake},
    // A plate that lands across the head of a standing actor.
    tray:{position:[0,1.5,0],shape:half(.3,.02,.3),density:4,...awake}};
  const source=document(rows,{nodes:[{id:'bearer',position:[0,0,0],primitive:{kind:'sphere',radius:.35}}],simulation:{actors:[{id:'bearer'}]}});
  const world=await made(t,source,{contacts:true});
  let caught=0, change=0;
  for(let tick=0;tick<90;tick++){
    const {mass,linearVelocity:[,from]}=world.rigidBodyKinematics('tray');
    world.step();
    // The body comes first by family, so its row tells what the actor received: the opposite of what holds the tray.
    for(const row of between(world,'tray','bearer')){
      deepEqual([row.a,row.b],[{kind:'body',id:'tray',part:0},{kind:'actor',id:'bearer'}]);
      caught-=row.impulse[1];
    }
    change+=mass*(world.rigidBodyKinematics('tray').linearVelocity[1]-from+G*DT);
  }
  ok(world.pose('tray').position[1]>1,'the tray rests on the head: '+world.pose('tray').position[1]);
  near(caught,change,1e-4,'all that stopped and held it');
  const {contacts}=world.contacts();
  deepEqual(contacts.filter(row=>row.a.id==='dumbbell').map(({a,b})=>[a,b]),[[{kind:'body',id:'dumbbell',part:0},{kind:'terrain',id:'ground'}],[{kind:'body',id:'dumbbell',part:1},{kind:'terrain',id:'ground'}]]);
  // One entity, a bounded list, and requests out of contract.
  deepEqual(world.contacts({of:'dumbbell'}).contacts,contacts.filter(row=>row.a.id==='dumbbell'));
  deepEqual(world.contacts({of:'bearer'}).contacts,contacts.filter(row=>row.b.id==='bearer'));
  equal(world.contacts({of:'bearer'}).contacts.length,1);
  deepEqual(world.contacts({maxContacts:1}),{tick:90,solved:true,contacts:contacts.slice(0,1),truncated:true});
  for(const query of [{of:'ground'},{of:'ghost'},{maxContacts:0},{maxContacts:1.5},{body:'crate'},null])throws(()=>world.contacts(query),TypeError);
  // The account is asked for at creation: a world without it says so.
  const plain=await made(t,source);
  throws(()=>plain.contacts(),/create it with \{contacts: true\}/);
  await rejects(createWorld(source,{contacts:'yes'}),/contacts is true or false/);
});

test('asleep, nothing is applied and the row says so; ahead of a fast body, the solver acts at a distance',async t=>{
  const rows={crate:{position:[0,.3,0],shape:half(.3,.3,.3)},lid:{position:[0,.7,0],shape:half(.1,.1,.1)}};
  const world=await made(t,document(rows),{contacts:true});
  const seen=new Set();
  for(let tick=0;tick<200;tick++){
    world.step();
    const {contacts}=world.contacts();
    deepEqual(contacts.map(({a,b})=>[a.id,b.id]),[['crate','lid'],['crate','ground']]);
    for(const {a,b,asleep,impulse,points} of contacts){
      seen.add(asleep??false);
      if(asleep)deepEqual([impulse,points.map(point=>point.impulse??0)],[[0,0,0],points.map(()=>0)]);else ok(norm(impulse)>0);
      // Distances are those of the committed poses, asleep or not: the ones the sweep over all pairs finds.
      const swept=world.touching().pairs.find(pair=>pair.a.id===a.id&&pair.b.id===b.id);
      near(Math.min(...points.map(point=>point.distance)),swept.distance,2e-6,a.id+'–'+b.id);
    }
  }
  deepEqual([...seen],[false,true]);
  // 60 m/s is a metre a step: the wall stops it before it is reached, and the row gives the distance left.
  const shot=await made(t,document({wall:{position:[5,1,0],shape:half(.1,1,1),mode:'fixed'},bullet:{position:[0,1,0],shape:{kind:'sphere',radius:.05},velocity:[60,0,0],...awake}}),{contacts:true});
  for(let tick=0;tick<8;tick++){
    const gap=4.9-.05-shot.pose('bullet').position[0];
    shot.step();
    const [row]=between(shot,'bullet','wall');
    if(!row)continue;
    ok(gap>.5&&row.impulse[0]>0,'stopped from '+gap+' m away');
    near(row.points[0].distance,4.9-.05-shot.pose('bullet').position[0],1e-5,'the distance left at the committed pose');
    break;
  }
  ok(shot.tick<8&&shot.pose('bullet').position[0]<4.9);
});

test('after a restore the contacts are those of the step before the checkpoint, as far as the backend kept them',async t=>{
  const shape=half(.2,.2,.2), rows={};
  for(let i=0;i<4;i++)rows['b'+i]={position:[0,.2+.4*i,0],shape,...awake};
  rows.leaver={position:[2,.2,0],shape,...awake};rows.rider={position:[2,.6,0],shape,...awake};
  const source=document(rows);
  source.scene.nodes.push({id:'late',position:[5,.2,0],primitive:box(.4,.4,.4)});
  source.simulation.bodies.push({id:'late',mode:'dynamic',shape,activation:'host'});
  const world=await made(t,source,{contacts:true});
  const again=async(from=world,options={contacts:true})=>made(t,source,{snapshot:from.checkpoint(),...options});
  // Before any step there is nothing to tell, and no row is made up.
  const nothing=tick=>({tick,solved:false,contacts:[],truncated:false});
  deepEqual(world.contacts(),nothing(0));deepEqual((await again()).contacts(),nothing(0));
  for(let tick=0;tick<60;tick++)world.step();
  // Points, normals, distances and the impulses between convex shapes: the same numbers. The total of a mesh is kept
  // nowhere: it is null until the next step, and never a zero that would read as no load.
  const told=world.contacts(), back=await again(), read=back.contacts();
  equal(read.solved,true);
  deepEqual(read.contacts.map(({impulse,exact,...row})=>row),told.contacts.map(({impulse,exact,...row})=>row));
  for(const [i,{b,impulse}] of read.contacts.entries())
    if(b.id==='ground')deepEqual([impulse,read.contacts[i].exact],[null,false]);else deepEqual([impulse,read.contacts[i].exact],[told.contacts[i].impulse,true]);
  ok(read.contacts.some(row=>row.impulse===null)&&read.contacts.some(row=>row.impulse!==null));
  world.step();back.step();
  deepEqual(back.contacts(),world.contacts());

  // A birth or a departure ends a step after the solver has run. The world that lived it has the whole account…
  const rider=world.rigidBodyKinematics('rider').mass;
  world.step([],{despawns:[{body:'leaver',atTick:world.tick}]});
  equal(world.pose('leaver'),undefined);
  near(world.contacts({of:'rider'}).contacts[0].impulse[1],rider*G*DT,2e-6,'the one that left had carried it');
  equal(world.contacts({of:'rider'}).contacts[0].a.id,'leaver');
  // …and one restored from there says that it does not: the backend had already moved on.
  deepEqual((await again()).contacts(),nothing(62));
  world.step([],{spawns:[{body:'late',atTick:world.tick}]});
  near(world.contacts({of:'b1'}).contacts[0].impulse[1],3*world.rigidBodyKinematics('b1').mass*G*DT,4e-6,'at the tick of a birth');
  const born=await again();
  deepEqual(born.contacts(),nothing(63));
  world.step();born.step();
  deepEqual(born.contacts(),world.contacts());
  ok(world.contacts().solved);
  // The same from what anyone can read of a world: no step of its own, no account; not even once it is saved.
  const visible=await made(t,source,{visible:world.visible(),contacts:true});
  deepEqual(visible.contacts(),nothing(64));
  deepEqual((await again(visible)).contacts(),nothing(64));
  visible.step();equal(visible.contacts().solved,true);
  // A world that kept no account hands its contacts on all the same.
  const plain=await made(t,source);
  for(let tick=0;tick<30;tick++)plain.step();
  const heir=await again(plain);
  equal(heir.contacts().solved,true);
  near(heir.contacts({of:'b3'}).contacts[0].impulse[1],heir.rigidBodyKinematics('b3').mass*G*DT,2e-5);
});

test('the account and the clock change nothing of the run: the same state, to the last bit',async t=>{
  const shape=half(.2,.2,.2), rows={zone:{position:[0,.5,0],shape:half(.5,.5,.5),mode:'fixed',sensor:true}};
  for(let i=0;i<24;i++)rows['b'+String(i).padStart(2,'0')]={position:[(i%4)*.35-.6,.3+Math.floor(i/4)*.5,(i%3)*.3-.3],shape:i%3?shape:{kind:'sphere',radius:.2},restitution:(i%5)/5};
  const source=document(rows,{nodes:[{id:'late',position:[0,4,0],primitive:box(.4,.4,.4)},{id:'walker',position:[-2,0,0],primitive:{kind:'sphere',radius:.35}}],simulation:{actors:[{id:'walker'}]}});
  source.simulation.bodies.push({id:'late',mode:'dynamic',shape,activation:'host'});
  const plain=await made(t,source), told=await made(t,source,{contacts:true,profile:()=>performance.now()});
  const inspector=createWorldInspector(told,source,{budget:{bytes:1<<20}});
  let read=0;
  for(let tick=0;tick<240;tick++){
    const options=tick===100?{spawns:[{body:'late',atTick:100}]}:tick===150?{despawns:[{body:'b05',atTick:150}]}:undefined;
    const walk=world=>[world.actor('walker').intent([1,0],world.tick)];
    deepEqual(inspector.step(walk(told),options),plain.step(walk(plain),options));
    const capture=inspector.capture({solver:true,contacts:true});
    equal(capture.status,'ok',capture.reason);
    read+=capture.solver.contacts.length;
    equal(JSON.stringify(told.visible()),JSON.stringify(plain.visible()),'tick '+tick);
  }
  ok(read>5000,read+' rows read');
  // The state handed on is the same as well, up to the flags that ask the backend for its forces: both go on alike.
  const [a,b]=[await made(t,source,{snapshot:plain.checkpoint()}),await made(t,source,{snapshot:told.checkpoint()})];
  for(let tick=0;tick<60;tick++){a.step();b.step();}
  equal(JSON.stringify(a.visible()),JSON.stringify(b.visible()));
});
