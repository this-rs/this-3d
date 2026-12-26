// A world document edited by commands, outside any running engine: validate,
// preview, commit, undo. A batch is one transaction over everything the
// document holds; the candidate it produces passes the very admission
// `createWorld` applies, without creating any physics.
import {SCENE_TABLE} from '../src/scene-table.js';
import {quaternion,validateWorldDocument} from '../src/world-document.js';
import {detached} from '../src/detached.js';

export const MAX_COMMANDS=256, MAX_HISTORY=64, MAX_DIAGNOSES=64;
const TRANSFORM=['position','rotation','quaternion','scale'];
const SOURCES=['mesh','primitive','asset'];
// What a node may say of itself besides its name, its parent and its transform.
const NODE_FIELDS=[...SCENE_TABLE.fields.node.split(' ')].filter(field=>!['id','parent',...TRANSFORM].includes(field));
const COMPONENTS={body:'bodies',actor:'actors',path:'paths'};
const SIMULATION_FIELDS=['gravity','terrain','solver'], WORLD_FIELDS=['seed',...SIMULATION_FIELDS], SCENE_FIELDS=['title','caption','camera','environment','post','effectLimits'];

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const freeze=value=>{
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}
  return value;
};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Far more than any document has. Beyond, whoever reads it would run out of stack.
const MAX_DEPTH=32, deeper=(value,most)=>value!==null&&typeof value==='object'&&!ArrayBuffer.isView(value)&&(most<0||Object.values(value).some(inner=>deeper(inner,most-1)));

// --- transforms: 3 × 3 matrices by column, and where a node stands in the world
const turn=([x,y,z,w])=>{
  const n=Math.hypot(x,y,z,w);x/=n;y/=n;z/=n;w/=n;
  return [[1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y)],[2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x)],[2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)]];
};
const apply=(m,[x,y,z])=>[0,1,2].map(i=>m[0][i]*x+m[1][i]*y+m[2][i]*z);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function standing(nodes,node){
  const chain=[];
  for(let at=node;at!==undefined&&chain.length<=nodes.length;at=nodes.find(entry=>entry.id===at.parent))chain.push(at);
  let linear=[[1,0,0],[0,1,0],[0,0,1]], origin=[0,0,0];
  for(const {position=[0,0,0],scale=1,...rest} of chain.reverse()){
    const by=typeof scale==='number'?[scale,scale,scale]:scale;
    origin=apply(linear,position).map((v,i)=>v+origin[i]);
    linear=turn(quaternion(rest)).map((column,i)=>apply(linear,column.map(v=>v*by[i])));
  }
  return {linear,origin};
}
// The transform that puts a node where `world` says, seen from `parent`; or
// null when position, rotation and scale cannot tell it (a skew).
function seenFrom(parent,world){
  const [a,b,c]=parent.linear, volume=dot(a,cross(b,c));
  const back=[cross(b,c),cross(c,a),cross(a,b)].map(row=>row.map(v=>v/volume));
  const solve=v=>back.map(row=>dot(row,v));
  const position=solve(world.origin.map((v,i)=>v-parent.origin[i])), columns=world.linear.map(solve);
  const scale=columns.map(column=>Math.hypot(...column));
  if(![...position,...scale].every(Number.isFinite)||scale.some(v=>!(v>0)))return null;
  const [u,v,w]=columns.map((column,i)=>column.map(value=>value/scale[i]));
  if(Math.max(Math.abs(dot(u,v)),Math.abs(dot(v,w)),Math.abs(dot(w,u)))>1e-9||dot(u,cross(v,w))<0)return null;
  // The quaternion of the frame u, v, w, from its largest component.
  const four=[1+u[0]-v[1]-w[2],1-u[0]+v[1]-w[2],1-u[0]-v[1]+w[2],1+u[0]+v[1]+w[2]], at=four.indexOf(Math.max(...four));
  const q=at===0?[four[0],v[0]+u[1],w[0]+u[2],v[2]-w[1]]:at===1?[v[0]+u[1],four[1],w[1]+v[2],w[0]-u[2]]
    :at===2?[w[0]+u[2],w[1]+v[2],four[2],u[1]-v[0]]:[v[2]-w[1],w[0]-u[2],u[1]-v[0],four[3]];
  const n=Math.hypot(...q), round=(value,near)=>Math.abs(value-near)<1e-12?near:value;
  const unit=q.map(value=>round(value/n,Math.round(value/n)));
  return {position:position.map(value=>round(value,0)||0),quaternion:unit.map(value=>value||0),
    scale:scale.every(value=>Math.abs(value-scale[0])<1e-12*scale[0])?round(scale[0],1):scale};
}

// --- commands -------------------------------------------------------------
// What each command may carry, and what it does to the working copy. It
// returns nothing, or a fault: the field and the message. Only references
// that the command itself names are checked here; everything else is left to
// the admission of the world.
const named=(value,field)=>typeof value==='string'&&value.length>0?undefined:[field,'expected an identifier'];
const nodeOf=({scene},id)=>scene.nodes.find(entry=>entry.id===id);
const write=(target,fields,source)=>{for(const field of fields)if(field in source){if(source[field]===null)delete target[field];else target[field]=structuredClone(source[field]);}};
const below=(nodes,id)=>{
  const gone=new Set([id]);
  for(let grew=true;grew;){
    grew=false;
    for(const entry of nodes)if(entry.parent!==undefined&&gone.has(entry.parent)&&!gone.has(entry.id)){gone.add(entry.id);grew=true;}
  }
  return gone;
};
// A node and every part below it, with their components; what still refers to them is for admission to refuse.
function withdraw(draft,id){
  const gone=below(draft.scene.nodes,id);
  draft.scene.nodes=draft.scene.nodes.filter(entry=>!gone.has(entry.id));
  for(const list of Object.values(COMPONENTS)){
    if(!draft.simulation[list])continue;
    draft.simulation[list]=draft.simulation[list].filter(entry=>!gone.has(entry.id));
    if(!draft.simulation[list].length)delete draft.simulation[list];
  }
}
const component=field=>({fields:['id',field],run(draft,command){
  const {simulation}=draft, list=COMPONENTS[field], value=command[field], target=nodeOf(draft,command.id);
  if(!target)return ['id','unknown node'];
  if(target.parent!==undefined)return ['id','a component belongs to an entity, and an entity is a root node'];
  if(value===undefined)return [field,'expected a component or null'];
  const rest=(simulation[list]??[]).filter(entry=>entry.id!==command.id);
  if(value===null){
    if(rest.length===(simulation[list]??[]).length)return [field,'the entity has no such component to remove'];
  }else{
    if(!plain(value))return [field,'expected a component object or null'];
    if('id' in value)return [field+'.id','the entity is named by the command'];
    // The component keeps its place in the list: the order of bodies is part of the world.
    const index=(simulation[list]??[]).findIndex(entry=>entry.id===command.id), entry={id:command.id,...structuredClone(value)};
    if(index===-1)rest.push(entry);else rest.splice(index,0,entry);
  }
  if(rest.length)simulation[list]=rest;else delete simulation[list];
}});
// A resource, by its own `id`: replaced in place, or added.
const setResource=(field,holder='scene',list=field+'s')=>({fields:[field],run({[holder]:scene},command){
  const value=command[field];
  if(!plain(value))return [field,'expected '+(field==='effect'?'an ':'a ')+field];
  const bad=named(value.id,field+'.id');
  if(bad)return bad;
  const entries=scene[list]??=[], index=entries.findIndex(entry=>entry.id===value.id);
  if(index===-1)entries.push(structuredClone(value));else entries[index]=structuredClone(value);
}});
const removeResource=(field,holder='scene',list=field+'s')=>({fields:['id'],run({[holder]:scene},command){
  if(!(scene[list]??[]).some(entry=>entry.id===command.id))return ['id','unknown '+field];
  scene[list]=scene[list].filter(entry=>entry.id!==command.id);
  if(!scene[list].length)delete scene[list];
}});
// Joints and lights have no name in the format. A command points at one by its
// place in the document the batch was written for, whatever the batch does before.
const nameless=(field,holder,list)=>{
  const pointed=(places,at)=>!Number.isInteger(at)||at<0||at>=places.length?['at','no such '+field+' in the document the batch was written for']
    :places[at]===undefined?['at','an earlier command of this batch removed this '+field]:undefined;
  return {
    add:{fields:[field],run(draft,command){
      if(!plain(command[field]))return [field,'expected a '+field];
      (draft[holder][list]??=[]).push(structuredClone(command[field]));
    }},
    set:{fields:['at',field],run(draft,command,places){
      const bad=pointed(places[list],command.at);
      if(bad)return bad;
      if(!plain(command[field]))return [field,'expected a '+field];
      const entries=draft[holder][list], next=structuredClone(command[field]);
      entries[entries.indexOf(places[list][command.at])]=next;
      places[list][command.at]=next;
    }},
    remove:{fields:['at'],run(draft,command,places){
      const bad=pointed(places[list],command.at);
      if(bad)return bad;
      const entries=draft[holder][list].filter(entry=>entry!==places[list][command.at]);
      if(entries.length)draft[holder][list]=entries;else delete draft[holder][list];
      places[list][command.at]=undefined;
    }},
  };
};
const JOINT=nameless('joint','simulation','joints'), LIGHT=nameless('light','scene','lights');
// Everything that refers to a thing by its name, for a rename.
const NAMES={
  node:{list:({scene})=>scene.nodes,follow({scene,simulation},from,to){
    for(const entry of scene.nodes)if(entry.parent===from)entry.parent=to;
    for(const list of Object.values(COMPONENTS))for(const entry of simulation[list]??[])if(entry.id===from)entry.id=to;
    for(const joint of simulation.joints??[])for(const end of ['a','b'])if(joint[end]===from)joint[end]=to;
    for(const effect of scene.effects??[])if(effect.attach===from)effect.attach=to;
  }},
  material:{list:({scene})=>scene.materials??[],follow({scene},from,to){
    for(const entry of scene.nodes){if(entry.material===from)entry.material=to;if(entry.mesh?.material===from)entry.mesh.material=to;}
  }},
  texture:{list:({scene})=>scene.textures??[],follow({scene},from,to){
    for(const material of scene.materials??[])for(const slot of SCENE_TABLE.textureSlots)if(material[slot]===from)material[slot]=to;
  }},
  effect:{list:({scene})=>scene.effects??[],follow(){}},
  surface:{list:({simulation})=>simulation.surfaces??[],follow({simulation},from,to){
    for(const {shape} of simulation.bodies??[])if(shape?.kind==='surface'&&shape.surface===from)shape.surface=to;
  }},
};
const COMMANDS={
  setTransform:{fields:['id',...TRANSFORM],run(draft,command){
    const target=nodeOf(draft,command.id);
    if(!target)return ['id','unknown node'];
    if(!TRANSFORM.some(field=>field in command))return ['','expected at least one of position, rotation, quaternion, scale'];
    if('rotation' in command&&'quaternion' in command)return ['quaternion','choose rotation or quaternion, not both'];
    // One orientation per node: setting one form drops the other.
    if(command.rotation!==undefined&&command.rotation!==null)delete target.quaternion;
    if(command.quaternion!==undefined&&command.quaternion!==null)delete target.rotation;
    write(target,TRANSFORM,command);
  }},
  setNodeMaterial:{fields:['id','material'],run(draft,command){
    const target=nodeOf(draft,command.id);
    if(!target)return ['id','unknown node'];
    if(command.material!==null&&typeof command.material!=='string')return ['material','expected a material identifier or null'];
    write(target,['material'],command);
  }},
  setNode:{fields:['id','fields'],run(draft,command){
    const target=nodeOf(draft,command.id), {fields}=command;
    if(!target)return ['id','unknown node'];
    if(!plain(fields)||!Object.keys(fields).length)return ['fields','expected the fields to write, or null to remove one'];
    const stray=Object.keys(fields).find(field=>!NODE_FIELDS.includes(field));
    if(stray!==undefined)return ['fields.'+stray,'unknown field: '+NODE_FIELDS.join(', ')];
    const drawn=SOURCES.filter(field=>fields[field]!==undefined&&fields[field]!==null);
    if(drawn.length>1)return ['fields.'+drawn[1],'choose one of mesh, primitive, asset'];
    // One thing to draw per node: setting it drops the one before.
    if(drawn.length)for(const field of SOURCES)delete target[field];
    write(target,Object.keys(fields),fields);
  }},
  addNode:{fields:['node'],run(draft,command){
    if(!plain(command.node))return ['node','expected a scene node'];
    const bad=named(command.node.id,'node.id');
    if(bad)return bad;
    if(nodeOf(draft,command.node.id))return ['node.id','a node of this name exists'];
    if(command.node.parent===undefined)return ['node.parent','a part hangs from a node; addEntity adds a root'];
    draft.scene.nodes.push(structuredClone(command.node));
  }},
  removeNode:{fields:['id'],run(draft,command){
    const target=nodeOf(draft,command.id);
    if(!target)return ['id','unknown node'];
    if(target.parent===undefined)return ['id','a root node is an entity: removeEntity takes its components with it'];
    withdraw(draft,command.id);
  }},
  reparent:{fields:['id','parent','keep'],run(draft,command){
    const {nodes}=draft.scene, target=nodeOf(draft,command.id), {parent,keep='world'}=command;
    if(!target)return ['id','unknown node'];
    if(parent!==null&&typeof parent!=='string')return ['parent','expected a node identifier, or null for a root'];
    if(parent!==null&&!nodeOf(draft,parent))return ['parent','unknown node'];
    if(parent!==null&&below(nodes,command.id).has(parent))return ['parent','a node cannot hang from itself or from what hangs from it'];
    if(keep!=='world'&&keep!=='local')return ['keep','expected world or local'];
    if(keep==='world'){
      const from=parent===null?{linear:[[1,0,0],[0,1,0],[0,0,1]],origin:[0,0,0]}:standing(nodes,nodeOf(draft,parent));
      const placed=seenFrom(from,standing(nodes,target));
      if(placed===null)return ['parent','seen from there the node is skewed: no position, rotation and scale can keep its place'];
      for(const field of TRANSFORM)delete target[field];
      Object.assign(target,placed);
      if(target.scale===1)delete target.scale;
    }
    if(parent===null)delete target.parent;else target.parent=parent;
  }},
  rename:{fields:['of','id','to'],run(draft,command){
    const {of='node',id,to}=command;
    if(!Object.hasOwn(NAMES,of))return ['of','expected one of '+Object.keys(NAMES).join(', ')];
    const bad=named(to,'to');
    if(bad)return bad;
    const {list,follow}=NAMES[of], target=list(draft).find(entry=>entry.id===id);
    if(!target)return ['id','unknown '+of];
    if(list(draft).some(entry=>entry.id===to))return ['to','a '+of+' of this name exists'];
    target.id=to;
    follow(draft,id,to);
  }},
  addEntity:{fields:['node',...Object.keys(COMPONENTS)],run(draft,command){
    if(!plain(command.node))return ['node','expected a scene node'];
    const bad=named(command.node.id,'node.id');
    if(bad)return bad;
    if(nodeOf(draft,command.node.id))return ['node.id','a node of this name exists'];
    if(command.node.parent!==undefined)return ['node.parent','an entity is a root node'];
    for(const field of Object.keys(COMPONENTS))
      if(command[field]!==undefined&&(!plain(command[field])||'id' in command[field]))return [field,'expected a component object without an id'];
    draft.scene.nodes.push(structuredClone(command.node));
    for(const [field,list] of Object.entries(COMPONENTS))
      if(command[field]!==undefined)(draft.simulation[list]??=[]).push({id:command.node.id,...structuredClone(command[field])});
  }},
  removeEntity:{fields:['id'],run(draft,command){
    const target=nodeOf(draft,command.id);
    if(!target)return ['id','unknown node'];
    if(target.parent!==undefined)return ['id','an entity is a root node; its parts leave with it'];
    withdraw(draft,command.id);
  }},
  setBody:component('body'),setActor:component('actor'),setPath:component('path'),
  addJoint:JOINT.add,setJoint:JOINT.set,removeJoint:JOINT.remove,
  addLight:LIGHT.add,setLight:LIGHT.set,removeLight:LIGHT.remove,
  setMaterial:setResource('material'),removeMaterial:removeResource('material'),
  setTexture:setResource('texture'),removeTexture:removeResource('texture'),
  setEffect:setResource('effect'),removeEffect:removeResource('effect'),
  setSurface:setResource('surface','simulation'),removeSurface:removeResource('surface','simulation'),
  setWorld:{fields:WORLD_FIELDS,run(draft,command){
    if(!WORLD_FIELDS.some(field=>field in command))return ['','expected at least one of '+WORLD_FIELDS.join(', ')];
    write(draft,['seed'],command);
    write(draft.simulation,SIMULATION_FIELDS,command);
  }},
  setScene:{fields:SCENE_FIELDS,run(draft,command){
    if(!SCENE_FIELDS.some(field=>field in command))return ['','expected at least one of '+SCENE_FIELDS.join(', ')];
    write(draft.scene,SCENE_FIELDS,command);
  }},
};
export const COMMAND_KINDS=Object.freeze(Object.keys(COMMANDS));

function applyCommand(draft,command,at,places){
  const fault=([field,message])=>({command:at,path:'commands['+at+']'+(field?'.'+field:''),message});
  if(!plain(command))return fault(['','expected a command object']);
  if(typeof command.kind!=='string'||!Object.hasOwn(COMMANDS,command.kind))return fault(['kind','unknown command']);
  const {fields,run}=COMMANDS[command.kind];
  for(const key of Object.keys(command))if(key!=='kind'&&!fields.includes(key))return fault([key,'unknown field']);
  draft.simulation??={};
  const found=run(draft,command,places);
  return found&&fault(found);
}

// What a batch changed, item by item: a coarse account for a host to show before committing.
function changesBetween(before,after){
  const out=[];
  const compare=(kind,from=[],to=[])=>{
    const a=new Map(from.map(entry=>[entry.id,entry])), b=new Map(to.map(entry=>[entry.id,entry]));
    for(const id of [...new Set([...a.keys(),...b.keys()])].sort()){
      if(!a.has(id))out.push({kind,id,change:'added'});
      else if(!b.has(id))out.push({kind,id,change:'removed'});
      else if(!same(a.get(id),b.get(id)))out.push({kind,id,change:'changed'});
    }
  };
  // Without a name, an entry is told by its place: the one it had when it leaves, the one it takes when it comes.
  const compareNameless=(kind,list,from=[],to=[])=>{
    const left=from.map(entry=>JSON.stringify(entry)), came=[];
    to.forEach((entry,index)=>{
      const at=left.indexOf(JSON.stringify(entry));
      if(at===-1)came.push(index);else left[at]=undefined;
    });
    left.forEach((entry,index)=>{if(entry!==undefined)out.push({kind,id:list+'['+index+']',change:'removed'});});
    for(const index of came)out.push({kind,id:list+'['+index+']',change:'added'});
  };
  const compareFields=(kind,fields,from,to)=>{
    for(const field of fields){
      const [a,b]=[from?.[field],to?.[field]];
      if(!same(a,b))out.push({kind,id:field,change:a===undefined?'added':b===undefined?'removed':'changed'});
    }
  };
  compare('node',before.scene.nodes,after.scene.nodes);
  for(const [kind,list] of Object.entries(COMPONENTS))compare(kind,before.simulation?.[list],after.simulation?.[list]);
  compareNameless('joint','simulation.joints',before.simulation?.joints,after.simulation?.joints);
  compare('surface',before.simulation?.surfaces,after.simulation?.surfaces);
  compare('material',before.scene.materials,after.scene.materials);
  compare('texture',before.scene.textures,after.scene.textures);
  compare('effect',before.scene.effects,after.scene.effects);
  compareNameless('light','scene.lights',before.scene.lights,after.scene.lights);
  compareFields('world',['seed'],before,after);
  compareFields('world',SIMULATION_FIELDS,before.simulation,after.simulation);
  compareFields('scene',SCENE_FIELDS,before.scene,after.scene);
  return out;
}

// The commands of a refused batch that its refusal needs, in their order: a
// part of the batch that meets the same refusal alone, and of which no smaller
// part does (tried whole up to five commands, command by command beyond).
// `refuses(indices)` tells whether these commands meet it. Null when the
// answer is not found within MAX_DIAGNOSES admissions.
function culprits(count,refuses){
  const every=Array.from({length:count},(_,i)=>i), inOrder=list=>[...list].sort((a,b)=>a-b);
  let left=MAX_DIAGNOSES;
  const meets=list=>{
    if(left--<=0)throw new RangeError('spent');
    return refuses(inOrder(list));
  };
  // QuickXplain: halves are set aside as long as the rest still meets the refusal.
  const explain=(known,grew,rest)=>{
    if(grew&&meets(known))return [];
    if(rest.length===1)return rest;
    const half=rest.length>>1, a=rest.slice(0,half), b=rest.slice(half);
    const late=explain([...known,...a],true,b);
    return [...explain([...known,...late],late.length>0,a),...late];
  };
  try{
    let found=inOrder(explain([],false,every));
    // One command can hide the fault of another behind its own, so a refusal need not stand in every
    // larger part: what was found is tried itself, and the whole batch is taken up again if it fails.
    if(found.length<count&&!meets(found))found=every;
    for(let i=0;i<found.length&&found.length>1;){
      const without=found.filter((_,at)=>at!==i);
      if(meets(without))found=without;else i++;
    }
    for(let size=1;size<found.length-1&&found.length<=5;size++)for(let part=1;part<1<<found.length;part++){
      const some=found.filter((_,at)=>part>>at&1);
      if(some.length===size&&meets(some))return some;
    }
    return found;
  }catch(error){
    if(error instanceof RangeError)return null;
    throw error;
  }
}

/**
 * Edit a world document by commands. `validate` and `preview` change nothing;
 * `commit` applies a whole batch or none of it. No world, physics or renderer
 * is created here.
 */
export function createWorldEditor(source,options={}){
  if(!plain(options)||Object.keys(options).some(key=>key!=='assetCatalog'&&key!=='historyLimit'))throw new TypeError('world edit: invalid options');
  const {assetCatalog,historyLimit=32}=options;
  if(!Number.isInteger(historyLimit)||historyLimit<1||historyLimit>MAX_HISTORY)throw new RangeError('world edit: history limit must be 1 to '+MAX_HISTORY);
  validateWorldDocument(source,{assetCatalog});
  let current=freeze(detached(source,'world document')), revision=0;
  const undone=[], redone=[];

  // These commands on a copy of the document: the faults of the commands
  // themselves, or what the admission of the world says of the whole.
  function attempt(input,indices){
    const draft=structuredClone(current), findings=[];
    const places={joints:[...draft.simulation?.joints??[]],lights:[...draft.scene.lights??[]]};
    for(const at of indices){
      let finding;
      try{finding=applyCommand(draft,input[at],at,places);}
      catch(error){finding={command:at,path:'commands['+at+']',message:String(error?.message??error)};}
      if(finding)findings.push(finding);
    }
    if(findings.length)return {draft,findings};
    if(draft.simulation&&Object.keys(draft.simulation).length===0&&current.simulation===undefined)delete draft.simulation;
    try{validateWorldDocument(draft,{assetCatalog});}
    catch(error){
      const place=error?.place, message=String(error?.message??error);
      return {draft,findings,refusal:{message,...(place?{place:{...place}}:{})}};
    }
    return {draft,findings};
  }
  function evaluate(commands){
    const refused=(path,message)=>({ok:false,findings:[{command:null,path,message}],document:null,changes:[]});
    if(!Array.isArray(commands)||commands.length<1||commands.length>MAX_COMMANDS)return refused('commands','expected 1 to '+MAX_COMMANDS+' commands');
    let input;
    // A command is read once, as data: a getter or a value that cannot be cloned is a fault of the batch.
    try{input=structuredClone(commands);}
    catch{return refused('commands','commands must be plain data');}
    if(deeper(input,MAX_DEPTH))return refused('commands','commands are nested in one another more than '+MAX_DEPTH+' times');
    const {draft,findings,refusal}=attempt(input,input.keys());
    if(refusal){
      // The same words about the same thing: that refusal, and not another one a part of the batch would meet.
      const said=({message,place})=>message+'\n'+(place?.id??'');
      const guilty=culprits(input.length,indices=>{
        const {refusal:other}=attempt(input,indices);
        return other!==undefined&&said(other)===said(refusal);
      });
      findings.push({command:guilty?.at(-1)??null,...(guilty?.length>1?{with:guilty.slice(0,-1)}:{}),path:'document',...refusal});
    }
    const ok=findings.length===0;
    return {ok,findings,document:ok?draft:null,changes:ok?changesBetween(current,draft):[]};
  }
  const expect=expected=>{
    if(expected!==revision)throw new RangeError('world edit: stale revision '+expected+', the document is at '+revision);
  };
  const move=(from,to)=>{
    to.push(current);
    current=from.pop();
    return ++revision;
  };
  return {
    get revision(){return revision;},
    get canUndo(){return undone.length>0;},
    get canRedo(){return redone.length>0;},
    snapshot:()=>structuredClone(current),
    validate(commands){
      const {ok,findings}=evaluate(commands);
      return {ok,findings};
    },
    preview(commands){
      const {ok,findings,document,changes}=evaluate(commands);
      return {ok,findings,document,changes,revision};
    },
    commit(expected,commands){
      expect(expected);
      const {ok,findings,document,changes}=evaluate(commands);
      if(!ok){
        const error=new RangeError('world edit: '+findings[0].path+': '+findings[0].message);
        error.findings=findings;
        throw error;
      }
      if(changes.length===0)return {revision,changes};
      undone.push(current);
      if(undone.length>historyLimit)undone.shift();
      redone.length=0;
      current=freeze(document);
      return {revision:++revision,changes};
    },
    undo(expected){
      expect(expected);
      if(!undone.length)throw new RangeError('world edit: nothing to undo');
      return move(undone,redone);
    },
    redo(expected){
      expect(expected);
      if(!redone.length)throw new RangeError('world edit: nothing to redo');
      return move(redone,undone);
    },
  };
}
