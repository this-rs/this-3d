import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createCompositionLibrary} from '@this-rs/3d/compositions';
import {describeEntities, describeInstances, despawnInstances, resolveNodePoses, spawnInstances} from '@this-rs/3d/entities';
import {MODULE_API, PORT_KINDS, createModuleHost, createModuleRegistry} from '@this-rs/3d/modules';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {createWorld} from '@this-rs/3d/world';
import {allow, assetRecord, cart, crate, door, ground, lamp, plate, push, rover, seek, statue, walker, wheel} from '../support/prefab-fixture.mjs';

const pin=(id,revision)=>({id,revision});
const FLAT=assetRecord('statue',plate(0)), CARVED=assetRecord('statue',plate(.4));
const manifests=()=>[door,crate,wheel,cart,walker,rover,lamp,statue(FLAT.sha256)];
const placements=[
  {name:'gate',composition:pin('door',1),placement:[0,0,-8]},
  {name:'shut',composition:pin('door',1),placement:[4,0,-8],parameters:{push:0,swing:.4,tint:'#333333'}},
  {name:'east',composition:pin('crate',2),placement:[6,0,4],parameters:{size:1}},
  {name:'west',composition:pin('crate',2),placement:[-6,0,4]},
  {name:'wagon',composition:pin('cart',4),placement:[0,0,8]},
  {name:'idle',composition:pin('cart',4),placement:[0,0,12],parameters:{thrust:0}},
  {name:'mara',composition:pin('walker',2),placement:[-4,0,0],parameters:{x:4,z:0}},
  {name:'noor',composition:pin('walker',2),placement:[-4,0,3],parameters:{x:-4,z:6,speed:4,tint:'#aa3355'}},
  {name:'scout',composition:pin('rover',1),placement:[8,0,-3],parameters:{x:8,z:3}},
  {name:'light',composition:pin('lamp',1),mount:{instance:'mara',socket:'head'}},
  {name:'tail',composition:pin('lamp',1),mount:{instance:'wagon',socket:'hitch'},placement:[0,.2,0]},
  {name:'idol',composition:pin('statue',1),placement:[-8,0,-8]}];
const names=placements.map(row=>row.name).sort();
async function stage(t,{logics=[seek,push],library=createCompositionLibrary(manifests()),rows=placements,grants=allow(names)}={}){
  const assetCatalog=await createAssetCatalog([FLAT]);
  const built=library.instantiate(ground,rows,{assetCatalog});
  const world=await createWorld(built.document,{assetCatalog});
  t.after(()=>world.dispose());
  const registry=createModuleRegistry(logics), bound=registry.bind(built.document,built.instances,{grants});
  const host=createModuleHost(world,{grants:bound.grants});
  for(const row of bound.modules)host.register(row.module,row.initial);
  const by=Object.fromEntries(built.instances.map(row=>[row.name,row]));
  return {...built,assetCatalog,library,world,registry,bound,host,by};
}
const near=(a,b,tolerance)=>Math.hypot(...a.map((v,i)=>v-b[i]))<=tolerance;

test('one library holds a door, an interactive object, a vehicle and a character; a real world admits two of each',async t=>{
  const sources=structuredClone({manifests:manifests(),ground,placements});
  const {document,instances,roles,world,host,bound,by,library,assetCatalog}=await stage(t);
  deepEqual({manifests:manifests(),ground,placements},sources,'inputs are not modified');
  deepEqual(library.instantiate(ground,[...placements].reverse(),{assetCatalog}),{document,instances,roles},'placement order does not matter');
  validateSceneV2(document.scene,{assetCatalog});
  deepEqual(instances.map(row=>row.name),names);
  const node=id=>document.scene.nodes.find(row=>row.id===id);
  // Local IDs are qualified per instance, down through pinned nested parts.
  deepEqual(by.wagon.ids,{deck:'wagon.deck','fl.tyre':'wagon.fl.tyre','fr.tyre':'wagon.fr.tyre','rl.tyre':'wagon.rl.tyre','rr.tyre':'wagon.rr.tyre'});
  deepEqual(by.wagon.bodies,['wagon.deck','wagon.fl.tyre','wagon.fr.tyre','wagon.rl.tyre','wagon.rr.tyre']);
  // A joint names two bodies of its own instance; its index is the one the world reports state under.
  deepEqual(by.gate.joints,[{index:0,a:'gate.post',b:'gate.leaf',kind:'revolute'}]);
  deepEqual(document.simulation.joints[by.shut.joints[0].index],{kind:'revolute',anchorA:[.25,0,0],anchorB:[-.55,0,0],axisA:[0,1,0],axisB:[0,1,0],
    options:{limits:[0,.4]},a:'shut.post',b:'shut.leaf'});
  deepEqual(by.wagon.joints.map(row=>[row.a,row.b]),[['wagon.deck','wagon.fl.tyre'],['wagon.deck','wagon.fr.tyre'],['wagon.deck','wagon.rl.tyre'],['wagon.deck','wagon.rr.tyre']]);
  equal(document.simulation.joints.length,10);
  // A character is an actor of the same document.
  deepEqual(document.simulation.actors,[{id:'mara.body',speed:2},{id:'noor.body',speed:4},{id:'scout.hull',radius:.5,speed:4}]);
  deepEqual(by.mara.actors,['mara.body']);
  // A socket is a hidden node; a mounted instance hangs on it and carries no body.
  deepEqual(node('mara.head'),{id:'mara.head',primitive:{kind:'arrow',length:.1,radius:.01},visible:false,position:[0,.45,0],parent:'mara.body'});
  deepEqual(by.wagon.sockets,{hitch:'wagon.hitch'});
  deepEqual(node('light.shade'),{id:'light.shade',primitive:{kind:'sphere',radius:.1},position:[0,0,0],parent:'mara.head'});
  deepEqual(node('tail.shade').position,[0,.2,0]);
  deepEqual([by.light.mount,by.light.bodies,by.tail.mount],[{instance:'mara',socket:'mara.head'},[],{instance:'wagon',socket:'wagon.hitch'}]);
  // A visual asset is named by its ID and the hash of its approved bytes; its collider is declared.
  deepEqual(node('idol.figure'),{id:'idol.figure',asset:'statue',position:[-8,.6,-8]});
  deepEqual(by.idol.assets,{figure:{id:'statue',revision:FLAT.sha256}});
  deepEqual(roles.find(row=>row.id==='idol.figure').role,'proxy');
  // The same entity schema describes all four.
  const entities=Object.fromEntries(describeEntities(document).map(row=>[row.id,row]));
  deepEqual([entities['gate.leaf'].lifetime,Object.keys(entities['gate.leaf'].components),entities['gate.leaf'].parts],['authored',['transform','visual','body'],['gate.handle']]);
  deepEqual([entities['east.box'].lifetime,entities['east.pad'].components.sensor.shape],['host',{kind:'sphere',radius:1.2}]);
  deepEqual([Object.keys(entities['mara.body'].components),entities['mara.body'].parts],[['transform','visual','actor'],['mara.head','light.shade','light.glow']]);
  deepEqual(entities['wagon.deck'].parts,['wagon.hitch','tail.shade','tail.glow']);
  // Logic is a reference wired to ports; the host resolved it for each instance.
  deepEqual(by.gate.modules,[{instance:'gate',ref:'push',version:1,config:{fz:-6,until:40},ports:{subject:'gate.leaf'}}]);
  deepEqual(bound.modules.map(row=>[row.module.id,row.ref,row.ports]),[
    ['gate.push','push',{subject:'gate.leaf'}],['idle.push','push',{subject:'idle.deck'}],['mara.seek','seek',{self:'mara.body'}],
    ['noor.seek','seek',{self:'noor.body'}],['scout.seek','seek',{self:'scout.hull'}],['shut.push','push',{subject:'shut.leaf'}],['wagon.push','push',{subject:'wagon.deck'}]]);
  deepEqual(bound.grants['mara.seek'],['pose','intent:mara.body']);
  deepEqual(bound.grants['gate.push'],['wrench:gate.leaf']);

  for(let tick=0;tick<240;tick++)deepEqual(host.step().modules.map(row=>row.status),Array(7).fill('ok'));
  // The door: pushed, it swings to its stop; its twin, with no push and a nearer stop, stays shut.
  const gate=world.jointState(by.gate.joints[0].index), shut=world.jointState(by.shut.joints[0].index);
  ok(Math.abs(gate.angle-1.5)<1e-3,'the pushed leaf is at its stop: '+gate.angle);
  deepEqual([shut.limits,Math.abs(shut.angle)<1e-6],[[0,.4],true]);
  // The vehicle: thrust moves one cart on its four axles; the other stays where it was put.
  ok(world.pose('wagon.deck').position[0]>3,'the wagon rolled: '+world.pose('wagon.deck').position[0]);
  ok(Math.abs(world.pose('idle.deck').position[0])<.05);
  for(const wheelId of by.wagon.bodies.slice(1))ok(near(world.pose(wheelId).position,world.pose('wagon.deck').position,1.4),wheelId+' stays on its axle');
  // The characters: each walks to its own goal and stops within its own reach.
  ok(near([world.pose('mara.body').position[0],world.pose('mara.body').position[2]],[4,0],.5+1e-6));
  ok(near([world.pose('noor.body').position[0],world.pose('noor.body').position[2]],[-4,6],.5+1e-6));
  ok(near([world.pose('scout.hull').position[0],world.pose('scout.hull').position[2]],[8,3],1+1e-6));
  deepEqual(['mara.seek','noor.seek','scout.seek'].map(id=>host.state(id).state.arrived),[true,true,true]);
  // Sockets follow the bodies that carry them, and what is mounted follows the socket.
  const poses=resolveNodePoses(document,world), at=id=>poses.nodes.find(row=>row.id===id).position;
  ok(near(at('mara.head'),world.pose('mara.body').position.map((v,i)=>v+[0,.45,0][i]),1e-9));
  deepEqual(at('light.shade'),at('mara.head'));
  ok(Math.abs(Math.hypot(...at('tail.shade').map((v,i)=>v-at('wagon.hitch')[i]))-.2)<1e-9);
  ok(Math.abs(Math.hypot(...at('wagon.hitch').map((v,i)=>v-world.pose('wagon.deck').position[i]))-Math.hypot(1.1,.1))<1e-9);
  // The handle turned with the leaf: 0.9 m from the hinge line, at the angle the joint reports.
  const hinge=[.25,1,-8], handle=at('gate.handle');
  ok(near(handle,[hinge[0]+.9*Math.cos(gate.angle)+.06*Math.sin(gate.angle),1,hinge[2]-.9*Math.sin(gate.angle)+.06*Math.cos(gate.angle)],2e-3),'handle at '+handle);
  deepEqual(poses.absent,['east.box','west.box'],'the crates wait for their birth');
});

test('two instances of one prefab share nothing mutable; one logic drives other prefabs; a cold world replays with no library or module',async t=>{
  const {document,world,host,bound,registry}=await stage(t);
  deepEqual(registry.list(),['push@1','seek@2']);
  deepEqual(PORT_KINDS,['actor','body','sensor','node']);
  // One logic, several objects of different kinds: a door and a cart are pushed, a walker and a rover seek.
  deepEqual(bound.modules.filter(row=>row.ref==='push').map(row=>row.instance),['gate','idle','shut','wagon']);
  deepEqual(bound.modules.filter(row=>row.ref==='seek').map(row=>row.instance),['mara','noor','scout']);
  const [mara,noor]=['mara','noor'].map(name=>bound.modules.find(row=>row.instance===name));
  // Each instance has its own frozen wiring and configuration.
  deepEqual([mara.config,noor.config],[{x:4,z:0,reach:.5},{x:-4,z:6,reach:.5}]);
  ok(Object.isFrozen(mara.config)&&Object.isFrozen(mara.ports)&&mara.config!==noor.config);
  throws(()=>{mara.config.reach=9;},TypeError);
  // Each starts from its own copy of the initial state of the logic.
  mara.initial.steps=5;
  deepEqual([noor.initial,seek.initial],[{steps:0,arrived:false},{steps:0,arrived:false}]);
  mara.initial.steps=0;
  notDeepEqual(mara.module,noor.module);
  for(let tick=0;tick<100;tick++)host.step();
  // Their states advance separately: the faster walker has arrived, the other is still on its way.
  deepEqual([host.state('mara.seek').state,host.state('noor.seek').state.arrived],[{steps:100,arrived:false},true]);
  ok(host.state('noor.seek').state.steps<50);
  // A returned state is a copy: editing it changes nothing in the host.
  host.state('mara.seek').state.steps=0;
  equal(host.state('mara.seek').state.steps,100);
  for(let tick=0;tick<140;tick++)host.step();
  // Module output is ordinary commands: a fresh world replays the journal with no library, registry or host.
  const cold=await createWorld(document,{assetCatalog:await createAssetCatalog([FLAT])});
  t.after(()=>cold.dispose());
  for(const row of world.journal())deepEqual(cold.step(row.commands,{wrenches:row.wrenches}),row);
  deepEqual(cold.checkpoint(),world.checkpoint());

  // Changing one instance leaves its twin's nodes, actor, record and bound configuration exactly as they were.
  const edited=await stage(t,{rows:placements.map(row=>row.name==='noor'?{...row,parameters:{x:-4,z:6}}:row)});
  const mine=(built,name)=>[built.document.scene.nodes.filter(row=>row.id.startsWith(name+'.')),
    built.document.simulation.actors.filter(row=>row.id.startsWith(name+'.')),built.by[name],built.bound.modules.find(row=>row.instance===name).config];
  const original=await stage(t);
  deepEqual(mine(edited,'mara'),mine(original,'mara'));
  notDeepEqual(mine(edited,'noor'),mine(original,'noor'));
  for(let tick=0;tick<240;tick++)edited.host.step();
  // The twins are separate data in one physical world: the walk of one can cost the other a tick
  // (the controller reports it `blocked` on the box floor), never its goal.
  ok(near(edited.world.pose('mara.body').position,world.pose('mara.body').position,.2),'the twin walked the same path');
  ok(Math.abs(edited.host.state('mara.seek').state.steps-host.state('mara.seek').state.steps)<=6,edited.host.state('mara.seek').state.steps+' against '+host.state('mara.seek').state.steps);
  deepEqual([edited.host.state('mara.seek').state.arrived,host.state('mara.seek').state.arrived],[true,true]);
  ok(edited.world.pose('noor.body').position[2]<world.pose('noor.body').position[2]-.5||edited.host.state('noor.seek').state.steps>host.state('noor.seek').state.steps+20,'the edited instance behaves differently');

  // A logic that writes to its configuration faults for the instance that tried, and for no other.
  const greedy={...seek,tick(input){if(input.config.x>0)input.config.reach=5;return seek.tick(input);}};
  const faulty=await stage(t,{logics:[greedy,push]});
  const reports=[0,1,2].map(()=>faulty.host.step().modules.filter(row=>row.id.endsWith('.seek')));
  deepEqual(reports[2].map(row=>[row.id,row.status]),[['mara.seek','fault'],['noor.seek','ok'],['scout.seek','fault']]);
  ok(reports[2][0].suspended&&/read only|read-only|Cannot assign/.test(reports[2][0].reason));
  ok(near([faulty.world.pose('mara.body').position[0],faulty.world.pose('mara.body').position[2]],[-4,0],1e-3),'the faulty walker did not move');
  equal(faulty.host.state('mara.seek').status,'suspended');
  ok(faulty.world.pose('noor.body').position[2]>3.1,'its twin walks');
});

test('a logic is replaced for one instance at a tick boundary, and rolled back when its migration fails',async t=>{
  const {document,instances,host,world}=await stage(t);
  for(let tick=0;tick<30;tick++)host.step();
  // Revision 3 of the walker asks for version 3 of the logic; only mara is rebuilt on it.
  const seek3={...seek,version:3,initial:{steps:0,arrived:false,since:0},
    migrate:(state,from,{ports})=>({...state,since:from,body:ports.self}),
    tick(input){const out=seek.tick(input);return {...out,state:{...input.state,...out.state}};}};
  const walker3={...walker,revision:3,modules:[{...walker.modules[0],version:3}]};
  const library=createCompositionLibrary([...manifests(),walker3]);
  const rebuilt=library.instantiate(ground,placements.map(row=>row.name==='mara'?{...row,composition:pin('walker',3)}:row),{assetCatalog:await createAssetCatalog([FLAT])});
  deepEqual(rebuilt.document,document,'the new revision changes the logic, not the world document');
  const registry=createModuleRegistry([seek,seek3,push]);
  const next=registry.bind(rebuilt.document,rebuilt.instances,{grants:allow(names)}).modules.find(row=>row.instance==='mara');
  equal(next.module.version,3);
  host.stage(next.module);
  equal(host.state('mara.seek').version,2,'nothing changes before the boundary');
  const swapped=host.step().modules;
  deepEqual(swapped.find(row=>row.id==='mara.seek'),{id:'mara.seek',version:3,status:'ok',reload:{outcome:'committed',from:2,to:3}});
  deepEqual(swapped.find(row=>row.id==='noor.seek'),{id:'noor.seek',version:2,status:'ok'});
  deepEqual(host.state('mara.seek').state,{steps:31,arrived:false,since:2,body:'mara.body'});
  // A replacement whose migration fails is refused at the boundary: the old logic runs that tick with its state.
  const broken={...next.module,version:4,migrate(){throw new Error('cannot read the old state');}};
  const before=world.checkpoint();
  host.stage(broken);
  const kept=host.step().modules.find(row=>row.id==='mara.seek');
  deepEqual(kept,{id:'mara.seek',version:3,status:'ok',reload:{outcome:'rolled-back',from:3,to:4,reason:'cannot read the old state'}});
  deepEqual(host.state('mara.seek').state,{steps:32,arrived:false,since:2,body:'mara.body'});
  notDeepEqual(world.checkpoint(),before,'the world still advanced, driven by the logic that stayed');
  // The composition pinned version 2: a host that only provides version 3 is told so.
  throws(()=>createModuleRegistry([seek3,push]).bind(document,instances,{grants:allow(names)}),/mara\.seek: the composition asks for version 2, this host provides 3/);
});

test('an instance is born whole at a tick or not at all; a late refusal leaves state, render, physics and journal as they were',async t=>{
  const {document,instances,world,host}=await stage(t);
  for(let tick=0;tick<20;tick++)host.step();
  const states=()=>Object.fromEntries(describeInstances(document,instances,world).map(row=>[row.name,row]));
  deepEqual(states().east,{name:'east',composition:pin('crate',2),tick:20,state:'partial',entities:[
    {id:'east.box',kind:'body',lifetime:'host',present:false},{id:'east.pad',kind:'sensor',lifetime:'authored',present:true}]});
  deepEqual([states().gate.state,states().light.state,states().mara.entities],['whole','whole',[{id:'mara.body',kind:'actor',lifetime:'authored',present:true}]]);
  const frozen=()=>({checkpoint:world.checkpoint(),journal:world.journal(),render:resolveNodePoses(document,world),instances:states(),modules:host.state('mara.seek')});
  const before=frozen();
  const births=spawnInstances(document,instances,['east','west'],world.tick,{west:[0,0,-2]});
  deepEqual(births,[{body:'east.box',atTick:20},{body:'west.box',atTick:20,position:[-6,2,2]}]);
  // The last operation of the batch is refused: neither crate is born and nothing else moved.
  throws(()=>host.step([],{spawns:[...births,{body:'ground',atTick:20}]}),/host spawn/i);
  throws(()=>host.step([],{spawns:births,wrenches:[{body:'east.box',atTick:20,force:[0,1e9,0]}]}));
  throws(()=>host.step([],{spawns:births.map(row=>({...row,atTick:19}))}));
  deepEqual(frozen(),before);
  // Accepted, both are born in the same tick, the moved one whole at its new place.
  const born=host.step([],{spawns:births});
  deepEqual(born.receipt.spawned.map(row=>[row.id,row.position]),[['east.box',[6,2,4]],['west.box',[-6,2,2]]]);
  deepEqual([states().east.state,states().west.entities[0]],['whole',{id:'west.box',kind:'body',lifetime:'host',present:true,generation:21}]);
  const render=resolveNodePoses(document,world);
  deepEqual([render.absent,render.nodes.find(row=>row.id==='west.label').position],[[],[-6,2.5,2]]);
  throws(()=>spawnInstances(document,instances,['gate'],world.tick),/gate reserved nothing/);
  throws(()=>spawnInstances(document,instances,['east'],world.tick,{west:[0,0,0]}),/offset for an instance that is not in the batch/);
  throws(()=>spawnInstances(document,instances,['nobody'],world.tick),/unknown instance nobody/);
  // Retired the same way, bound to the generation the world holds: a batch built for an earlier tick is refused whole.
  for(let tick=0;tick<30;tick++)host.step();
  const stale=despawnInstances(world,document,instances,['east','west'],world.tick);
  deepEqual(stale.map(row=>[row.body,row.generation]),[['east.box',21],['west.box',21]]);
  host.step();
  const kept=frozen();
  throws(()=>host.step([],{despawns:stale}));
  throws(()=>host.step([],{despawns:[...despawnInstances(world,document,instances,['east'],world.tick),{body:'west.box',atTick:world.tick,generation:20}]}),/generation/);
  deepEqual(frozen(),kept);
  host.step([],{despawns:despawnInstances(world,document,instances,['east'],world.tick)});
  deepEqual([states().east.state,states().west.state,resolveNodePoses(document,world).absent],['partial','whole',['east.box']]);
  throws(()=>despawnInstances(world,document,instances,['east'],world.tick),/east has no dynamic body in the world/);
  // The whole run, births and retirements included, replays on a cold world with no module.
  const cold=await createWorld(document,{assetCatalog:await createAssetCatalog([FLAT])});
  t.after(()=>cold.dispose());
  for(const row of world.journal())deepEqual(cold.step(row.commands,{wrenches:row.wrenches,spawns:row.spawns,despawns:row.despawns}),row);
  deepEqual(cold.checkpoint(),world.checkpoint());
});

test('missing dependency, cycle, incompatible revision and bad wiring are refused with a diagnostic, and nothing changes',async t=>{
  const {document,instances,world,host,assetCatalog}=await stage(t);
  for(let tick=0;tick<10;tick++)host.step();
  const before={document:structuredClone(document),instances:structuredClone(instances),checkpoint:world.checkpoint(),journal:world.journal(),render:resolveNodePoses(document,world)};
  const library=createCompositionLibrary(manifests());
  const place=(extra,rows=placements)=>()=>library.instantiate(document.scene?ground:ground,[...rows,...extra],{assetCatalog});
  // Dependencies and cycles, when the library is created.
  throws(()=>createCompositionLibrary([cart]),/cart@4 needs wheel@1, which is not in the library/);
  throws(()=>createCompositionLibrary([cart,{...wheel,revision:2}]),/cart@4 needs wheel@1/,'a newer wheel does not satisfy the pin');
  throws(()=>createCompositionLibrary([{...lamp,uses:[{name:'twin',composition:pin('lamp',1)}]}]),/dependency cycle through lamp@1/);
  // Revisions: of a composition, of an asset, of a logic.
  throws(place([{name:'extra',composition:pin('door',2)}]),/door@2 is not in the library/);
  const other=await createAssetCatalog([CARVED]);
  throws(()=>library.instantiate(ground,placements,{assetCatalog:other}),new RegExp('idol\\.figure pins statue at revision '+FLAT.sha256.slice(0,12)+', the catalog holds '+CARVED.sha256.slice(0,12)));
  throws(()=>library.instantiate(ground,placements),/idol\.figure shows asset statue: pass the catalog/);
  throws(()=>library.instantiate(ground,placements,{assetCatalog:await0([])}),/idol\.figure needs asset statue, which is not in the catalog/);
  throws(()=>createCompositionLibrary([statue('abc')]),/needs an asset ID and the SHA-256 of its approved revision/);
  throws(()=>createCompositionLibrary([{...statue(FLAT.sha256),bodies:[{node:'figure',mode:'fixed',collider:'exact'}]}]),/no exact collider exists for the asset of figure/);
  const registry=createModuleRegistry([seek,push]), grants=allow(names);
  throws(()=>createModuleRegistry([push]).bind(document,instances,{grants}),/mara\.seek: this host provides no logic named seek/);
  throws(()=>createModuleRegistry([{...seek,version:5},push]).bind(document,instances,{grants}),/mara\.seek: the composition asks for version 2, this host provides 5/);
  // Capabilities are the host's decision, instance by instance.
  throws(()=>registry.bind(document,instances,{grants:{...grants,noor:{seek:['pose']}}}),/noor\.seek: requires a capability it was not granted: intent:self/);
  throws(()=>registry.bind(document,instances,{grants:allow(names.filter(name=>name!=='gate'))}),/gate\.push: requires a capability it was not granted: wrench:subject/);
  // Typed ports: an actor port on a body, a body port on a sensor, a missing or unknown port.
  const rewire=(name,ports)=>instances.map(row=>row.name===name?{...row,modules:[{...row.modules[0],ports}]}:row);
  throws(()=>registry.bind(document,rewire('mara',{self:'gate.leaf'}),{grants}),/mara\.seek: port self expects a actor, gate\.leaf is a body/);
  throws(()=>registry.bind(document,rewire('gate',{subject:'east.pad'}),{grants}),/gate\.push: port subject expects a body, east\.pad is a sensor/);
  throws(()=>registry.bind(document,rewire('gate',{subject:'mara.head'}),{grants}),/gate\.push: port subject expects a body, mara\.head is a node/);
  throws(()=>registry.bind(document,rewire('gate',{subject:'nowhere'}),{grants}),/port subject expects a body, nowhere is not in the document/);
  throws(()=>registry.bind(document,rewire('gate',{}),{grants}),/gate\.push: port subject is not wired/);
  throws(()=>registry.bind(document,rewire('gate',{subject:'gate.leaf',extra:'gate.post'}),{grants}),/gate\.push: unknown port extra/);
  // Configuration is validated against the declaration of the logic.
  const reconfigure=config=>instances.map(row=>row.name==='mara'?{...row,modules:[{...row.modules[0],config}]}:row);
  throws(()=>registry.bind(document,reconfigure({x:400}),{grants}),/mara\.seek: configuration x is outside its declared range -50\.\.50/);
  throws(()=>registry.bind(document,reconfigure({hurry:true}),{grants}),/mara\.seek: unknown configuration hurry/);
  // A logic definition that names no port, a port of the wrong kind, or code by path is refused by the registry.
  for(const [bad,message] of [
    [{...seek,requires:['intent:other']},/capability intent:other names no declared port/],
    [{...seek,requires:['wrench:self']},/wrench needs a port of kind body, self is a actor/],
    [{...seek,ports:{self:'vehicle'}},/invalid typed ports/],
    [{...seek,ref:'./seek.js'},/invalid logic reference/],
    [{...seek,ref:'https://example.org/seek'},/invalid logic reference/],
    [{...seek,config:{x:{type:'number',min:1,max:0,default:0}}},/invalid declaration of configuration x/],
    [{...seek,api:'this.module/2'},/unsupported api/],
    [{...seek,budget:{commands:1}},/invalid budget/],
    [{...seek,tick:'seek.tick'},/invalid identity, version or functions/]])throws(()=>createModuleRegistry([bad]),message);
  throws(()=>createModuleRegistry([seek,seek]),/duplicate logic seek@2/);
  // A scene can only name a logic: a path or a URL is not a reference.
  for(const ref of ['./seek.js','https://example.org/seek','seek.mjs','../seek'])
    throws(()=>createCompositionLibrary([{...walker,modules:[{...walker.modules[0],ref}]}]),/invalid module reference/);
  // Sockets and mounts.
  throws(place([{name:'cap',composition:pin('lamp',1),mount:{instance:'mara',socket:'hand'}}]),/mara has no socket hand for cap/);
  throws(place([{name:'cap',composition:pin('lamp',1),mount:{instance:'ghost',socket:'head'}}]),/cap is mounted on ghost, which is not placed here/);
  throws(place([{name:'ride',composition:pin('crate',2),mount:{instance:'wagon',socket:'hitch'}}]),/ride is mounted on a socket and cannot carry bodies or actors/);
  throws(place([{name:'aa',composition:pin('lamp',1),mount:{instance:'bb',socket:'x'}},{name:'bb',composition:pin('lamp',1),mount:{instance:'aa',socket:'x'}}]),/is mounted on .* in turn/);
  // Joints, actors and ports are checked against the manifest's own bodies and nodes.
  const hinge=door.joints[0];
  for(const [bad,message] of [
    [{...door,joints:[{...hinge,b:'handle'}]},/joint endpoint handle is not a local body/],
    [{...door,joints:[{...hinge,b:'post'}]},/a joint needs two distinct local bodies/],
    [{...door,joints:[{...hinge,kind:'weld'}]},/unknown joint kind weld/],
    [{...door,joints:[{...hinge,options:{limits:[0,{param:'reach'}]}}]},/reference to an undeclared or mistyped parameter reach/],
    [{...door,modules:[{...door.modules[0],ports:{subject:'hinge'}}]},/port subject of module push points at no local node or socket: hinge/],
    [{...door,modules:[door.modules[0],door.modules[0]]},/module push is referenced twice/],
    [{...walker,actors:[{node:'head'}]},/an actor needs its own local root node/],
    [{...walker,actors:[{node:'body'},{node:'body'}]},/an actor needs its own local root node/],
    [{...walker,sockets:[{id:'body'}]},/invalid or duplicate local socket ID/],
    [{...walker,sockets:[{id:'hand',parent:'arm'}]},/unknown local parent of socket hand/],
    [{...lamp,nodes:[{id:'shade',primitive:{kind:'sphere'},asset:{id:'statue',revision:FLAT.sha256}}]},/needs a primitive or an asset, not both/]])
    throws(()=>createCompositionLibrary([bad,wheel]),message);
  throws(()=>createCompositionLibrary([{...cart,joints:[{...cart.joints[0],b:'spare.tyre'}]},wheel]),/a joint needs two distinct local bodies/);
  // An endpoint inside a pinned part must be a body of that part, once the instance is expanded.
  const loose=createCompositionLibrary([{...cart,joints:[{...cart.joints[0],b:'fl.hub'}]},wheel]);
  throws(()=>loose.instantiate(ground,[{name:'wagon',composition:pin('cart',4)}]),/wagon: joint endpoint wagon\.fl\.hub is not a body of this instance/);
  // Every refusal above left the document, the records and the running world as they were.
  deepEqual({document,instances,checkpoint:world.checkpoint(),journal:world.journal(),render:resolveNodePoses(document,world)},before);
  function await0(){return {metadata:()=>undefined};}
});
