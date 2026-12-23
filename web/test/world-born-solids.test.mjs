import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

// A body may be born with a solid, a velocity and a spin that are not those of its model.
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), ball=radius=>({kind:'sphere',radius});
const piece={kind:'compound',parts:[{shape:box(.3,.04,.2),position:[0,0,0]},{shape:ball(.08),position:[.25,.1,.1]}]};
const drawn=shape=>{const [width,height,depth]=(shape.halfExtents??[.2,.2,.2]).map(v=>2*v);return shape.kind==='sphere'?{kind:'sphere',radius:shape.radius}:{kind:'box',width,height,depth};};
const documentOf=(bodies,nodes=bodies)=>({format:'this.world/1',scene:{version:'2',nodes:nodes.map(({id,position,rotation,shape})=>({id,position,...(rotation?{quaternion:rotation}:{}),primitive:drawn(shape)}))},
  simulation:{bodies:bodies.map(({position,rotation,...body})=>body)}});
const model={id:'model',mode:'dynamic',activation:'host',shape:box(.2,.2,.2),position:[0,50,0]};
const crate={id:'crate',mode:'dynamic',shape:box(.2,.2,.2),density:300,position:[.15,.2,0]};
const make=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const at=(world,id)=>{const {tick,id:_,...all}={...world.pose(id),...world.rigidBodyKinematics(id)};return all;};
const turn=[Math.sin(.3),0,0,Math.cos(.3)], start=[0,1.1,.05], push=[.4,-1,.2];
const solid={shape:piece,density:120,friction:.3,restitution:.1};

test('what is born with a solid of its own goes as if the document had always had it',async t=>{
  const born=await make(t,documentOf([crate,model])), copied=await make(t,documentOf([crate,model]));
  const spawn=(body,like)=>({body,...(like?{like}:{}),atTick:0,position:start,rotation:turn,velocity:push,solid});
  const receipt=born.step([],{spawns:[spawn('model')]});
  copied.step([],{spawns:[spawn('shard','model')]});
  // The receipt says all that was asked.
  deepEqual(receipt.spawns,[{...spawn('model')}]);
  // The oracle is a world whose document has that very body, where it was born, once the crate has had its first tick.
  const lead=await make(t,documentOf([crate]));lead.step();
  const rest=at(lead,'crate'), written=await make(t,documentOf([{...crate,position:rest.position,rotation:rest.rotation,velocity:rest.linearVelocity},{id:'model',mode:'dynamic',...solid,position:start,rotation:turn,velocity:push}]));
  deepEqual(at(born,'model'),at(written,'model'));
  deepEqual(at(copied,'shard'),at(born,'model'));
  let hit=0, apart=0;
  for(let i=0;i<150;i++){
    born.step();copied.step();
    deepEqual(at(copied,'shard'),at(born,'model'),'tick '+i);
    written.step();
    for(const id of ['model','crate'])apart=Math.max(apart,...at(born,id).position.map((v,k)=>Math.abs(v-at(written,id).position[k])));
    hit+=born.touching().pairs.some(pair=>JSON.stringify(pair).includes('model'))?1:0;
  }
  ok(apart<2e-3,'within two millimetres of the one that was written, contacts and all: '+apart);
  ok(hit>60&&at(born,'model').position[1]<.6,'it fell on the crate: '+hit);
  // It weighs what its own solid weighs, and is found where that solid is.
  const mass=120*(8*.3*.04*.2+4/3*Math.PI*.08**3);
  ok(Math.abs(at(born,'model').mass/mass-1)<1e-5);
  const fresh=await make(t,documentOf([crate,model]));
  fresh.step([],{spawns:[{...spawn('model'),position:[0,5,0],rotation:[0,0,0,1]}]});
  equal(fresh.overlap({shape:ball(.01),center:[.25,5.17,.1]}).hits[0]?.id,'model');
  equal(fresh.overlap({shape:ball(.01),center:[0,5.15,0]}).hits.length,0,'where its model would be, there is nothing');
});

test('it goes as fast and turns as it was told, and what a world tells of it builds it again',async t=>{
  const source=documentOf([crate,model]), world=await make(t,source), spin=[0,3,0];
  const born=world.step([],{spawns:[{body:'a',like:'model',atTick:0,position:[3,40,0],velocity:[2,5,0],spin},{body:'b',like:'model',atTick:0,position:[-3,40,0],solid:{shape:ball(.1)}}]});
  deepEqual(at(world,'a').linearVelocity,[2,5,0]);deepEqual(at(world,'a').angularVelocity,spin);
  deepEqual(at(world,'b').linearVelocity,[0,0,0]);
  for(let i=0;i<30;i++)world.step();
  const {position,rotation,linearVelocity:v}=at(world,'a');
  ok(Math.abs(position[0]-4)<1e-4&&Math.abs(v[1]-(5-9.81/2))<1e-4,'thrown: '+position+' '+v);
  ok(Math.abs(2*Math.atan2(rotation[1],rotation[3])-1.5)<1e-3,'turned by 1.5 rad: '+rotation);
  // Kept, told, or played again from what each tick says it was asked.
  const again=await make(t,source), kept=await make(t,source,{snapshot:world.checkpoint()}), told=[];
  again.step([],{spawns:born.spawns});for(let i=0;i<30;i++)again.step();
  for(let i=0;i<2;i++)told.push(await make(t,source,{visible:world.visible()}));
  const seen=world.visible();
  deepEqual(seen.born.map(row=>row.solid?.shape.kind),[undefined,'sphere']);
  for(const other of [again,kept,...told])deepEqual(other.visible().born,seen.born);
  for(let i=0;i<200;i++){
    for(const other of [world,again,kept,...told])other.step();
    for(const id of ['a','b','crate']){
      deepEqual(at(again,id),at(world,id),'played again');deepEqual(at(kept,id),at(world,id),'kept');deepEqual(at(told[1],id),at(told[0],id),'told');
    }
  }
  deepEqual(kept.checkpoint(),world.checkpoint());
  for(const id of ['a','b'])ok(Math.hypot(...at(told[0],id).position.map((v,k)=>v-at(world,id).position[k]))<.02,'and told, it goes the same way');
});

test('a zone sees the solid that is there, and not the one of the document',async t=>{
  // Two zones half a metre wide, a metre and a half away: the cube of the model is far from them, a bar reaches one.
  const zone=(id,x)=>({id,mode:'fixed',sensor:true,shape:ball(.5),position:[x,50,0]}), wide={...model,id:'wide',shape:box(1.3,.2,.2),position:[0,60,0]};
  const source=documentOf([crate,model,wide,zone('right',1.5),{...zone('above',1.5),position:[1.5,60,0]}]), bar={shape:{kind:'compound',parts:[{shape:box(1.2,.05,.05)},{shape:ball(.05)}]}}, speck={shape:ball(.05)};
  const told=async spawn=>{const world=await make(t,source);return world.step([],{spawns:[{atTick:0,...spawn}]}).sensorEvents??[];}, seen=(sensor,body)=>[{sensor,body,kind:'enter'}];
  deepEqual(await told({body:'model'}),[]);deepEqual(await told({body:'wide'}),seen('above','wide'));
  deepEqual(await told({body:'model',solid:bar}),seen('right','model'));deepEqual(await told({body:'wide',solid:speck}),[]);
  deepEqual(await told({body:'other',like:'model',position:model.position,solid:bar}),seen('right','other'));deepEqual(await told({body:'other',like:'wide',position:wide.position,solid:speck}),[]);
  // One name, two lives: a bar, then the cube of the model.
  const world=await make(t,source), life=(tick,more)=>world.step([],{spawns:[{body:'other',like:'model',atTick:tick,position:model.position,...more}]}).sensorEvents??[];
  deepEqual(life(0,{solid:bar}),seen('right','other'));
  deepEqual(world.step([],{despawns:[{body:'other',atTick:1}]}).sensorEvents,[{sensor:'right',body:'other',kind:'exit'}]);
  deepEqual(life(2),[]);
  // Built again from what is kept, a zone knows who was in it.
  const held=await make(t,source);held.step([],{spawns:[{body:'model',atTick:0,solid:bar}]});
  const kept=await make(t,source,{snapshot:held.checkpoint()}), events=each=>{const list=[];for(let i=0;i<60;i++)list.push(...(each.step().sensorEvents??[]).map(event=>({i,...event})));return list;};
  const left=events(held);deepEqual(events(kept),left);deepEqual(left.map(({kind})=>kind),['exit']);
});

test('a solid of its own lasts one life, counts as what it is, and is refused where nothing moves',async t=>{
  const source=documentOf([crate,model,{id:'laid',mode:'fixed',activation:'streamed',shape:ball(.3),position:[9,1,0]}]), world=await make(t,source), before=JSON.stringify(world.checkpoint());
  const refused=[
    [{body:'laid',atTick:0,velocity:[1,0,0]},/does not move/],[{body:'laid',atTick:0,solid:{shape:ball(.1)}},/does not move/],[{body:'laid',atTick:0,spin:[0,0,1]},/does not move/],
    [{body:'model',atTick:0,velocity:[500,0,0]},/velocity/],[{body:'model',atTick:0,velocity:[1,0]},/velocity/],[{body:'model',atTick:0,spin:[0,NaN,0]},/spin/],[{body:'model',atTick:0,spin:[0,2000,0]},/spin/],
    [{body:'model',atTick:0,solid:null},/solid/],[{body:'model',atTick:0,solid:{shape:ball(.1),mass:3}},/solid/],[{body:'model',atTick:0,solid:{shape:ball(-1)}},/shape/],
    [{body:'model',atTick:0,solid:{shape:{kind:'surface',surface:'x'}}},/shape/],[{body:'model',atTick:0,solid:{shape:{kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]}}},/shape|hull/i],[{body:'model',atTick:0,solid:{shape:ball(.1),density:0}},/solid/],[{body:'model',atTick:0,solid:{shape:ball(.1),friction:2}},/solid/],
  ];
  for(const [spawn,why] of refused)throws(()=>world.step([],{spawns:[spawn]}),why,JSON.stringify(spawn));
  equal(JSON.stringify(world.checkpoint()),before);
  // Gone, its name is that of a copy of the model again.
  world.step([],{spawns:[{body:'c',like:'model',atTick:0,position:[0,9,0],solid}]});
  world.step([],{despawns:[{body:'c',atTick:1}]});world.step();
  world.step([],{spawns:[{body:'c',like:'model',atTick:3,position:[0,9,0]}]});
  equal(world.visible().born[0].solid,undefined);ok(Math.abs(at(world,'c').mass-.064)<1e-6,'a cube of the model: '+at(world,'c').mass);
  // Sixteen parts are sixteen: the budget of the world counts them.
  const parts={kind:'compound',parts:Array.from({length:16},(_,i)=>({shape:ball(.05),position:[i*.1,0,0]}))};
  let births=0;
  await rejects(async()=>{for(let tick=4;;tick++)births+=world.step([],{spawns:Array.from({length:32},(_,i)=>({body:'d'+tick+'-'+i,like:'model',atTick:tick,position:[i*3-48,20+tick*3,0],solid:{shape:parts}}))}).spawns.length;},/budget/);
  ok(births>=32&&births<=128,'a few dozen of them: '+births);
  // Forged, a birth is refused.
  const snapshot=world.checkpoint(), forged=structuredClone(snapshot);
  forged.spawned.find(row=>row.id==='c').solid={shape:ball(.1),mass:1};
  await rejects(createWorld(source,{snapshot:forged}),/solid/);
});
