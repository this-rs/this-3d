// What is fast over a sheet of triangles (a terrain, a surface, a box wider
// than six metres): a body keeps its whole way over the inner edges, and none
// is driven through. The figures are in docs/physics-velocity-limit.md. With
// THIS_3D_NATIVE_RUNNER, the native world goes the same way to the last bit.
import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d';
import {createWorld} from '@this-rs/3d/world';
import {readSurface,trianglesOf} from '../src/surfaces.js';
import {nativeTrace,worldTrace} from './support/native-world-trace.mjs';
import {randomOf} from './support/convex-certificate.mjs';

const RUNNER=process.env.THIS_3D_NATIVE_RUNNER, DT=1/60, S=Math.SQRT1_2;
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), cylinder=(radius,halfHeight)=>({kind:'cylinder',radius,halfHeight});
// Among themselves the thrown bodies do not meet: each is alone with the ground.
const ALONE=[1,0xfffe], LYING=[S,0,0,S];
const SHAPES={box:[half(.3,.15,.3),.15],plate:[half(.4,.03,.4),.03],sphere:[{kind:'sphere',radius:.15},.15],capsule:[{kind:'capsule',radius:.15,halfHeight:.2},.15,[0,0,S,S]],
  disc:[cylinder(.3,.15),.15],drum:[cylinder(.2,.3),.2,LYING],pair:[{kind:'compound',parts:[{shape:half(.15,.15,.15),position:[-.3,0,0]},{shape:cylinder(.15,.15),position:[.3,0,0]}]},.15]};
const flat={id:'flat',kind:'heights',cells:[48,48],size:[96,96],heights:Array(49**2).fill(0)}, {vertices,triangles}=trianglesOf(readSurface(flat));
const plane={vertices:[...vertices],triangles:[...triangles]}, on=surface=>({surfaces:[surface],deck:{kind:'surface',surface:'flat'}});
const GROUNDS={terrain:{terrain:plane},heights:on(flat),mesh:on({id:'flat',kind:'mesh',...plane}),box:{deck:half(48,.25,48),top:.25}};
const documentOf=(rows,simulation={})=>({format:'this.world/1',scene:{version:'2',nodes:rows.map(({id,position,quaternion})=>({id,position,...(quaternion?{quaternion}:{}),primitive:{kind:'sphere',radius:.1}}))},
  simulation:{...simulation,bodies:rows.map(({position,quaternion,...body})=>body)}});
const sameInNative=(document,ticks,frames)=>{
  if(!RUNNER)return;
  const told=nativeTrace(RUNNER,{format:'this-3d.native-conformance/1',ticks,world:document});
  told.frames.forEach((frame,tick)=>deepEqual(frame.poses,frames[tick],'native, tick '+(tick+1)));
};

for(const [name,{deck,top=0,...ground}] of Object.entries(GROUNDS))test('every fast body keeps its whole way over the inner edges: '+name,async t=>{
  const lift=deck?2:0, rows=deck?[{id:'deck',position:[0,lift-top,0],mode:'fixed',friction:0,shape:deck}]:[], thrown=[];
  Object.entries(SHAPES).forEach(([kind,[shape,low,quaternion]],i)=>[3,6,12,25,50,100].forEach((speed,j)=>{
    const id=kind+'-'+speed;
    thrown.push({id,low,kind});
    rows.push({id,position:[-40+i*.37,lift+low,-9+j*1.3+i*.11],...(quaternion?{quaternion}:{}),mode:'dynamic',friction:0,velocity:[speed,0,speed/12],collisionGroups:ALONE,shape});
  }));
  const document=documentOf(rows,ground), world=await createWorld(document), frames=[], last=new Map(thrown.map(({id})=>[id,world.pose(id).position]));
  t.after(()=>world.dispose());
  let steps=0;
  for(let tick=1;tick<=120;tick++){
    world.step();
    frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
    for(const {id,low,kind} of thrown){
      const pose=world.pose(id), at=pose?.position;
      if(!at||Math.hypot(at[0],at[2])>46)continue;
      const [x,,z]=world.rigidBodyKinematics(id).linearVelocity, way=Math.hypot(at[0]-last.get(id)[0],at[2]-last.get(id)[2]), whole=Math.hypot(x,z)*DT;
      ok(way>=.99*whole-1e-4,`${id} m/s, tick ${tick}: went ${way} m of ${whole}`);
      // Nothing throws up what slides without friction. A terrain has some: there the drum rolls.
      if(deck)ok(Math.abs(at[1]-lift-low)<.004,`${id} m/s, tick ${tick}: at ${at[1]-lift-low} m from the plane`);
      last.set(id,at);steps++;
    }
  }
  ok(steps>3500,'steps looked at: '+steps);
  sameInNative(document,120,frames);
});

test('over hills a fast body loses nothing either: it follows them, or leaves them and lands',async t=>{
  // Sixty centimetres from hollow to top, twelve metres apart. Faster than here bodies do fly into the next slope, and
  // stop there for a step; and a thin plate meets it with its whole face (scripts/measure-sheet-motion.mjs).
  const height=(x,z)=>.3*Math.sin(x*2*Math.PI/12)*Math.cos(z*2*Math.PI/17), N=96, SIZE=96, heights=[];
  for(let i=0;i<=N;i++)for(let j=0;j<=N;j++)heights.push(height((i/N-.5)*SIZE,(j/N-.5)*SIZE));
  const {vertices,triangles}=trianglesOf(readSurface({id:'hills',kind:'heights',cells:[N,N],size:[SIZE,SIZE],heights})), rows=[{id:'land',position:[0,3,0],mode:'fixed',friction:0,shape:{kind:'surface',surface:'hills'}}];
  Object.entries(SHAPES).filter(([kind])=>kind!=='plate').forEach(([kind,[shape,low,quaternion]],i)=>[6,12,20].forEach((speed,j)=>{for(let k=0;k<3;k++){
    const x=-44+k*.9, z=-7+j*5+i*.4+k*.1;
    rows.push({id:[kind,speed,k].join('-'),position:[x,3+height(x,z)+low+.3,z],...(quaternion?{quaternion}:{}),mode:'dynamic',friction:.3,velocity:[speed,0,0],collisionGroups:ALONE,shape});
  }}));
  const document=documentOf(rows,{surfaces:[{id:'hills',kind:'mesh',vertices:[...vertices],triangles:[...triangles]}]}), world=await createWorld(document), frames=[], last=new Map(rows.slice(1).map(({id,position})=>[id,position])), cut=[];
  t.after(()=>world.dispose());
  let steps=0;
  for(let tick=1;tick<=150;tick++){
    world.step();
    frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
    for(const [id,before] of last){
      const at=world.pose(id)?.position;
      if(!at||Math.hypot(at[0],at[2])>47)continue;
      const speed=Math.hypot(...world.rigidBodyKinematics(id).linearVelocity);
      if(speed>1){steps++;if(Math.hypot(...at.map((v,k)=>v-before[k]))<.97*speed*DT)cut.push(id+' at '+tick);}
      last.set(id,at);
    }
  }
  t.diagnostic(cut.length+' steps cut short of '+steps+': '+cut.join(', '));
  ok(steps>7000&&cut.length<=steps/1000);
  sameInNative(document,150,frames);
});

test('a drum that just touches a wide floor goes on at its speed, whatever its heading',async t=>{
  // Set down on it exactly: the distance between them is a few units in the last place, and has no direction of its own.
  const random=randomOf(11), rows=[{id:'deck',position:[0,1.75,0],mode:'fixed',friction:0,shape:half(48,.25,48)}];
  for(let i=0;i<60;i++){
    const angle=random()*Math.PI*2, [s,c]=[Math.sin(angle/2),Math.cos(angle/2)], speed=[3,12][i%2];
    rows.push({id:'drum'+i,position:[(random()-.5)*60,2.2,(random()-.5)*60],quaternion:[c*S,s*S,-s*S,c*S],mode:'dynamic',friction:0,velocity:[Math.cos(angle)*speed,0,-Math.sin(angle)*speed],collisionGroups:ALONE,shape:cylinder(.2,.3)});
  }
  const document=documentOf(rows), world=await createWorld(document), frames=[];
  t.after(()=>world.dispose());
  for(let tick=1;tick<=90;tick++){
    world.step();
    frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
    for(const {id,velocity} of rows.slice(1)){
      const [x,,z]=world.rigidBodyKinematics(id).linearVelocity, over=world.pose(id).position[1]-2.2;
      ok(Math.hypot(x-velocity[0],z-velocity[2])<1e-3&&Math.abs(over)<.003,`${id}, tick ${tick}: ${[x,z]} m/s for ${velocity}, ${over} m over the floor`);
    }
  }
  sameInNative(document,90,frames);
});

// A cylinder on a wide floor, driven at a thin wall by a ram of up to twenty times its weight.
const COUNT=Number(process.env.THIS_3D_STRUCK_CASES??240);
function struck(random,n){
  const pick=(low,high)=>low+(high-low)*random(), angle=pick(0,2*Math.PI), [s,c]=[Math.sin(angle/2),Math.cos(angle/2)], lying=random()<.5, roll=pick(0,20);
  const thick=[.02,.05,.1][n%3], x=.36+pick(.2,1.4)+thick, moving=random()<.4?pick(-6,6):0, wall=[x,2.4,0], round=cylinder(.2,.3);
  // Every fourth time it is one part of two, turned in its body.
  const shape=n%4===3?{kind:'compound',parts:[{shape:round,rotation:[0,0,S,S]},{shape:half(.1,.1,.1),position:[-.3,0,0]}]}:round;
  return {document:documentOf([
    {id:'floor',position:[0,.75,0],mode:'fixed',friction:.95,shape:half(48,.25,48)},
    {id:'drum',position:[0,1+(lying?.2:.3),0],quaternion:lying?[c*S,s*S,-s*S,c*S]:[0,s,0,c],mode:'dynamic',friction:.6,velocity:[0,0,roll],shape},
    {id:'ram',position:[-.56-pick(.6,2.6),1.2,0],mode:'dynamic',friction:0,density:[1,10,50][Math.floor(random()*3)],velocity:[pick(10,150),0,roll],shape:{kind:'sphere',radius:.2}},
    {id:'wall',position:wall,mode:moving?'kinematic':'fixed',shape:half(thick,1.4,8)}],
  moving?{paths:[{id:'wall',keys:[{tick:0,position:wall},{tick:30,position:[x-moving/2,2.4,0]}]}]}:{}),thick,turned:n%4===3?[0,0,S,S]:[0,0,0,1]};
}
test('a cylinder driven at a thin wall within a step stays on its side, whether the wall moves or not',async t=>{
  const random=randomOf(5), ticks=30, product=([a,b,c,d],[e,f,g,h])=>[d*e+a*h+b*g-c*f,d*f-a*g+b*h+c*e,d*g+a*f-b*e+c*h,d*h-a*e-b*f-c*g];
  let deepest=-Infinity, deep=0, held=0;
  for(let n=0;n<COUNT;n++){
    const {document,thick,turned}=struck(random,n), world=await createWorld(document), frames=[];
    let last=world.pose('drum').position;
    for(let tick=1;tick<=ticks;tick++){
      world.step();
      frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
      const {position:at,rotation}=world.pose('drum'), [x,y,z,w]=product(rotation,turned), up=2*(x*y-z*w), face=world.pose('wall').position[0]-thick;
      // In front of the wall and over the floor: how far the cylinder reaches past the near face, by its closed form.
      if(at[1]<.9||at[1]>3.6||Math.abs(at[2])>7.5)break;
      const past=at[0]+.3*Math.abs(up)+.2*Math.sqrt(Math.max(0,1-up*up))-face;
      ok(at[0]<face-.05,`case ${n}, tick ${tick}: its centre is ${face-at[0]} m before the wall`);
      deepest=Math.max(deepest,past);if(past>.1)deep++;
      if(Math.hypot(...world.rigidBodyKinematics('drum').linearVelocity)*DT-Math.hypot(...at.map((v,k)=>v-last[k]))>.05)held++;
      last=at;
    }
    if(n%5===0||COUNT>1000)sameInNative(document,frames.length,frames);
    world.dispose();
  }
  t.diagnostic(`${COUNT} blows, ${held} steps cut short, ${deep} over 10 cm into the wall, the deepest ${deepest.toFixed(3)} m`);
  ok(held>COUNT/2,'steps cut short: '+held);
  ok(deep<=COUNT/20,'steps more than 10 cm into the wall: '+deep);
});

test('a floor that moves carries a cylinder or runs under it, and never through it',async t=>{
  // A lift at 24 m/s, twice the radius of the drum in a step; and a floor that goes across at 30 m/s and up at 3 m/s
  // under a drum with no friction, thrown along it at 25 m/s.
  const lift=[0,3,0], sledge=[0,3,0], drum=(id,x,z,speed)=>({id,position:[x,3.45,z],quaternion:LYING,mode:'dynamic',friction:0,velocity:[speed,0,0],shape:cylinder(.2,.3)});
  for(const [name,start,end,speed] of [['lift',lift,[0,11,0],0],['sledge',sledge,[10,4,0],25]]){
    const document=documentOf([{id:'deck',position:start,mode:'kinematic',friction:0,shape:half(40,.25,40)},drum('one',-20,0,speed),drum('two',-22,3,speed)],{paths:[{id:'deck',keys:[{tick:0,position:start},{tick:20,position:end}]}]});
    const world=await createWorld(document), frames=[], last=new Map(['one','two'].map(id=>[id,world.pose(id).position]));
    t.after(()=>world.dispose());
    for(let tick=1;tick<=20;tick++){
      world.step();
      frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
      const top=world.pose('deck').position[1]+.25;
      for(const [id,before] of last){
        const at=world.pose(id).position;
        ok(at[1]-top>.13&&at[1]-top<.27,`${name}, ${id}, tick ${tick}: ${at[1]-top} m over the floor`);
        ok(at[0]-before[0]>=.99*speed*DT-1e-4,`${name}, ${id}, tick ${tick}: went ${at[0]-before[0]} m`);
        last.set(id,at);
      }
    }
    sameInNative(document,20,frames);
  }
  // A wall that comes at 24 m/s from two centimetres away: too far for the solver to see it, and past the middle of a
  // drum that stands there by the end of the step.
  const document=documentOf([{id:'wall',position:[-.32,2,0],mode:'kinematic',friction:0,shape:half(.1,1.9,8)},{id:'drum',position:[0,.3,0],mode:'dynamic',friction:0,shape:cylinder(.2,.3)}],
    {gravity:[0,0,0],paths:[{id:'wall',keys:[{tick:0,position:[-.32,2,0]},{tick:10,position:[3.68,2,0]}]}]});
  const world=await createWorld(document), frames=[];
  t.after(()=>world.dispose());
  for(let tick=1;tick<=10;tick++){
    world.step();
    frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
    const past=world.pose('wall').position[0]+.1-(world.pose('drum').position[0]-.2);
    ok(past<.02,`tick ${tick}: the wall is ${past} m into the drum`);
  }
  sameInNative(document,10,frames);
});

test('a sheet lets a cylinder through from behind, and holds it up when it comes down again',async t=>{
  const document=documentOf([{id:'deck',position:[0,3,0],mode:'fixed',friction:0,shape:{kind:'surface',surface:'flat'}},
    ...[['disc',0],['drum',2],['pair',4]].map(([kind,x])=>({id:kind,position:[x,2,.3],...(SHAPES[kind][2]?{quaternion:SHAPES[kind][2]}:{}),mode:'dynamic',friction:0,velocity:[0,9,0],shape:SHAPES[kind][0]}))],{surfaces:[{id:'flat',kind:'mesh',...plane}]});
  const world=await createWorld(document), frames=[];
  t.after(()=>world.dispose());
  for(let tick=1;tick<=180;tick++){
    world.step();
    frames.push(document.scene.nodes.map(({id})=>world.pose(id)??null));
    // On its way up nothing slows it but its weight.
    if(tick===24)for(const id of ['disc','drum','pair'])ok(Math.abs(world.pose(id).position[1]-(2+9*tick*DT-9.81*(tick*DT)**2/2))<.01,id+' is at '+world.pose(id).position[1]);
  }
  for(const id of ['disc','drum','pair'])ok(Math.abs(world.pose(id).position[1]-3-SHAPES[id][1])<.005,id+' rests at '+world.pose(id).position[1]);
  sameInNative(document,180,frames);
});

test('a cylinder left at a wall is there for every reader, and for a run that starts again from there',async t=>{
  const physics=await PhysicsWorld.create({gravity:{x:0,y:0,z:0}});
  t.after(()=>physics.dispose());
  physics.addRigidBody('wall',{position:[2,6,0],fixed:true,shape:half(.02,4,4)});
  const drum=physics.addRigidBody('drum',{position:[1.76,6,0],friction:0,shape:cylinder(.2,.3)});
  physics.addRigidBody('ram',{position:[1.06,6,0],friction:0,density:20,velocity:[60,0,0],shape:{kind:'sphere',radius:.2}});
  // The blow comes in the first step: the drum would go ninety centimetres, and the wall is two from it.
  physics.step();
  const {x,y,z}=drum.translation(), speed=drum.linvel().x;
  ok(speed*DT>.85&&Math.abs(x-(2-.02-.2))<1e-3,`${speed} m/s, left at ${x} m`);
  deepEqual({...drum.collider(0).translation()},{x,y,z});
  // The backend looks for what is somewhere in a tree of its own.
  let found=false;
  physics.world.intersectionsWithPoint({x,y,z},({handle})=>{found||=handle===drum.collider(0).handle;return !found;});
  ok(found,'the backend finds it where it is');
  const other=await PhysicsWorld.restore(physics.checkpoint());
  t.after(()=>other.dispose());
  for(let tick=2;tick<=40;tick++){
    physics.step();other.step();
    for(const id of ['drum','ram'])deepEqual(other.getRigidPose(id),physics.getRigidPose(id),id+', tick '+tick);
  }
  deepEqual(other.checkpoint().bytes,physics.checkpoint().bytes);
});
