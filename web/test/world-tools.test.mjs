import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {PROBE_KINDS, createWorldInspector, firstDivergence} from '@this-rs/3d/world-inspect';
import {MODULE_API, createModuleHost} from '@this-rs/3d/modules';
import {checkpointBytes} from '../support/checkpoint-size.mjs';
import {yard, walk} from '../support/world-tools-fixture.mjs';
import {measureInspection} from '../support/world-tools-bench.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const fresh=async(t,document=yard)=>{const world=await createWorld(document);t.after(()=>world.dispose());return world;};
const sphere={kind:'sphere',radius:.2}, padShape={kind:'box',halfExtents:[.5,.25,.5]};
const bouncy=[{kind:'setBody',id:'ball',body:{mode:'dynamic',shape:sphere,restitution:.8}},
  {kind:'setBody',id:'pad',body:{mode:'fixed',shape:padShape,restitution:.8}}];
const everything={entities:true,bounds:true,contacts:true,joints:true,resources:true,
  probes:[{id:'down',kind:'raycast',query:{origin:[0,5,0],direction:[0,-1,0],maxDistance:10}},
    {id:'near the ball',kind:'overlapSphere',query:{center:[3,.7,0],radius:.5}}]};

test('validate and preview change nothing; commit applies a whole batch, at the revision it was written for',()=>{
  const editor=createWorldEditor(yard), original=editor.snapshot();
  deepEqual(original,yard);
  deepEqual(editor.validate(bouncy),{ok:true,findings:[]});
  const seen=editor.preview(bouncy);
  deepEqual([seen.ok,seen.findings,seen.revision],[true,[],0]);
  deepEqual(seen.changes,[{kind:'body',id:'ball',change:'changed'},{kind:'body',id:'pad',change:'changed'}]);
  equal(seen.document.simulation.bodies.find(body=>body.id==='ball').restitution,.8);
  // The candidate is the caller's copy, and neither call moved the document.
  seen.document.scene.nodes.length=0;
  deepEqual(editor.snapshot(),original);equal(editor.revision,0);equal(editor.canUndo,false);

  deepEqual(editor.commit(0,bouncy),{revision:1,changes:seen.changes});
  const edited=editor.snapshot();
  equal(edited.simulation.bodies.find(body=>body.id==='pad').restitution,.8);
  // The order of bodies is part of the world: an edited component keeps its place.
  deepEqual(edited.simulation.bodies.map(body=>body.id),yard.simulation.bodies.map(body=>body.id));
  throws(()=>editor.commit(0,bouncy),/stale revision 0, the document is at 1/);
  // A batch that changes nothing is no revision and no history entry.
  deepEqual(editor.commit(1,bouncy),{revision:1,changes:[]});
  equal(editor.undo(1),2);deepEqual(editor.snapshot(),original);
  equal(editor.redo(2),3);deepEqual(editor.snapshot(),edited);
  throws(()=>editor.redo(3),/nothing to redo/);throws(()=>editor.undo(2),/stale revision/);
  equal(editor.undo(3),4);
  // A new edit after an undo forgets what was undone.
  equal(editor.commit(4,[{kind:'setTransform',id:'puck',position:[-2,.1,0]}]).revision,5);
  equal(editor.canRedo,false);
  // The snapshot is detached, and the source was never touched.
  editor.snapshot().scene.nodes.length=0;
  equal(editor.snapshot().scene.nodes.length,9);
  equal(yard.simulation.bodies.find(body=>body.id==='ball').restitution,undefined);
  // The history is bounded.
  const short=createWorldEditor(yard,{historyLimit:2});
  for(let i=0;i<4;i++)short.commit(i,[{kind:'setTransform',id:'puck',position:[-2-i,.1,0]}]);
  equal(short.undo(4),5);equal(short.undo(5),6);throws(()=>short.undo(6),/nothing to undo/);
  equal(short.snapshot().scene.nodes.find(node=>node.id==='puck').position[0],-3);
  throws(()=>createWorldEditor(yard,{historyLimit:0}),/history limit/);throws(()=>createWorldEditor(yard,{live:true}),/invalid options/);
  throws(()=>createWorldEditor({...yard,format:'this.world/0'}),/Invalid world format/);
});

test('a refused batch names its fault and leaves document, revision and history as they were',async()=>{
  const editor=createWorldEditor(yard);
  editor.commit(0,[{kind:'setTransform',id:'puck',position:[-2,.1,0]}]);
  const before=editor.snapshot();
  const refused=(commands,path,message)=>{
    const result=editor.validate(commands);
    equal(result.ok,false,JSON.stringify(commands));
    ok(result.findings.some(finding=>finding.path===path&&message.test(finding.message)),JSON.stringify(result.findings));
    const preview=editor.preview(commands);
    deepEqual([preview.ok,preview.document,preview.changes],[false,null,[]]);
    throws(()=>editor.commit(1,commands),error=>error instanceof RangeError&&Array.isArray(error.findings)&&error.findings.length===result.findings.length);
    deepEqual(editor.snapshot(),before);equal(editor.revision,1);equal(editor.canRedo,false);
  };
  const move={kind:'setTransform',id:'crate',position:[0,.8,0]};
  // The command itself.
  refused([{kind:'teleport',id:'crate'}],'commands[0].kind',/unknown command/);
  refused([move,{kind:'setTransform',id:'ghost',position:[0,0,0]}],'commands[1].id',/unknown node/);
  refused([{kind:'setTransform',id:'crate'}],'commands[0]',/at least one of/);
  refused([{kind:'setTransform',id:'crate',rotation:[0,0,0],quaternion:[0,0,0,1]}],'commands[0].quaternion',/not both/);
  refused([{kind:'setTransform',id:'crate',velocity:[1,0,0]}],'commands[0].velocity',/unknown field/);
  refused([{kind:'setBody',id:'handle',body:{mode:'dynamic',shape:sphere}}],'commands[0].id',/an entity is a root node/);
  refused([{kind:'setBody',id:'ball',body:{id:'ball',mode:'dynamic',shape:sphere}}],'commands[0].body.id',/named by the command/);
  refused([{kind:'setActor',id:'ball',actor:null}],'commands[0].actor',/no such component/);
  refused([{kind:'setBody',id:'ball'}],'commands[0].body',/expected a component or null/);
  refused([{kind:'addEntity',node:{id:'crate',primitive:{kind:'sphere'}}}],'commands[0].node.id',/exists/);
  refused([{kind:'addEntity',node:{id:'knob',parent:'lid',primitive:{kind:'sphere'}}}],'commands[0].node.parent',/root node/);
  refused([{kind:'removeEntity',id:'handle'}],'commands[0].id',/its parts leave with it/);
  refused([{kind:'removeMaterial',id:'chrome'}],'commands[0].id',/unknown material/);
  refused([{kind:'setMaterial',material:{baseColor:'#fff'}}],'commands[0].material.id',/identifier/);
  refused([],'commands',/1 to 256 commands/);refused('move','commands',/1 to 256 commands/);
  refused([null],'commands[0]',/expected a command object/);
  refused([{kind:'setTransform',id:'crate',position:[0,()=>1,0]}],'commands',/plain data/);
  // The candidate as a whole, by the world's own admission. A valid command before the fault changes nothing either.
  refused([move,{kind:'setBody',id:'ball',body:{mode:'liquid',shape:sphere}}],'document',/Invalid body ball/);
  refused([{kind:'setBody',id:'ball',body:{mode:'dynamic',shape:{kind:'sphere',radius:-1}}}],'document',/./);
  refused([{kind:'setActor',id:'walker',actor:{speed:99}}],'document',/Invalid actor walker/);
  refused([{kind:'setTransform',id:'crate',position:[0,'high',0]}],'document',/./);
  refused([{kind:'removeMaterial',id:'paint'}],'document',/node\.material: invalid value/);
  refused([{kind:'setNodeMaterial',id:'crate',material:'chrome'}],'document',/node\.material: invalid value/);
  refused([{kind:'removeEntity',id:'walker'},{kind:'setActor',id:'walker',actor:{speed:1}}],'commands[1].id',/unknown node/);
  // What the editor refuses, the world refuses with the same words; what it commits, the world admits.
  const broken=structuredClone(before);
  broken.simulation.bodies.find(body=>body.id==='ball').mode='liquid';
  throws(()=>validateWorldDocument(broken),/Invalid body ball/);
  await rejects(createWorld(broken),/Invalid body ball/);
  const world=await createWorld(before);
  equal(world.pose('puck').position[0],-2);
  world.dispose();
});

test('components, entities and resources are edited in one transaction',async t=>{
  const editor=createWorldEditor(yard);
  // A resource transaction: a texture, a material that uses it, two nodes moved to it, the old material retired.
  const texture={id:'grid',kind:'procedural',procedural:{type:'checker'}}, steel={id:'steel',baseColor:'#8899aa',baseColorTexture:'grid',mapping:'triplanar'};
  const repaint=[{kind:'removeMaterial',id:'paint'},{kind:'setNodeMaterial',id:'crate',material:'steel'},{kind:'setNodeMaterial',id:'lid',material:'steel'},
    {kind:'setMaterial',material:steel},{kind:'setTexture',texture}];
  // The references are judged on the result, so the order inside the batch does not matter…
  deepEqual(editor.preview(repaint).changes,editor.preview([...repaint].reverse()).changes);
  deepEqual(editor.commit(0,repaint).changes,[{kind:'node',id:'crate',change:'changed'},{kind:'node',id:'lid',change:'changed'},
    {kind:'material',id:'paint',change:'removed'},{kind:'material',id:'steel',change:'added'},{kind:'texture',id:'grid',change:'added'}]);
  // …but half of it is refused: the texture is in use, the old material is gone.
  deepEqual(editor.validate([{kind:'removeTexture',id:'grid'}]).findings.map(finding=>finding.path),['document']);
  deepEqual(editor.validate([{kind:'setNodeMaterial',id:'crate',material:'paint'}]).findings.map(finding=>finding.path),['document']);
  deepEqual(editor.snapshot().scene.materials,[steel]);deepEqual(editor.snapshot().scene.textures,[texture]);
  // Replacing a resource keeps its place and every reference to it.
  editor.commit(1,[{kind:'setMaterial',material:{...steel,roughness:.2}}]);
  equal(editor.snapshot().scene.materials[0].roughness,.2);

  // Entities: one added with its body, one removed with its part and its body.
  const added=editor.commit(2,[{kind:'addEntity',node:{id:'post',position:[5,.5,0],primitive:{kind:'box',width:.2,height:1,depth:.2}},body:{mode:'fixed',shape:{kind:'box',halfExtents:[.1,.5,.1]}}},
    {kind:'removeEntity',id:'lid'},{kind:'setActor',id:'walker',actor:{speed:3,radius:.3}},{kind:'setNodeMaterial',id:'crate',material:null}]);
  deepEqual(added.changes,[{kind:'node',id:'crate',change:'changed'},{kind:'node',id:'handle',change:'removed'},{kind:'node',id:'lid',change:'removed'},{kind:'node',id:'post',change:'added'},
    {kind:'body',id:'lid',change:'removed'},{kind:'body',id:'post',change:'added'},{kind:'actor',id:'walker',change:'changed'}]);
  const document=editor.snapshot();
  deepEqual(document.simulation.actors,[{id:'walker',speed:3,radius:.3}]);
  // A component removed and put back; a transform whose two forms replace each other.
  editor.commit(3,[{kind:'setBody',id:'puck',body:null},{kind:'setTransform',id:'puck',rotation:[0,.5,0]}]);
  editor.commit(4,[{kind:'setBody',id:'puck',body:{mode:'dynamic',shape:{kind:'box',halfExtents:[.2,.1,.2]}}},{kind:'setTransform',id:'puck',quaternion:[0,0,0,1],scale:null}]);
  const puck=editor.snapshot().scene.nodes.find(node=>node.id==='puck');
  deepEqual([puck.rotation,puck.quaternion],[undefined,[0,0,0,1]]);
  equal(editor.snapshot().simulation.bodies.at(-1).id,'puck');

  // Every committed revision is a document the world admits and runs.
  for(;;){
    const world=await fresh(t,editor.snapshot());
    world.step(walk(world));
    equal(world.tick,1);
    if(!editor.canUndo)break;
    editor.undo(editor.revision);
  }
  deepEqual(editor.snapshot(),yard);
});

test('an edit made outside the engine has its physical effect in the world built from it',async t=>{
  // Before: no restitution, the ball stays on the pad. After: 0.8 on both, it rebounds to e² of its drop.
  const editor=createWorldEditor(yard);
  const flight=async document=>{
    const world=await fresh(t,document), inspector=createWorldInspector(world,document);
    let touched=null, apex=0;
    for(let tick=0;tick<150;tick++){
      inspector.step(walk(world));
      if(touched===null&&inspector.capture({contacts:true}).contacts.pairs.some(pair=>pair.includes('ball')))touched=world.tick;
      if(touched!==null)apex=Math.max(apex,world.pose('ball').position[1]);
    }
    return {touched,apex};
  };
  const dead=await flight(editor.snapshot());
  editor.commit(0,bouncy);
  const lively=await flight(editor.snapshot());
  // Free fall of 1.3 m from rest takes sqrt(2 × 1.3 / 9.81) s = 30.9 ticks.
  equal(dead.touched,31);equal(lively.touched,31);
  ok(dead.apex<.7001,'without restitution the ball never rises above its rest: '+dead.apex);
  const rise=lively.apex-.7, analytic=.8*.8*1.3;
  ok(Math.abs(rise-analytic)<.03*analytic,'rebound of '+rise+' m for e² × drop = '+analytic);
});

test('the editor and the inspector load and work without starting the physics, and name no renderer',()=>{
  // Statically: follow every relative import and collect the packages that are named.
  const packagesOf=entry=>{
    const seen=new Set(), packages=new Set();
    const visit=file=>{
      if(seen.has(file))return;
      seen.add(file);
      for(const [, specifier] of readFileSync(file,'utf8').matchAll(/^\s*(?:import|export)\b(?:[^'"]*?\bfrom)?\s*['"]([^'"]+)['"]/gm)){
        if(specifier.startsWith('.'))visit(resolve(dirname(file),specifier));else packages.add(specifier);
      }
    };
    visit(resolve(here,entry));
    return {packages:[...packages].sort(),files:seen.size};
  };
  // Neither names a package: the admission of a document lives apart from the physics binding, and the
  // engine reaches that same admission.
  deepEqual(packagesOf('../authoring/world-inspect.js').packages,[]);
  deepEqual(packagesOf('../authoring/world-editor.js').packages,[]);
  ok(packagesOf('../authoring/world-editor.js').files>8);
  deepEqual(packagesOf('../src/world.js').packages,['@dimforge/rapier3d-compat']);
  // Dynamically: every way of starting WebAssembly is counted. Editing, validating and comparing traces
  // start none; creating a world from the edited document does, which shows the counter sees the engine.
  const script=`
    let started=0;
    for(const name of ['instantiate','instantiateStreaming','compile','compileStreaming','Module','Instance']){
      WebAssembly[name]=new Proxy(WebAssembly[name],{
        apply(target,self,args){started++;return Reflect.apply(target,self,args);},
        construct(target,args){started++;return Reflect.construct(target,args,target);}});
    }
    const {createWorldEditor}=await import('@this-rs/3d/world-editor');
    const {firstDivergence}=await import('@this-rs/3d/world-inspect');
    const {yard}=await import('./support/world-tools-fixture.mjs');
    const editor=createWorldEditor(yard);
    const preview=editor.preview([{kind:'setBody',id:'ball',body:{mode:'dynamic',shape:{kind:'sphere',radius:.2},restitution:.8}}]);
    const committed=editor.commit(0,[{kind:'setTransform',id:'puck',position:[-2,.1,0]}]);
    const refused=editor.validate([{kind:'setBody',id:'ball',body:{mode:'liquid',shape:{kind:'sphere',radius:.2}}}]);
    editor.undo(1);editor.redo(2);
    const parted=firstDivergence([{tick:1,x:[1,2]}],[{tick:1,x:[1,3]}]);
    // Anything started in the background by the calls above has had time to show.
    await new Promise(resolve=>setTimeout(resolve,100));
    const whileEditing=started;
    const {createWorld}=await import('@this-rs/3d/world');
    const world=await createWorld(editor.snapshot());
    const x=world.pose('puck').position[0];
    world.dispose();
    console.log(JSON.stringify({whileEditing,withAWorld:started>0,preview:preview.changes,revision:committed.revision,refused:refused.findings[0].message,parted,x}));`;
  const done=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:resolve(here,'..'),encoding:'utf8',timeout:60_000});
  equal(done.status,0,done.stderr);
  deepEqual(JSON.parse(done.stdout),{whileEditing:0,withAWorld:true,preview:[{kind:'body',id:'ball',change:'changed'}],revision:1,refused:'Invalid body ball',
    parted:{tick:1,index:0,path:'x[1]',a:2,b:3},x:-2});
});

test('a capture reads entities, touching pairs, probes and resources at the committed tick',async t=>{
  const world=await fresh(t), inspector=createWorldInspector(world,yard);
  const start=inspector.capture(everything);
  equal(start.status,'ok');equal(start.tick,0);
  // Entities: every root of the document, with what the world says of it.
  deepEqual(start.entities.map(entity=>entity.id),['base','crate','lid','pad','ball','puck','gate','walker']);
  for(const entity of start.entities){
    equal(entity.present,true);equal(entity.lifetime,'authored');
    const pose=world.pose(entity.id);
    deepEqual(entity.pose,{position:pose.position,rotation:pose.rotation});
  }
  const crate=start.entities.find(entity=>entity.id==='crate');
  deepEqual(crate.components,['transform','visual','body']);
  deepEqual(crate.kinematics,world.rigidBodyKinematics('crate'));equal(crate.generation,0);
  deepEqual(start.entities.find(entity=>entity.id==='walker').components,['transform','visual','actor']);
  deepEqual(start.entities.find(entity=>entity.id==='gate').components,['transform','visual','sensor']);
  // Touching pairs: the stack, not the sensor that overlaps it, not the ball still in the air; the puck is on the ground.
  deepEqual(start.contacts,{margin:.002,pairs:[['base','crate'],['crate','lid']],grounded:['puck','walker'],skipped:[],truncated:false});
  // Probes are the world's own queries, by name.
  deepEqual(start.probes[0],{id:'down',kind:'raycast',result:world.raycast(everything.probes[0].query)});
  deepEqual(start.probes[0].result,{id:'lid',tick:0,distance:3.5,position:[0,1.5,0],normal:[0,1,0]});
  deepEqual(start.probes[1].result.hits.map(hit=>hit.id),['pad']);
  // Resources, the checkpoint weighed as the support helper weighs it.
  deepEqual(start.resources,{entities:8,present:8,bodies:{fixed:2,dynamic:4,kinematic:0},sensors:1,actors:1,joints:0,nodes:9,materials:1,textures:0,
    checkpointBytes:checkpointBytes(world.checkpoint()).total});
  equal(start.cost.bytes,JSON.stringify({...start,cost:undefined}).length);
  ok(start.cost.millis>=0);

  // The ball lands on the pad at tick 31 and is listed from that tick on.
  const landed=[];
  for(let tick=0;tick<60;tick++){
    world.step(walk(world));
    const {contacts}=inspector.capture({contacts:true});
    if(contacts.pairs.some(pair=>pair[0]==='ball'&&pair[1]==='pad'))landed.push(world.tick);
    deepEqual(contacts.grounded,['puck','walker']);
  }
  deepEqual(landed,Array.from({length:30},(_,i)=>31+i));
  deepEqual(inspector.capture({probes:[everything.probes[1]]}).probes[0].result.hits.map(hit=>hit.id),['ball','pad']);
  // A probe that finds nothing is null, not missing.
  equal(inspector.capture({probes:[{id:'up',kind:'raycast',query:{origin:[9,9,9],direction:[0,1,0],maxDistance:1}}]}).probes[0].result,null);
  deepEqual(PROBE_KINDS,['raycast','overlapSphere','overlapBox','overlapCapsule','sweepSphere','sweepBox','sweepCapsule','overlap','sweep','sweepAll']);
});

test('the margin decides what touches: a 1.5 mm gap is a pair at 2 mm and none at 1 mm',async t=>{
  // No gravity, so the gaps stay what they were written as.
  const still={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'left',position:[0,1,0],primitive:{kind:'box',width:.5,height:.5,depth:.5}},
    {id:'right',position:[.5015,1,0],primitive:{kind:'box',width:.5,height:.5,depth:.5}},
    {id:'low',position:[3,.2015,0],primitive:{kind:'sphere',radius:.2}},
    {id:'tilted',position:[6,.5,0],quaternion:[0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8)],primitive:{kind:'box',width:.6,height:.2,depth:.6}},
    {id:'rod',position:[9,.3515,0],primitive:{kind:'capsule',radius:.1,halfHeight:.25}},
    {id:'knot',position:[12,1,0],primitive:{kind:'sphere',radius:.2}}]},
    simulation:{gravity:[0,0,0],bodies:[
      {id:'left',mode:'dynamic',shape:{kind:'box',halfExtents:[.25,.25,.25]}},{id:'right',mode:'dynamic',shape:{kind:'box',halfExtents:[.25,.25,.25]}},
      {id:'low',mode:'dynamic',shape:{kind:'sphere',radius:.2}},
      {id:'tilted',mode:'dynamic',shape:{kind:'box',halfExtents:[.3,.1,.3]}},
      {id:'rod',mode:'dynamic',shape:{kind:'capsule',radius:.1,halfHeight:.25}},
      {id:'knot',mode:'dynamic',shape:{kind:'compound',parts:[{shape:{kind:'sphere',radius:.2},position:[0,0,0]}]}}]}};
  const world=await fresh(t,still);
  const at=margin=>createWorldInspector(world,still,{margin}).capture({contacts:true}).contacts;
  deepEqual(at(.002),{margin:.002,pairs:[['left','right']],grounded:['low','rod'],skipped:[],truncated:false});
  deepEqual(at(.001),{margin:.001,pairs:[],grounded:[],skipped:[],truncated:false});
  // A view of the world that offers no `touching`: one query per body, which knows three shapes and says which it left out.
  const asking=({tick,pose,overlapSphere,overlapBox,overlapCapsule})=>({tick,pose,overlapSphere,overlapBox,overlapCapsule});
  deepEqual(createWorldInspector(asking(world),still).capture({contacts:true}).contacts,{margin:.002,pairs:[['left','right']],grounded:['low','rod'],skipped:['knot'],truncated:false});
  // A box turned 45° about Z reaches (0.3 + 0.1)/√2 below its centre: 0.283 m, so 0.217 m above the ground here.
  deepEqual(at(.1).grounded,['low','rod']);
  const lowered=structuredClone(still);
  lowered.scene.nodes[3].position[1]=.4/Math.SQRT2+.0015;
  const other=await fresh(t,lowered);
  for(const view of [other,asking(other)])deepEqual(createWorldInspector(view,lowered).capture({contacts:true}).contacts.grounded,['low','rod','tilted']);
  deepEqual(createWorldInspector(other,lowered,{margin:.001}).capture({contacts:true}).contacts.grounded,[]);
  throws(()=>createWorldInspector(world,still,{margin:.5}),/margin/);throws(()=>createWorldInspector(world,still,{margin:-1}),/margin/);
});

// A clock the test moves by hand, and a world that charges time to it: 4 ms a step, 0.5 ms a read.
const charged=world=>{
  const clock={t:0,reads:0};
  const wrapped=new Proxy(world,{get(target,key){
    const value=target[key];
    if(typeof value!=='function')return value;
    if(key==='step')return (...args)=>{clock.t+=4;return target.step(...args);};
    return (...args)=>{clock.t+=.5;clock.reads++;return target[key](...args);};
  }});
  return {clock,wrapped,now:()=>clock.t};
};

test('inspecting is read-only: the same receipts and checkpoints with every capture, with failed captures, and with none',async t=>{
  const quiet=await fresh(t), watched=await fresh(t), starved=await fresh(t);
  const full=createWorldInspector(watched,yard), none=createWorldInspector(starved,yard,{budget:{bytes:1}});
  const traces={quiet:[],watched:[],starved:[]}, captures=[];
  let middle;
  for(let tick=0;tick<150;tick++){
    traces.quiet.push(quiet.step(walk(quiet)));
    traces.watched.push(full.step(walk(watched)));
    captures.push(full.capture(everything));
    traces.starved.push(none.step(walk(starved)));
    equal(none.capture(everything).status,'unavailable');
    if(tick===74)middle=watched.checkpoint();
  }
  equal(captures.every(capture=>capture.status==='ok'),true);
  equal(firstDivergence(traces.quiet,traces.watched),null);equal(firstDivergence(traces.quiet,traces.starved),null);
  deepEqual(traces.watched,traces.quiet);deepEqual(traces.starved,traces.quiet);
  deepEqual(watched.checkpoint(),quiet.checkpoint());deepEqual(starved.checkpoint(),quiet.checkpoint());
  equal(firstDivergence([watched.checkpoint()],[quiet.checkpoint()]),null);
  // From a checkpoint taken while being watched, an unwatched world reaches the same end.
  const resumed=await createWorld(yard,{snapshot:middle});t.after(()=>resumed.dispose());
  while(resumed.tick<150)resumed.step(walk(resumed));
  deepEqual(resumed.checkpoint(),quiet.checkpoint());
  // A second watched run gives the same captures, cost aside.
  const again=await fresh(t), second=createWorldInspector(again,yard), repeated=[];
  for(let tick=0;tick<150;tick++){second.step(walk(again));repeated.push(second.capture(everything));}
  equal(firstDivergence(captures,repeated,{ignore:['cost']}),null);
  deepEqual(full.report().capture.ok,150);deepEqual(none.report().capture,{ok:0,unavailable:150,maxBytes:0,totalMillis:0,maxMillis:0,reasons:{'over budget':150}});
});

test('a capture that cannot be taken is reported, not thrown, and the next one works',async t=>{
  const world=await fresh(t), {clock,wrapped,now}=charged(world);
  // Over the byte budget, then over the time budget (four reads at 0.5 ms for a budget of 1 ms).
  const small=createWorldInspector(wrapped,yard,{budget:{bytes:600},now}), tight=createWorldInspector(wrapped,yard,{budget:{bytes:600,millis:1},now});
  const large=small.capture({entities:true});
  deepEqual([large.status,large.tick],['unavailable',0]);ok(/^over budget: \d{4} bytes for a budget of 600$/.test(large.reason),large.reason);
  const before=clock.reads;
  deepEqual(tight.capture({probes:Array.from({length:4},(_,i)=>({id:'p'+i,kind:'raycast',query:everything.probes[0].query}))}),
    {status:'unavailable',tick:0,reason:'over budget: 1.5 ms for a budget of 1'});
  // It stopped at the third read: the fourth was never asked of the world.
  equal(clock.reads,before+3);
  // The same between two entities: this one would have taken 14 ms.
  equal(tight.capture({entities:true}).reason,'over budget: 2 ms for a budget of 1');
  equal(tight.capture({probes:[everything.probes[0]]}).status,'ok');
  // A world that does not offer a read, or whose read fails.
  const narrow={tick:world.tick,pose:id=>world.pose(id)};
  const limited=createWorldInspector(narrow,yard);
  deepEqual(limited.capture({contacts:true}),{status:'unavailable',tick:0,reason:'failed: the world offers no overlapBox'});
  deepEqual(limited.capture({resources:true}),{status:'unavailable',tick:0,reason:'failed: the world offers no checkpoint'});
  equal(limited.capture({entities:true}).status,'ok');
  const faulty=new Proxy(world,{get:(target,key)=>key==='raycast'?()=>{throw new Error('sensor offline');}:typeof target[key]==='function'?target[key].bind(target):target[key]});
  const patient=createWorldInspector(faulty,yard);
  deepEqual(patient.capture(everything),{status:'unavailable',tick:0,reason:'failed: sensor offline'});
  equal(patient.capture({entities:true,contacts:true}).status,'ok');
  // A request out of contract, and a clock that breaks.
  for(const request of [{everything:true},{probes:[{id:'x',kind:'step',query:{}}]},{probes:[{kind:'raycast'}]},{probes:Array(65).fill(everything.probes[0])},'all'])
    ok(/^failed: invalid request/.test(patient.capture(request).reason),JSON.stringify(request));
  let broken=false;
  const fragile=createWorldInspector(world,yard,{now:()=>{if(broken)throw new Error('no clock');return 0;}});
  broken=true;
  deepEqual(fragile.capture({entities:true}),{status:'unavailable',tick:0,reason:'failed: no clock'});
  // The step is the world's own even then: taken, returned, only not timed.
  const receipt=fragile.step(walk(world));
  equal(receipt.tick,1);equal(world.tick,1);
  deepEqual(fragile.report().engine,{ticks:1,timed:0,totalMillis:0,maxMillis:0,overBudget:[]});
  broken=false;
  equal(fragile.capture({entities:true}).tick,1);
  deepEqual(patient.report().capture.reasons,{failed:6});
  deepEqual(tight.report().capture,{ok:1,unavailable:2,maxBytes:tight.report().capture.maxBytes,totalMillis:.5,maxMillis:.5,reasons:{'over budget':2}});
  // An error thrown by the step itself is not swallowed: it is the run's, not the inspector's.
  throws(()=>fragile.step([{actor:'nobody',move:[1,0],observedAt:world.tick}]));
  equal(clock.reads>0,true);
});

test('capture time and engine time are counted apart, each against its own budget',async t=>{
  const world=await fresh(t), {clock,wrapped,now}=charged(world);
  const inspector=createWorldInspector(wrapped,yard,{engineMillis:3,budget:{millis:20},now});
  for(let tick=0;tick<20;tick++){
    inspector.step(walk(world));
    equal(inspector.capture({entities:true}).status,'ok');
  }
  const {engine,capture}=inspector.report();
  // Every step took 4 ms on the test clock, over its 3 ms: all 20 ticks are named, and no capture time is in the total.
  deepEqual(engine,{ticks:20,timed:20,totalMillis:80,maxMillis:4,overBudget:Array.from({length:20},(_,i)=>i+1)});
  // Each capture read the world 8 + 6 + 6 + 8 times (poses, kinematics, references, removals).
  equal(capture.ok,20);equal(capture.maxMillis,capture.totalMillis/20);
  // One more read, on the inspector's side: whether this world tells where its steps go. It does not, and is not asked again.
  equal(capture.totalMillis,clock.t-80-.5);equal(capture.maxMillis,14);
  // With the budgets exchanged, the captures are refused and the steps are in budget.
  const swapped=createWorldInspector(wrapped,yard,{engineMillis:10,budget:{millis:3},now});
  swapped.step(walk(world));
  equal(swapped.capture({entities:true}).status,'unavailable');
  deepEqual(swapped.report().engine.overBudget,[]);
  throws(()=>createWorldInspector(world,yard,{engineMillis:-1}),/engine budget/);
  throws(()=>createWorldInspector(world,yard,{budget:{captures:1}}),/capture budget/);
  throws(()=>createWorldInspector(world,yard,{budget:{bytes:0}}),/capture budget/);
  throws(()=>createWorldInspector(world,yard,{now:3}),/now/);throws(()=>createWorldInspector(world,yard,{verbose:true}),/invalid options/);
});

test('the first tick at which two runs part is found, in receipts and in captures',async t=>{
  // A push on the puck at one chosen tick: the receipt of the next tick carries it, and the puck has moved by then.
  const pushed=async at=>{
    const world=await fresh(t), inspector=createWorldInspector(world,yard), receipts=[], captures=[];
    for(let tick=0;tick<130;tick++){
      receipts.push(world.step(walk(world),at===world.tick?{wrenches:[{body:'puck',atTick:world.tick,force:[.5,0,0]}]}:undefined));
      captures.push(inspector.capture({entities:true}));
    }
    return {receipts,captures};
  };
  const plain=await pushed(-1), twin=await pushed(-1);
  equal(firstDivergence(plain.receipts,twin.receipts),null);
  equal(firstDivergence(plain.captures,twin.captures,{ignore:['cost']}),null);
  for(const at of [0,36,128]){
    const other=await pushed(at);
    const receipt=firstDivergence(plain.receipts,other.receipts);
    deepEqual([receipt.tick,receipt.index,receipt.path,receipt.a],[at+1,at,'wrenches',undefined]);
    const capture=firstDivergence(plain.captures,other.captures,{ignore:['cost']});
    equal(capture.tick,at+1);equal(capture.index,at);
    // The puck is the sixth entity; its first difference is the x of its pose.
    equal(capture.path,'entities[5].pose.position[0]');
    ok(capture.b>capture.a,'pushed along +x: '+capture.a+' → '+capture.b);
    // Swapping the traces swaps the values, not the tick.
    deepEqual(firstDivergence(other.captures,plain.captures,{ignore:['cost']}),{...capture,a:capture.b,b:capture.a});
  }
  // A difference the receipts never show: the same commands on an edited document.
  const editor=createWorldEditor(yard);
  editor.commit(0,bouncy);
  const edited=await fresh(t,editor.snapshot()), watcher=createWorldInspector(edited,editor.snapshot()), lively={receipts:[],captures:[]};
  for(let tick=0;tick<130;tick++){lively.receipts.push(edited.step(walk(edited)));lively.captures.push(watcher.capture({entities:true}));}
  equal(firstDivergence(plain.receipts,lively.receipts),null);
  const bounce=firstDivergence(plain.captures,lively.captures,{ignore:['cost']});
  // The ball is first listed against the pad at tick 31, already 2 cm into it: the step that brought it there
  // saw no contact yet. Restitution acts in the next step, so the runs part at tick 32, on the ball.
  equal(bounce.tick,32);ok(/^entities\[4\]\./.test(bounce.path),bounce.path);
  ok(plain.captures[30].entities[4].pose.position[1]<.7-.015,'2 cm into the pad at tick 31');
  // Without `ignore`, two honest traces part on their first record, on the time the capture took… unless the clock says otherwise.
  const timed=firstDivergence(plain.captures,twin.captures);
  ok(timed===null||timed.path==='cost.millis');
  // Lengths, bytes and bad input.
  deepEqual(firstDivergence(plain.receipts,plain.receipts.slice(0,100)),{tick:101,index:100,path:'',a:'record',b:undefined});
  deepEqual(firstDivergence([{tick:1,bytes:Uint8Array.of(1,2,3)}],[{tick:1,bytes:Uint8Array.of(1,2,4)}]),{tick:1,index:0,path:'bytes[2]',a:3,b:4});
  deepEqual(firstDivergence([{tick:1,v:NaN}],[{tick:1,v:NaN}]),null);
  deepEqual(firstDivergence([{tick:1,v:0}],[{tick:1,v:-0}]),{tick:1,index:0,path:'v',a:0,b:-0});
  // Within a tolerance numbers are the same, and only numbers.
  deepEqual(firstDivergence([{tick:1,v:[1,2]},{tick:2,v:[1,2]}],[{tick:1,v:[1.001,2]},{tick:2,v:[1,2.01]}],{tolerance:.005}),{tick:2,index:1,path:'v[1]',a:2,b:2.01});
  equal(firstDivergence([{tick:1,v:'1'}],[{tick:1,v:1}],{tolerance:9}).path,'v');
  for(const tolerance of [-1,NaN,'1'])throws(()=>firstDivergence([],[],{tolerance}),/invalid options/);
  throws(()=>firstDivergence({},[]),/a trace is a list/);throws(()=>firstDivergence([],[],{ignore:'cost'}),/invalid options/);
});

test('a refused migration, a module over budget and a failed capture leave the run as it was',async t=>{
  const grants={herder:['pose','intent:walker'],pusher:['wrench:puck']};
  const herder=(version=1,extra={})=>({api:MODULE_API,id:'herder',version,requires:['pose','intent:walker'],budget:{commands:2,stateBytes:128},
    tick({state,view}){
      const me=view.pose('walker').position, goal=view.pose('puck').position, dx=goal[0]-me[0], dz=goal[2]-me[2], length=Math.hypot(dx,dz)||1;
      return {state:{steps:(state?.steps??0)+1},intents:[{actor:'walker',move:[dx/length,dz/length]}]};
    },...extra});
  // One wrench a tick. With a budget of no command at all it never reaches the world.
  const pusher=(commands)=>({api:MODULE_API,id:'pusher',version:1,requires:['wrench:puck'],budget:{commands,stateBytes:64},
    tick:()=>({state:null,wrenches:[{body:'puck',force:[.2,0,0]}]})});
  const run=async(arrange,capture)=>{
    const world=await fresh(t), host=createModuleHost(world,{grants}), inspector=createWorldInspector(world,yard,capture), reports=[];
    host.register(herder());
    for(let tick=0;tick<120;tick++){
      arrange?.(host,world.tick);
      reports.push(host.step().modules);
      inspector.capture(everything);
    }
    return {world,host,inspector,reports,journal:world.journal(),checkpoint:world.checkpoint()};
  };
  const base=await run();
  ok(base.world.pose('walker').position[0]>-2.9,'the authorised module walked its actor');
  // A new version whose migration fails, staged at tick 40: rolled back, the old one goes on.
  const migrated=await run((host,tick)=>{if(tick===40)host.stage(herder(2,{migrate(){throw new Error('cannot read v1');}}));});
  deepEqual(migrated.reports[40].find(report=>report.id==='herder').reload.outcome,'rolled-back');
  deepEqual(migrated.host.state('herder'),base.host.state('herder'));
  // A module over its command budget, registered at tick 10.
  const greedy=await run((host,tick)=>{if(tick===10)host.register(pusher(0));});
  equal(greedy.reports[10].find(report=>report.id==='pusher').status,'fault');
  equal(greedy.host.state('pusher').status,'suspended');
  // Captures that cannot be taken, every tick.
  const blind=await run(null,{budget:{bytes:1}});
  equal(blind.inspector.report().capture.unavailable,120);
  for(const [name,other] of Object.entries({migrated,greedy,blind})){
    equal(firstDivergence(base.journal,other.journal),null,name);
    deepEqual(other.checkpoint,base.checkpoint,name);
  }
  // The control: the same pusher inside its budget does change the run, from the tick after it starts.
  const allowed=await run((host,tick)=>{if(tick===10)host.register(pusher(1));});
  const parted=firstDivergence(base.journal,allowed.journal);
  deepEqual([parted.tick,parted.path],[11,'wrenches']);
  notDeepEqual(allowed.checkpoint,base.checkpoint);
});

test('cost of a step and of each capture, measured for three scene sizes',async()=>{
  const rows=[];
  for(const bodies of [8,64,256])rows.push(await measureInspection({bodies,rounds:3,least:2}));
  for(const row of rows){
    ok(row.stepMillis>0&&row.entitiesMillis>0&&row.contactsMillis>0&&row.resourcesMillis>0);
    // An order-of-magnitude ceiling only; the measured figures are in docs/world-tools.md.
    ok(row.contactsMillis<500&&row.entitiesMillis<500&&row.resourcesMillis<500,JSON.stringify(row));
  }
  ok(rows[2].entitiesBytes>rows[0].entitiesBytes);
  console.log(rows.map(row=>`${row.bodies} bodies: step ${row.stepMillis.toFixed(2)} ms, entities ${row.entitiesMillis.toFixed(2)} ms (${row.entitiesBytes} bytes), contacts ${row.contactsMillis.toFixed(2)} ms, resources ${row.resourcesMillis.toFixed(2)} ms`).join('\n'));
});
