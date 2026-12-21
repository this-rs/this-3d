import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {COMPOSITION_FORMAT, createCompositionLibrary} from '@this-rs/3d/compositions';
import {createWorld} from '@this-rs/3d/world';
import {validateSceneV2} from '@this-rs/3d/scene-schema';

const format=COMPOSITION_FORMAT;
const wheel={format,id:'wheel',revision:1,
  parameters:{radius:{type:'number',default:.3,min:.1,max:1}},
  nodes:[{id:'tyre',primitive:{kind:'sphere',radius:{param:'radius'}}}],
  bodies:[{node:'tyre',mode:'fixed',collider:'exact'}]};
const cart={format,id:'cart',revision:3,
  parameters:{length:{type:'number',default:2,min:1,max:4},wheel:{type:'number',default:.3,min:.1,max:.5},
    paint:{type:'color',default:'#335577'},load:{type:'choice',default:'empty',values:['empty','full']}},
  materials:[{id:'body',baseColor:{param:'paint'}}],
  nodes:[
    {id:'deck',material:'body',position:[0,1,0],primitive:{kind:'box',width:{param:'length'},height:.2,depth:1}},
    {id:'flag',parent:'deck',position:[0,.6,0],primitive:{kind:'quad',width:.3,height:.2}},
    {id:'zone',position:[0,1,0],primitive:{kind:'sphere',radius:1.5}}],
  bodies:[{node:'deck',mode:'fixed',collider:'exact',friction:.8},{node:'zone',mode:'fixed',sensor:true,collider:'exact'}],
  uses:[{name:'front',composition:{id:'wheel',revision:1},placement:[.8,.3,0],parameters:{radius:{param:'wheel'}}},
    {name:'rear',composition:{id:'wheel',revision:1},placement:[-.8,.3,0],parameters:{radius:{param:'wheel'}}}],
  modules:[{ref:'hauler',version:2,config:{load:{param:'load'},reach:{param:'length'}}}]};
const empty={format:'this.world/1',scene:{version:'2',nodes:[{id:'ground',position:[0,-.25,0],primitive:{kind:'box',width:40,height:.5,depth:40}}]},
  simulation:{gravity:[0,-9.81,0],bodies:[{id:'ground',mode:'fixed',shape:{kind:'box',halfExtents:[20,.25,20]}}]}};
const placements=[
  {name:'north',composition:{id:'cart',revision:3},placement:[0,0,-6]},
  {name:'south',composition:{id:'cart',revision:3},placement:[0,0,6],parameters:{length:3,wheel:.45,paint:'#aa2200',load:'full'}}];

test('two instances of one composition, with pinned nested parts and validated overrides',async t=>{
  const library=createCompositionLibrary([cart,wheel]);
  deepEqual(library.list(),['cart@3','wheel@1']);
  const sources=structuredClone({cart,wheel,empty,placements});
  const built=library.instantiate(empty,placements);
  deepEqual({cart,wheel,empty,placements},sources,'inputs are not modified');
  deepEqual(library.instantiate(empty,[...placements].reverse()),built,'placement order does not matter');
  const {document,instances,roles}=built;
  validateSceneV2(document.scene);
  deepEqual(document.scene.nodes.map(node=>node.id),['ground',
    'north.deck','north.flag','north.zone','north.front.tyre','north.rear.tyre',
    'south.deck','south.flag','south.zone','south.front.tyre','south.rear.tyre']);
  const node=id=>document.scene.nodes.find(row=>row.id===id), body=id=>document.simulation.bodies.find(row=>row.id===id);
  // Defaults on one side, overrides on the other; children stay local to their parent.
  deepEqual(node('north.deck'),{id:'north.deck',primitive:{kind:'box',width:2,height:.2,depth:1},position:[0,1,-6],material:'north.body'});
  deepEqual(node('south.deck').primitive,{kind:'box',width:3,height:.2,depth:1});
  deepEqual(node('south.flag'),{id:'south.flag',primitive:{kind:'quad',width:.3,height:.2},position:[0,.6,0],parent:'south.deck'});
  deepEqual(node('south.front.tyre'),{id:'south.front.tyre',primitive:{kind:'sphere',radius:.45},position:[.8,.3,6]});
  deepEqual(document.scene.materials,[{id:'north.body',baseColor:'#335577'},{id:'south.body',baseColor:'#aa2200'}]);
  // Exact colliders follow the resolved dimensions; nothing is derived from a mesh.
  deepEqual(body('south.deck'),{id:'south.deck',mode:'fixed',shape:{kind:'box',halfExtents:[1.5,.1,.5]},friction:.8});
  deepEqual(body('north.rear.tyre'),{id:'north.rear.tyre',mode:'fixed',shape:{kind:'sphere',radius:.3}});
  deepEqual(body('south.zone'),{id:'south.zone',mode:'fixed',shape:{kind:'sphere',radius:1.5},sensor:true});
  deepEqual(instances.map(({name,composition,parameters})=>[name,composition,parameters]),[
    ['north',{id:'cart',revision:3},{length:2,wheel:.3,paint:'#335577',load:'empty'}],
    ['south',{id:'cart',revision:3},{length:3,wheel:.45,paint:'#aa2200',load:'full'}]]);
  deepEqual(instances[1].ids,{deck:'south.deck',flag:'south.flag',zone:'south.zone','front.tyre':'south.front.tyre','rear.tyre':'south.rear.tyre'});
  deepEqual(instances[1].bodies,['south.deck','south.zone','south.front.tyre','south.rear.tyre']);
  // Logic is a reference with resolved configuration, for the host's module port.
  deepEqual(instances[1].modules,[{instance:'south',ref:'hauler',version:2,config:{load:'full',reach:3}}]);
  deepEqual(roles.map(({id,role})=>[id,role]),[
    ['north.deck','physical'],['north.flag','visual'],['north.zone','sensor'],['north.front.tyre','physical'],['north.rear.tyre','physical'],
    ['south.deck','physical'],['south.flag','visual'],['south.zone','sensor'],['south.front.tyre','physical'],['south.rear.tyre','physical']]);
  // A real world admits the result, and its geometry is the parametrized one.
  const world=await createWorld(document);
  t.after(()=>world.dispose());
  const top=(x,z)=>world.raycast({origin:[x,5,z],direction:[0,-1,0],maxDistance:6});
  // Rays offset in Z so that they pass beside the wheels.
  equal(top(.9,-5.55).id,'north.deck');equal(top(1.1,-5.55).id,'ground','the default deck is 2 m long');
  equal(top(1.4,6.47).id,'south.deck');equal(top(1.6,6.47).id,'ground','the overridden deck is 3 m long');
  const side=world.raycast({origin:[.8,.3,9],direction:[0,0,-1],maxDistance:5});
  deepEqual([side.id,Math.abs(side.distance-(3-.45))<1e-5],['south.front.tyre',true]);
  // The two results are detached from the library and from each other.
  built.document.scene.nodes[1].primitive.width=99;instances[0].modules.length=0;
  deepEqual(library.instantiate(empty,placements).document.scene.nodes[1].primitive.width,2);
});

test('pinned dependencies, parameters and identities are checked before anything is produced',()=>{
  const library=createCompositionLibrary([cart,wheel]);
  // A newer wheel in the library does not satisfy the cart's pin.
  const wheel2={...wheel,revision:2};
  throws(()=>createCompositionLibrary([cart,wheel2]),/cart@3 needs wheel@1, which is not in the library/);
  deepEqual(createCompositionLibrary([cart,wheel,wheel2]).list(),['cart@3','wheel@1','wheel@2']);
  throws(()=>createCompositionLibrary([cart,wheel,structuredClone(wheel)]),/duplicate wheel@1/);
  const loopA={format,id:'a',revision:1,uses:[{name:'b',composition:{id:'b',revision:1}}]};
  const loopB={format,id:'b',revision:1,uses:[{name:'a',composition:{id:'a',revision:1}}]};
  throws(()=>createCompositionLibrary([loopA,loopB]),/dependency cycle/);
  const chain=Array.from({length:6},(_,i)=>({format,id:'level'+i,revision:1,nodes:[{id:'n',primitive:{kind:'box'}}],
    ...(i<5?{uses:[{name:'inner',composition:{id:'level'+(i+1),revision:1}}]}:{})}));
  throws(()=>createCompositionLibrary(chain),/nests deeper than 4/);
  const bad=mutate=>{const manifest=structuredClone(cart);mutate(manifest);return ()=>createCompositionLibrary([manifest,wheel]);};
  for(const [mutate,pattern] of [
    [m=>m.format='this.composition/2',/unsupported format/],
    [m=>m.revision=0,/invalid manifest identity/],
    [m=>m.id='Cart',/invalid manifest identity/],
    [m=>m.script='run()',/invalid manifest fields/],
    [m=>m.parameters.length.default=9,/invalid range or default for length/],
    [m=>m.parameters.load.values=[],/invalid choices/],
    [m=>m.parameters.paint.default='blue',/invalid default colour/],
    [m=>m.parameters.mass={type:'vector'},/unknown parameter type/],
    [m=>m.nodes[0].primitive.width={param:'missing'},/undeclared or mistyped parameter missing/],
    [m=>m.nodes[0].primitive.width={param:'paint'},/undeclared or mistyped parameter paint/],
    [m=>m.materials[0].baseColor={param:'length'},/undeclared or mistyped parameter length/],
    [m=>m.nodes[1].parent='zone',/unknown or later local parent/],
    [m=>m.nodes[1].id='deck',/duplicate local node/],
    [m=>m.bodies[0].node='flag',/its own local root node/],
    [m=>m.bodies.push({node:'deck',mode:'fixed',collider:'exact'}),/its own local root node/],
    [m=>m.bodies[0].mode='static',/invalid body mode/],
    [m=>m.bodies[0].collider='mesh',/"exact" or an explicit shape/],
    [m=>m.bodies[0].activation='agent',/invalid activation/],
    [m=>m.uses[0].composition.revision=1.5,/invalid pinned dependency/],
    [m=>m.uses[1].name='front',/duplicate local use/],
    [m=>m.modules[0].version='2',/invalid module reference/],
    [m=>m.modules[0].code='x',/invalid module reference fields/],
  ])throws(bad(mutate),pattern);
  for(const notALibrary of [[],null,[null]])throws(()=>createCompositionLibrary(notALibrary),/composition:/);
  // Placement-time refusals.
  const place=(extra,list=placements)=>()=>library.instantiate(empty,[{...list[0],...extra},list[1]]);
  throws(place({parameters:{length:9}}),/north: parameter length is outside its declared range 1\.\.4/);
  throws(place({parameters:{load:'half'}}),/parameter load is outside its declared choice/);
  throws(place({parameters:{paint:'red'}}),/parameter paint is outside its declared color/);
  throws(place({parameters:{speed:3}}),/north: unknown parameter speed/);
  throws(place({composition:{id:'cart',revision:2}}),/cart@2 is not in the library/);
  throws(place({name:'south'}),/duplicate instance name/);
  throws(place({name:'North'}),/invalid or duplicate instance name/);
  throws(place({placement:[0,0]}),/invalid placement/);
  throws(place({rotation:[0,0,0,1]}),/invalid placement fields/);
  throws(()=>library.instantiate({},placements),/expected a world document/);
  const taken=structuredClone(empty);taken.scene.nodes.push({id:'north.deck',primitive:{kind:'box'}});
  throws(()=>library.instantiate(taken,placements),/collides with an existing node/);
  // A nested override outside the child's own range is refused with its full path.
  const wide=structuredClone(cart);wide.parameters.wheel.max=2;
  throws(()=>createCompositionLibrary([wide,wheel]).instantiate(empty,[{...placements[0],parameters:{wheel:1.5}}]),/north\.front: parameter radius is outside its declared range 0\.1\.\.1/);
  // No exact collider exists for a surface: the manifest must say what collides.
  const sign={format,id:'sign',revision:1,nodes:[{id:'face',primitive:{kind:'quad'}}],bodies:[{node:'face',mode:'fixed',collider:'exact'}]};
  throws(()=>createCompositionLibrary([sign]).instantiate(empty,[{name:'s',composition:{id:'sign',revision:1}}]),/no exact collider exists for the quad of face/);
  const proxied=structuredClone(sign);proxied.bodies[0].collider={kind:'box',halfExtents:[.5,.5,.05]};
  deepEqual(createCompositionLibrary([proxied]).instantiate(empty,[{name:'s',composition:{id:'sign',revision:1}}]).roles.map(row=>row.role),['proxy']);
});

test('through the public API: two copies of a prefab are born, one is edited, one retired, and the run replays cold',async t=>{
  const crate={format,id:'crate',revision:1,
    parameters:{size:{type:'number',default:.6,min:.2,max:2}},
    nodes:[{id:'box',position:[0,2,0],primitive:{kind:'box',width:{param:'size'},height:{param:'size'},depth:{param:'size'}}},
      {id:'label',parent:'box',position:[0,.5,0],primitive:{kind:'quad',width:.2,height:.1}},
      {id:'pad',position:[0,2,0],primitive:{kind:'sphere',radius:1.2}}],
    bodies:[{node:'box',mode:'dynamic',collider:'exact',activation:'host'},{node:'pad',mode:'fixed',sensor:true,collider:'exact'}]};
  const library=createCompositionLibrary([crate]);
  const {document,instances}=library.instantiate(empty,[
    {name:'west',composition:{id:'crate',revision:1},placement:[-4,0,0]},
    {name:'east',composition:{id:'crate',revision:1},placement:[4,0,0],parameters:{size:1}}]);
  const world=await createWorld(document), cold=await createWorld(document);
  t.after(()=>{world.dispose();cold.dispose();});
  const [east,west]=instances.map(instance=>instance.ids.box);
  deepEqual([east,west],['east.box','west.box']);
  equal(world.pose(west),undefined);equal(world.pose(east),undefined);
  const born=world.step([],{spawns:[{body:west,atTick:0},{body:east,atTick:0}]});
  deepEqual(born.spawned.map(row=>[row.id,row.position]),[[east,[4,2,0]],[west,[-4,2,0]]]);
  deepEqual(born.sensorEvents,[{sensor:'east.pad',body:east,kind:'enter'},{sensor:'west.pad',body:west,kind:'enter'}]);
  // Same prefab, different parameter: the larger copy is the heavier one.
  ok(world.rigidBodyKinematics(east).mass>4*world.rigidBodyKinematics(west).mass);
  // Edit one copy only, then retire the other.
  world.step([],{wrenches:[{body:west,atTick:1,force:[30,0,0],generation:1}]});
  const retired=world.step([],{despawns:[{body:east,atTick:2,generation:1}]});
  deepEqual(retired.despawned.map(row=>[row.id,row.reason]),[[east,'host-request']]);
  equal(world.pose(east),undefined);ok(world.pose(west).position[0]>-4);
  equal(world.pose('west.label'),undefined,'the visual child never was a body');
  throws(()=>world.step([],{wrenches:[{body:west,atTick:3,force:[1,0,0],generation:0}]}),/stale body generation/);
  throws(()=>world.step([],{spawns:[{body:east,atTick:3}]}),/host spawn/);
  for(let i=0;i<30;i++)world.step();
  for(const row of world.journal())deepEqual(cold.step(row.commands,{wrenches:row.wrenches,despawns:row.despawns,spawns:row.spawns}),row);
  deepEqual(cold.checkpoint(),world.checkpoint());
});
