import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {MathUtils, Matrix4, Object3D, Vector3} from 'three';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {COMMAND_KINDS, MAX_COMMANDS, createWorldEditor} from '@this-rs/3d/world-editor';
import {yard} from '../support/world-tools-fixture.mjs';

const box=(width,height,depth)=>({kind:'box',width,height,depth}), half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
// Everything a document can hold, in one small place: a door on a hinge, a drawer
// on a slide, a lift on its path, a tree of parts, a terrain, lights, effects.
const workshop=Object.freeze({format:'this.world/1',seed:7,
  scene:{version:'2',title:'Workshop',camera:{position:[6,4,6],target:[0,1,0]},
    lights:[{kind:'ambient',intensity:.4},{kind:'directional',direction:[-1,-2,-1],intensity:2},{kind:'point',position:[0,3,0],intensity:5}],
    environment:{sky:{mode:'color',zenith:'#203040'},exposure:1.2},post:{vignette:{strength:.3}},effectLimits:{maxParticles:5000},
    materials:[{id:'wood',baseColor:'#886644',baseColorTexture:'grain',mapping:'triplanar'},{id:'iron',baseColor:'#778899',metallic:1}],
    textures:[{id:'grain',kind:'procedural',procedural:{type:'checker'}}],
    nodes:[
      {id:'frame',position:[0,1,0],primitive:box(.2,2,.2),material:'wood'},
      {id:'door',position:[.6,1,0],primitive:box(1,1.8,.1),material:'wood'},
      {id:'knob',parent:'door',position:[.4,0,.1],rotation:[0,30,0],scale:2,primitive:{kind:'sphere',radius:.05},material:'iron'},
      {id:'plate',parent:'knob',position:[0,0,.1],quaternion:[0,.6,0,.8],primitive:box(.1,.1,.02)},
      {id:'chest',position:[3,.5,0],primitive:box(1,1,1)},
      {id:'drawer',position:[3,.5,1.2],primitive:box(.8,.3,.5)},
      {id:'lift',position:[-3,.5,0],primitive:box(1,.2,1)},
      {id:'shard',position:[-6,1,0],mesh:{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],material:'iron'}},
      {id:'ramp',position:[-9,0,0],primitive:box(2,.1,2)},
      {id:'walker',position:[0,0,3],primitive:{kind:'sphere',radius:.35}}],
    effects:[{id:'glint',kind:'glow',attach:'knob',intensity:2}]},
  simulation:{gravity:[0,-9.81,0],actors:[{id:'walker',speed:2}],
    bodies:[{id:'frame',mode:'fixed',shape:half(.1,1,.1)},{id:'door',mode:'dynamic',shape:half(.5,.9,.05),canSleep:false},
      {id:'chest',mode:'fixed',shape:half(.5,.5,.5)},{id:'drawer',mode:'dynamic',shape:half(.4,.15,.25)},{id:'lift',mode:'kinematic',shape:half(.5,.1,.5)},{id:'ramp',mode:'fixed',shape:{kind:'surface',surface:'slope'}}],
    surfaces:[{id:'slope',kind:'heights',cells:[1,1],size:[2,2],heights:[0,0,.5,.5]}],
    paths:[{id:'lift',keys:[{tick:0,position:[-3,.5,0]},{tick:60,position:[-3,2,0]}]}],
    joints:[{kind:'revolute',a:'frame',b:'door',anchorA:[.1,0,0],anchorB:[-.5,0,0],axisA:[0,1,0],axisB:[0,1,0]},
      {kind:'prismatic',a:'chest',b:'drawer',anchorA:[0,0,1.2],anchorB:[0,0,0],axis:[0,0,1],limits:[0,.4]}]}});
const nodeIn=(document,id)=>document.scene.nodes.find(node=>node.id===id);

// Three's own scene graph, as the judge of where a node stands.
function placesOf(document){
  const objects=new Map(document.scene.nodes.map(node=>{
    const object=new Object3D(), scale=node.scale??1;
    object.position.set(...node.position??[0,0,0]);
    if(node.quaternion)object.quaternion.set(...node.quaternion).normalize();
    else object.rotation.set(...(node.rotation??[0,0,0]).map(MathUtils.degToRad),'XYZ');
    object.scale.set(...(typeof scale==='number'?[scale,scale,scale]:scale));
    return [node.id,object];
  }));
  for(const node of document.scene.nodes)if(node.parent!==undefined)objects.get(node.parent).add(objects.get(node.id));
  for(const node of document.scene.nodes)if(node.parent===undefined)objects.get(node.id).updateMatrixWorld(true);
  return new Map([...objects].map(([id,object])=>[id,object.matrixWorld.elements.slice()]));
}
const apart=(a,b)=>Math.max(...a.map((value,i)=>Math.abs(value-b[i])));
const randomOf=seed=>()=>{seed=Math.imul(seed^seed>>>15,seed|1);seed^=seed+Math.imul(seed^seed>>>7,seed|61);return ((seed^seed>>>14)>>>0)/4294967296;};

test('every part of a document has its command, and undo gives back the very same text',async()=>{
  // One batch per command: what it does, read in the document and in the account of the changes.
  const grey={kind:'ambient',intensity:1}, cases=[
    ['setTransform',{id:'plate',position:[0,1,0]},document=>nodeIn(document,'plate').position,[0,1,0],['node','plate','changed']],
    ['setNodeMaterial',{id:'plate',material:'iron'},document=>nodeIn(document,'plate').material,'iron',['node','plate','changed']],
    ['setNode',{id:'shard',fields:{mesh:{positions:[0,0,0,2,0,0,0,2,0],indices:[0,2,1]},label:'Shard',visible:false}},
      document=>{const {mesh,label,visible}=nodeIn(document,'shard');return [mesh.positions[3],mesh.material,label,visible];},[2,undefined,'Shard',false],['node','shard','changed']],
    ['addNode',{node:{id:'hinge',parent:'frame',primitive:box(.1,.1,.1)}},document=>nodeIn(document,'hinge').parent,'frame',['node','hinge','added']],
    ['removeNode',{id:'plate'},document=>nodeIn(document,'plate'),undefined,['node','plate','removed']],
    ['reparent',{id:'plate',parent:'door',keep:'local'},document=>[nodeIn(document,'plate').parent,nodeIn(document,'plate').position],['door',[0,0,.1]],['node','plate','changed']],
    ['rename',{id:'plate',to:'badge'},document=>nodeIn(document,'badge').parent,'knob',['node','badge','added'],['node','plate','removed']],
    ['addEntity',{node:{id:'post',position:[5,.5,0],primitive:box(.2,1,.2)},body:{mode:'fixed',shape:half(.1,.5,.1)}},document=>document.simulation.bodies.at(-1).id,'post',['node','post','added'],['body','post','added']],
    ['removeEntity',{id:'lift'},document=>[document.simulation.paths,document.simulation.bodies.length],[undefined,5],['node','lift','removed'],['body','lift','removed'],['path','lift','removed']],
    ['setBody',{id:'chest',body:{mode:'fixed',shape:half(.5,.5,.5),friction:.1}},document=>document.simulation.bodies[2].friction,.1,['body','chest','changed']],
    ['setActor',{id:'walker',actor:{speed:3}},document=>document.simulation.actors[0].speed,3,['actor','walker','changed']],
    ['setPath',{id:'lift',path:{keys:[{tick:0,position:[-3,.5,0]},{tick:30,position:[-3,1,0]}]}},document=>document.simulation.paths[0].keys[1].tick,30,['path','lift','changed']],
    ['addJoint',{joint:{a:'frame',b:'drawer',anchorA:[0,0,0],anchorB:[-3,.5,-1.2]}},document=>document.simulation.joints.length,3,['joint','simulation.joints[2]','added']],
    ['setJoint',{at:1,joint:{...workshop.simulation.joints[1],limits:[0,.2]}},document=>document.simulation.joints[1].limits[1],.2,['joint','simulation.joints[1]','removed'],['joint','simulation.joints[1]','added']],
    ['removeJoint',{at:0},document=>document.simulation.joints.map(joint=>joint.kind),['prismatic'],['joint','simulation.joints[0]','removed']],
    ['addLight',{light:grey},document=>document.scene.lights.length,4,['light','scene.lights[3]','added']],
    ['setLight',{at:0,light:grey},document=>document.scene.lights[0].intensity,1,['light','scene.lights[0]','removed'],['light','scene.lights[0]','added']],
    ['removeLight',{at:1},document=>document.scene.lights.map(light=>light.kind),['ambient','point'],['light','scene.lights[1]','removed']],
    ['setMaterial',{material:{id:'iron',baseColor:'#000000'}},document=>document.scene.materials[1].baseColor,'#000000',['material','iron','changed']],
    ['removeMaterial',{id:'tin'},document=>document.scene.materials.length,2,['material','tin','removed']],
    ['setTexture',{texture:{id:'grain',kind:'procedural',procedural:{type:'checker',scale:4}}},document=>document.scene.textures[0].procedural.scale,4,['texture','grain','changed']],
    ['removeTexture',{id:'dust'},document=>document.scene.textures.length,1,['texture','dust','removed']],
    ['setEffect',{effect:{id:'glint',kind:'glow',attach:'plate'}},document=>document.scene.effects[0].attach,'plate',['effect','glint','changed']],
    ['removeEffect',{id:'glint'},document=>document.scene.effects,undefined,['effect','glint','removed']],
    ['setSurface',{surface:{id:'slope',kind:'heights',cells:[1,1],size:[2,2],heights:[0,0,1,1]}},document=>document.simulation.surfaces[0].heights[2],1,['surface','slope','changed']],
    ['removeSurface',{id:'spare'},document=>document.simulation.surfaces.length,1,['surface','spare','removed']],
    ['setWorld',{seed:null,gravity:[0,-1.62,0],terrain:{vertices:[-9,0,-9,9,0,-9,0,0,9],triangles:[0,2,1]}},document=>[document.seed,document.simulation.gravity[1],document.simulation.terrain.triangles],[undefined,-1.62,[0,2,1]],
      ['world','seed','removed'],['world','gravity','changed'],['world','terrain','added']],
    ['setScene',{title:'Shed',caption:'At night',camera:{kind:'orthographic',position:[0,9,1]},environment:null,post:{bloom:{strength:1}},effectLimits:null},
      document=>[document.scene.title,document.scene.caption,document.scene.camera.kind,document.scene.environment,document.scene.post,document.scene.effectLimits],['Shed','At night','orthographic',undefined,{bloom:{strength:1}},undefined],
      ['scene','title','changed'],['scene','caption','added'],['scene','camera','changed'],['scene','environment','removed'],['scene','post','changed'],['scene','effectLimits','removed']]];
  // No command is left without a case.
  deepEqual(cases.map(([kind])=>kind).sort(),[...COMMAND_KINDS].sort());
  // A material, a texture and a surface that nothing uses, for the three removals.
  const source=structuredClone(workshop);
  source.scene.materials.push({id:'tin'});source.scene.textures.push({id:'dust',kind:'procedural',procedural:{type:'checker'}});source.simulation.surfaces.push({...source.simulation.surfaces[0],id:'spare'});
  const text=JSON.stringify(source), editor=createWorldEditor(source);
  for(const [kind,fields,read,expected,...changes] of cases){
    const command={kind,...fields}, asked=JSON.stringify(command);
    const told=editor.commit(editor.revision,[command]);
    deepEqual(told.changes,changes.map(([what,id,change])=>({kind:what,id,change})),kind);
    const edited=editor.snapshot();
    deepEqual(read(edited),expected,kind);
    // The world itself builds from it and takes a step, so its admission is not the editor's word alone.
    const world=await createWorld(edited);
    try{world.step();equal(world.tick,1);}finally{world.dispose();}
    equal(JSON.stringify(command),asked,'the caller keeps its command as it was');
    editor.undo(editor.revision);
    equal(JSON.stringify(editor.snapshot()),text,kind+' is undone to the letter');
  }
  // A node draws one thing: given a mesh, it lets go of its primitive.
  editor.commit(editor.revision,[{kind:'setNode',id:'plate',fields:{mesh:{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}}}]);
  const {mesh,primitive}=nodeIn(editor.snapshot(),'plate');
  deepEqual([mesh.indices,primitive],[[0,1,2],undefined]);
});

test('a node changes parent and stays where it is, by Three\'s own scene graph',()=>{
  const before=placesOf(workshop);
  // Down the tree, up to a root, across to another branch: nothing moves, parts below included.
  for(const [id,parent] of [['plate','door'],['plate','frame'],['plate',null],['knob','frame'],['knob',null],['shard','plate'],['shard','knob']]){
    const editor=createWorldEditor(workshop);
    editor.commit(0,[{kind:'reparent',id,parent}]);
    const edited=editor.snapshot(), after=placesOf(edited);
    equal(nodeIn(edited,id).parent,parent??undefined);
    for(const [node,matrix] of before)ok(apart(after.get(node),matrix)<1e-12,id+' under '+parent+' moves '+node+' by '+apart(after.get(node),matrix));
  }
  // Kept locally instead, the numbers stay and the node goes where the new parent puts it.
  const local=createWorldEditor(workshop);
  local.commit(0,[{kind:'reparent',id:'plate',parent:'door',keep:'local'}]);
  deepEqual({...nodeIn(local.snapshot(),'plate'),parent:'knob'},nodeIn(workshop,'plate'));
  ok(apart(placesOf(local.snapshot()).get('plate'),before.get('plate'))>.1);

  // Random trees: turns, uniform scales, stretches. Kept within 1e-9, or refused as a skew. Three says which it is.
  const random=randomOf(325), pick=(low,high)=>low+(high-low)*random();
  let kept=0, skewed=0, worst=0;
  for(let run=0;run<400;run++){
    const nodes=Array.from({length:7},(_,i)=>({id:'n'+i,...(i>0&&random()<.8?{parent:'n'+Math.floor(random()*i)}:{}),position:[pick(-5,5),pick(-5,5),pick(-5,5)],
      ...(random()<.5?{rotation:[pick(-180,180),pick(-180,180),pick(-180,180)]}:{quaternion:new Object3D().rotateX(pick(-3,3)).rotateY(pick(-3,3)).rotateZ(pick(-3,3)).quaternion.toArray()}),
      scale:random()<.25?[pick(.5,2),pick(.5,2),pick(.5,2)]:pick(.5,2),primitive:box(1,1,1)}));
    const document={format:'this.world/1',scene:{version:'2',nodes}}, places=placesOf(document);
    const editor=createWorldEditor(document), id='n'+Math.floor(random()*7), parent=random()<.15?null:'n'+Math.floor(random()*7);
    const seen=editor.preview([{kind:'reparent',id,parent}]);
    const chain=[];
    for(let at=parent===null?undefined:nodeIn(document,parent);at;at=nodeIn(document,at.parent))chain.push(at.id);
    if(chain.includes(id)){ok(/cannot hang/.test(seen.findings[0].message));continue;}
    // The axes the node would need, seen from its parent: square to one another, or a skew.
    const relative=new Matrix4().fromArray(parent===null?new Matrix4().elements:places.get(parent)).invert().multiply(new Matrix4().fromArray(places.get(id)));
    const axes=[0,1,2].map(i=>new Vector3().setFromMatrixColumn(relative,i).normalize());
    const skew=Math.max(Math.abs(axes[0].dot(axes[1])),Math.abs(axes[1].dot(axes[2])),Math.abs(axes[2].dot(axes[0])));
    equal(seen.ok,skew<1e-9,JSON.stringify([skew,seen.findings]));
    if(!seen.ok){skewed++;deepEqual([seen.findings[0].command,seen.findings[0].path],[0,'commands[0].parent']);ok(/skewed/.test(seen.findings[0].message));continue;}
    kept++;
    const after=placesOf(seen.document);
    for(const [node,matrix] of places)worst=Math.max(worst,apart(after.get(node),matrix));
  }
  ok(kept>150&&skewed>20,kept+' kept, '+skewed+' skewed');
  ok(worst<1e-9,'a node moved by '+worst);
});

test('a renamed document is the same world, name for name',async()=>{
  const names={frame:'jamb',door:'gate',knob:'ball',lift:'hoist',walker:'keeper',drawer:'tray'};
  const editor=createWorldEditor(workshop);
  editor.commit(0,[...Object.entries(names).map(([id,to])=>({kind:'rename',id,to})),
    {kind:'rename',of:'material',id:'wood',to:'oak'},{kind:'rename',of:'material',id:'iron',to:'steel'},{kind:'rename',of:'texture',id:'grain',to:'rings'},{kind:'rename',of:'effect',id:'glint',to:'shine'},{kind:'rename',of:'surface',id:'slope',to:'bank'}]);
  const renamed=editor.snapshot();
  // Every reference followed, and nothing else: the text with the names put back is the source.
  let text=JSON.stringify(renamed);
  for(const [from,to] of [...Object.entries(names),['wood','oak'],['iron','steel'],['grain','rings'],['glint','shine'],['slope','bank']]){
    ok(!text.includes('"'+from+'"'),from+' is still named');
    text=text.replaceAll('"'+to+'"','"'+from+'"');
  }
  equal(text,JSON.stringify(workshop));
  // Two worlds, the same commands: every pose and speed equal, to the last bit, for three seconds.
  const one=await createWorld(workshop), two=await createWorld(renamed);
  try{
    const back=Object.fromEntries(Object.entries(names).map(([from,to])=>[to,from]));
    const told=world=>{
      const {actors,bodies,...rest}=world.visible(), plain=rows=>rows.map(row=>({...row,id:back[row.id]??row.id})).sort((a,b)=>a.id<b.id?-1:1);
      return JSON.stringify({...rest,actors:plain(actors),bodies:plain(bodies)});
    };
    let moved=0;
    for(let tick=0;tick<180;tick++){
      const push=(world,actor,door)=>world.step([world.actor(actor).intent([0,-1],world.tick)],tick<30?{wrenches:[{body:door,atTick:world.tick,force:[0,0,40]}]}:{});
      push(one,'walker','door');push(two,'keeper','gate');
      equal(told(two),told(one),'tick '+tick);
      moved=Math.max(moved,Math.hypot(...one.pose('door').position.map((v,i)=>v-workshop.scene.nodes[1].position[i])));
    }
    ok(moved>.3,'the door did open: '+moved);
  }finally{one.dispose();two.dispose();}
  // A name that is taken, or that nothing bears.
  const refuse=(command,path)=>equal(createWorldEditor(workshop).validate([{kind:'rename',...command}]).findings[0].path,'commands[0].'+path);
  refuse({id:'door',to:'chest'},'to');refuse({id:'gate',to:'door'},'id');refuse({id:'door',to:''},'to');refuse({of:'joint',id:'0',to:'1'},'of');refuse({of:'material',id:'door',to:'x'},'id');
});

test('joints and lights are pointed at by their place in the document the batch was written for',()=>{
  const editor=createWorldEditor(workshop), [hinge,slide]=workshop.simulation.joints;
  // The first goes, the second is still the second, and a third comes: the order of the commands changes nothing.
  const ball={a:'frame',b:'drawer',anchorA:[0,0,0],anchorB:[-3,.5,-1.2]};
  const batch=[{kind:'removeJoint',at:0},{kind:'setJoint',at:1,joint:{...slide,limits:[0,.1]}},{kind:'addJoint',joint:ball}];
  const joints=commands=>editor.preview(commands).document.simulation.joints;
  deepEqual(joints(batch),[{...slide,limits:[0,.1]},ball]);
  deepEqual(joints([batch[2],batch[1],batch[0]]),joints(batch));
  deepEqual(joints([batch[1],{kind:'setJoint',at:1,joint:slide}]),[hinge,slide]);
  const faults=commands=>editor.validate(commands).findings.map(({command,path,message})=>[command,path,message]);
  deepEqual(faults([batch[0],batch[0]]),[[1,'commands[1].at','an earlier command of this batch removed this joint']]);
  deepEqual(faults([batch[2],{kind:'removeJoint',at:2}]),[[1,'commands[1].at','no such joint in the document the batch was written for']]);
  deepEqual(faults([{kind:'removeLight',at:-1}]),[[0,'commands[0].at','no such light in the document the batch was written for']]);
  // All of them gone: the list goes too, and the world is the one without the field.
  const bare=editor.preview([{kind:'removeJoint',at:1},{kind:'removeJoint',at:0},{kind:'removeLight',at:2},{kind:'removeLight',at:0},{kind:'removeLight',at:1}]).document;
  deepEqual(['joints' in bare.simulation,'lights' in bare.scene],[false,false]);
});

test('commands refuse what they can see for themselves, and name the field',()=>{
  const editor=createWorldEditor(workshop);
  const refuse=(command,path,message)=>{
    const {findings}=editor.validate([command]);
    equal(findings.length,1,JSON.stringify(command));
    deepEqual([findings[0].command,findings[0].path],[0,path?'commands[0].'+path:'commands[0]'],JSON.stringify(findings));
    ok(message.test(findings[0].message),findings[0].message);
  };
  refuse({kind:'setNode',id:'door',fields:{}},'fields',/expected the fields/);
  refuse({kind:'setNode',id:'door',fields:{position:[0,0,0]}},'fields.position',/unknown field: mesh, primitive, asset/);
  refuse({kind:'setNode',id:'door',fields:{mesh:workshop.scene.nodes[7].mesh,primitive:box(1,1,1)}},'fields.primitive',/choose one of/);
  refuse({kind:'setNode',id:'ghost',fields:{label:'x'}},'id',/unknown node/);
  refuse({kind:'addNode',node:{id:'loose',primitive:box(1,1,1)}},'node.parent',/addEntity/);
  refuse({kind:'addNode',node:{id:'door',parent:'frame',primitive:box(1,1,1)}},'node.id',/exists/);
  refuse({kind:'removeNode',id:'door'},'id',/removeEntity/);
  refuse({kind:'reparent',id:'door',parent:'plate'},'parent',/cannot hang/);
  refuse({kind:'reparent',id:'door',parent:'door'},'parent',/cannot hang/);
  refuse({kind:'reparent',id:'plate',parent:'ghost'},'parent',/unknown node/);
  refuse({kind:'reparent',id:'plate'},'parent',/or null for a root/);
  refuse({kind:'reparent',id:'plate',parent:null,keep:'both'},'keep',/world or local/);
  refuse({kind:'setPath',id:'knob',path:{keys:[]}},'id',/root node/);
  refuse({kind:'addEntity',node:{id:'cart',primitive:box(1,1,1)},path:{id:'cart',keys:[]}},'path',/without an id/);
  refuse({kind:'setWorld'},'',/at least one of seed, gravity, terrain/);
  refuse({kind:'setScene'},'',/at least one of title/);
  refuse({kind:'addJoint',joint:[]},'joint',/expected a joint/);
  refuse({kind:'removeEffect',id:'none'},'id',/unknown effect/);
  refuse({kind:'constructor'},'kind',/unknown command/);
  // Nested deeper than a document goes, a batch is refused for that, whatever it is: nobody follows it to its end.
  const nested=depth=>{let value=1;for(let k=0;k<depth;k++)value=[value];return value;},told=depth=>editor.validate([{kind:'setNode',id:'chest',fields:{label:nested(depth)}}]).findings[0].message;
  equal(told(40),'commands are nested in one another more than 32 times');ok(!/nested/.test(told(20)),told(20));
  // An entity refused halfway leaves no half of it for the commands after: only its own fault is told.
  const {findings}=editor.validate([{kind:'addEntity',node:{id:'cart',primitive:box(1,1,1)},body:'x'},{kind:'setTransform',id:'cart',position:[0,1,0]}]);
  deepEqual(findings.map(finding=>finding.path),['commands[0].body','commands[1].id']);
});

test('a document the world refuses names the commands its refusal needs, and the place',async()=>{
  const editor=createWorldEditor(workshop), slide=workshop.simulation.joints[1];
  const quiet=[{kind:'setTransform',id:'plate',position:[0,.1,0]},{kind:'setScene',title:'Shed'},{kind:'setNodeMaterial',id:'shard',material:null}];
  const told=commands=>{
    const {ok:accepted,findings}=editor.validate(commands);
    equal(accepted,false);equal(findings.length,1,JSON.stringify(findings));
    const [{command,with:others,path,place,message}]=findings;
    equal(path,'document');
    return {command,others,place,message};
  };
  // One command at fault, wherever it stands in the batch.
  for(let at=0;at<=quiet.length;at++){
    const batch=quiet.toSpliced(at,0,{kind:'setBody',id:'drawer',body:{mode:'liquid',shape:half(.4,.15,.25)}});
    deepEqual(told(batch),{command:at,others:undefined,place:{path:'simulation.bodies[3]',id:'drawer'},message:'Invalid body drawer'});
  }
  // The fault shows elsewhere than in what the command touches.
  deepEqual(told([...quiet,{kind:'removeEntity',id:'chest'}]),{command:3,others:undefined,place:{path:'simulation.joints[1]'},message:'Invalid joint'});
  deepEqual(told([...quiet,{kind:'setTransform',id:'lift',position:[-3,1,0]}]).place,{path:'simulation.paths[0]',id:'lift'});
  deepEqual(told([{kind:'removeMaterial',id:'iron'},...quiet]),{command:0,others:undefined,place:{path:'scene.nodes[2]',id:'knob'},message:'node.material: invalid value'});
  deepEqual(told([...quiet,{kind:'removeNode',id:'knob'}]).place,{path:'scene.effects[0]',id:'glint'});
  deepEqual(told([{kind:'setLight',at:1,light:{kind:'directional',direction:[0,0,0]}},...quiet]).place,{path:'scene.lights[1]'});
  deepEqual(told([{kind:'setScene',camera:{near:5,far:1}},...quiet]).place,{path:'scene.camera'});
  deepEqual(told([{kind:'setWorld',terrain:{vertices:[0,0,0],triangles:[]}},...quiet]).place,{path:'simulation.terrain'});
  // Two commands, each accepted alone, refused together: both are named, and the ones between are not.
  const pair=[{kind:'setNodeMaterial',id:'plate',material:'tin'},...quiet,{kind:'removeMaterial',id:'tin'}];
  const stocked=createWorldEditor(editor.preview([{kind:'setMaterial',material:{id:'tin'}}]).document);
  equal(stocked.validate([pair[0]]).ok,true);equal(stocked.validate([pair.at(-1)]).ok,true);
  deepEqual(stocked.validate(pair).findings,[{command:4,with:[0],path:'document',message:'node.material: invalid value',place:{path:'scene.nodes[3]',id:'plate'}}]);
  // An entity that arrives in the batch belongs to the fault of its own joint.
  const crate={kind:'addEntity',node:{id:'crate',position:[9,1,0],primitive:box(1,1,1)},body:{mode:'dynamic',shape:half(.5,.5,.5)}};
  deepEqual((({command,others,message})=>({command,others,message}))(told([crate,...quiet,{kind:'addJoint',joint:{...slide,b:'crate',anchorA:[0,0,0]}}])),
    {command:4,others:[0],message:'Prismatic joint anchors and body frames must initially align'});
  // The place is the world's own word, on the error of its admission.
  const broken=structuredClone(workshop);
  broken.simulation.bodies[4].density=1e9;
  throws(()=>validateWorldDocument({...broken,simulation:{...broken.simulation,actors:[{id:'walker',speed:99}]}}),error=>error.place.path==='simulation.actors[0]'&&error.place.id==='walker');
  await rejects(createWorld({...broken,scene:{...broken.scene,nodes:[...broken.scene.nodes,{id:'Bad Name',primitive:box(1,1,1)}]}}),error=>error.place.path==='scene.nodes[10]');
});

test('the commands named are a smallest set, by trying every part of the batch',()=>{
  // A shop with a spare material and all but two of its lights. The pool hides faults that need one command,
  // two (a material given to a node and withdrawn) or three (one light too many), pairs that mend each other
  // (a hinge moved with both its ends) and commands that change nothing that matters.
  const source=structuredClone(workshop), lamp=intensity=>({kind:'point',position:[0,3,0],intensity});
  source.scene.materials.push({id:'tin'});
  while(source.scene.lights.length<14)source.scene.lights.push(lamp(1));
  const pool=[
    {kind:'removeMaterial',id:'tin'},{kind:'setNodeMaterial',id:'plate',material:'tin'},{kind:'setNode',id:'shard',fields:{material:'tin'}},
    {kind:'addLight',light:lamp(2)},{kind:'addLight',light:lamp(3)},{kind:'addLight',light:lamp(4)},{kind:'addLight',light:lamp(5)},{kind:'removeLight',at:0},
    {kind:'addEntity',node:{id:'crate',position:[9,1,0],primitive:box(1,1,1)},body:{mode:'dynamic',shape:half(.5,.5,.5)}},{kind:'addJoint',joint:{...source.simulation.joints[1],b:'crate'}},
    {kind:'removeEntity',id:'lift'},{kind:'setBody',id:'lift',body:{mode:'fixed',shape:half(.5,.1,.5)}},{kind:'setPath',id:'lift',path:null},{kind:'removeEntity',id:'chest'},{kind:'removeJoint',at:1},
    {kind:'removeNode',id:'knob'},{kind:'removeEffect',id:'glint'},{kind:'setTransform',id:'frame',position:[0,1.2,0]},{kind:'setTransform',id:'door',position:[.6,1.2,0]},
    {kind:'setTransform',id:'plate',position:[0,.1,0]},{kind:'setScene',title:'Shed'},{kind:'setTexture',texture:{id:'dust',kind:'procedural',procedural:{type:'checker'}}}];
  const random=randomOf(50), editor=createWorldEditor(source), sizes={};
  let judged=0;
  for(let run=0;run<700;run++){
    const batch=pool.map(command=>[random(),command]).sort((a,b)=>a[0]-b[0]).slice(0,3+Math.floor(random()*5)).map(([,command])=>command);
    const {findings}=editor.validate(batch);
    if(findings.length!==1||findings[0].path!=='document')continue;
    const [{command,with:others=[],message,place}]=findings, guilty=[...others,command];
    // Every part of the batch, judged alone: does it meet the same refusal?
    const meets=part=>{
      const {findings:[finding]}=editor.validate(batch.filter((_,i)=>part>>i&1));
      return finding?.path==='document'&&finding.message===message&&finding.place?.id===place?.id;
    };
    const named=guilty.reduce((part,i)=>part|1<<i,0);
    ok(meets(named),'the commands named do not meet the refusal alone: '+JSON.stringify({batch,findings}));
    for(let part=(named-1)&named;part;part=(part-1)&named)ok(!meets(part),'a smaller part is enough: '+JSON.stringify({batch,findings}));
    sizes[guilty.length]=(sizes[guilty.length]??0)+1;judged++;
  }
  ok(judged>300&&sizes[1]>100&&sizes[2]>10&&sizes[3]>5,JSON.stringify({judged,sizes}));
});

test('the search for the commands at fault is bounded, on a batch of any size',()=>{
  // One bad command among 256: found, and at the last place of the batch as at the first.
  const editor=createWorldEditor(yard), move=i=>({kind:'setTransform',id:'puck',position:[-2-i/100,.1,0]});
  for(const at of [0,100,255]){
    const batch=Array.from({length:MAX_COMMANDS},(_,i)=>i===at?{kind:'setBody',id:'ball',body:{mode:'liquid',shape:{kind:'sphere',radius:.2}}}:move(i));
    deepEqual(editor.validate(batch).findings.map(({command,with:others})=>[command,others]),[[at,undefined]]);
  }
  // A budget that ten arrivals pass together: every one of them is needed, and the search may well give up. It says so.
  const crowd=createWorldEditor({format:'this.world/1',scene:{version:'2',nodes:Array.from({length:246},(_,i)=>({id:'n'+i,primitive:box(1,1,1)}))}});
  const arrivals=Array.from({length:11},(_,i)=>({kind:'addEntity',node:{id:'late'+i,primitive:box(1,1,1)}}));
  const [finding]=crowd.validate(arrivals).findings;
  deepEqual([finding.command,finding.with],[10,[0,1,2,3,4,5,6,7,8,9]]);
  equal(finding.message,'nodes: expected at most 256 entries');
  // Sixty-one of them needed among 256: more than MAX_DIAGNOSES admissions can tell. The refusal stands, without a name.
  const half=createWorldEditor({format:'this.world/1',scene:{version:'2',nodes:Array.from({length:196},(_,i)=>({id:'n'+i,primitive:box(1,1,1)}))}});
  const [lost]=half.validate(Array.from({length:MAX_COMMANDS},(_,i)=>({kind:'addEntity',node:{id:'late'+i,primitive:box(1,1,1)}}))).findings;
  deepEqual(lost,{command:null,path:'document',message:'nodes: expected at most 256 entries'});
});

test('the rigid solver profile is a reversible, validated document edit',()=>{
  const editor=createWorldEditor(workshop);
  const added=editor.commit(editor.revision,[{kind:'setWorld',solver:'precision'}]);
  deepEqual(added.changes,[{kind:'world',id:'solver',change:'added'}]);
  equal(editor.snapshot().simulation.solver,'precision');
  editor.commit(editor.revision,[{kind:'setWorld',solver:null}]);
  ok(!Object.hasOwn(editor.snapshot().simulation,'solver'));
  editor.undo(editor.revision);
  equal(editor.snapshot().simulation.solver,'precision');
});
