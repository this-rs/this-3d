// A world document edited by commands, outside any running engine: validate,
// preview, commit, undo. A batch is one transaction over nodes, entity
// components and scene resources; the candidate it produces passes the very
// admission `createWorld` applies, without creating any physics.
import {validateWorldDocument} from '../src/world.js';

export const MAX_COMMANDS=256, MAX_HISTORY=64;
const KINDS=['setTransform','setNodeMaterial','setBody','setActor','addEntity','removeEntity','setMaterial','removeMaterial','setTexture','removeTexture'];
const TRANSFORM=['position','rotation','quaternion','scale'];

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const freeze=value=>{
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}
  return value;
};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// Apply one command to the working copy, or return a finding. Only references the
// command itself can name are checked here; everything else is left to admission.
function applyCommand(draft,command,at){
  const fault=(field,message)=>({command:at,path:'commands['+at+']'+(field?'.'+field:''),message});
  if(!plain(command))return fault('','expected a command object');
  if(!KINDS.includes(command.kind))return fault('kind','unknown command');
  const allowed={setTransform:['id',...TRANSFORM],setNodeMaterial:['id','material'],setBody:['id','body'],setActor:['id','actor'],
    addEntity:['node','body','actor'],removeEntity:['id'],setMaterial:['material'],removeMaterial:['id'],setTexture:['texture'],removeTexture:['id']}[command.kind];
  for(const key of Object.keys(command))if(key!=='kind'&&!allowed.includes(key))return fault(key,'unknown field');
  const scene=draft.scene, nodes=scene.nodes, simulation=draft.simulation??={};
  const node=id=>nodes.find(entry=>entry.id===id);
  const idOf=(value,field)=>typeof value==='string'&&value.length>0?null:fault(field,'expected an identifier');
  const upsert=(list,entry)=>{const index=list.findIndex(item=>item.id===entry.id);if(index===-1)list.push(entry);else list[index]=entry;};
  const component=(list,field,value)=>{
    const target=node(command.id);
    if(!target)return fault('id','unknown node');
    if(target.parent!==undefined)return fault('id','a component belongs to an entity, and an entity is a root node');
    if(value===undefined)return fault(field,'expected a component or null');
    const rest=(simulation[list]??[]).filter(entry=>entry.id!==command.id);
    if(value===null){
      if(rest.length===(simulation[list]??[]).length)return fault(field,'the entity has no such component to remove');
    }else{
      if(!plain(value))return fault(field,'expected a component object or null');
      if('id' in value)return fault(field+'.id','the entity is named by the command');
      // The component keeps its place in the list: the order of bodies is part of the world.
      const index=(simulation[list]??[]).findIndex(entry=>entry.id===command.id), entry={id:command.id,...structuredClone(value)};
      if(index===-1)rest.push(entry);else rest.splice(index,0,entry);
    }
    if(rest.length)simulation[list]=rest;else delete simulation[list];
    return null;
  };
  switch(command.kind){
    case 'setTransform':{
      const target=node(command.id);
      if(!target)return fault('id','unknown node');
      if(!TRANSFORM.some(field=>field in command))return fault('','expected at least one of position, rotation, quaternion, scale');
      if('rotation' in command&&'quaternion' in command)return fault('quaternion','choose rotation or quaternion, not both');
      for(const field of TRANSFORM){
        if(!(field in command))continue;
        if(command[field]===null)delete target[field];else target[field]=structuredClone(command[field]);
        // One orientation per node: setting one form drops the other.
        if(field==='rotation'&&command[field]!==null)delete target.quaternion;
        if(field==='quaternion'&&command[field]!==null)delete target.rotation;
      }
      return null;
    }
    case 'setNodeMaterial':{
      const target=node(command.id);
      if(!target)return fault('id','unknown node');
      if(command.material===null)delete target.material;
      else if(typeof command.material==='string')target.material=command.material;
      else return fault('material','expected a material identifier or null');
      return null;
    }
    case 'setBody':return component('bodies','body',command.body);
    case 'setActor':return component('actors','actor',command.actor);
    case 'addEntity':{
      if(!plain(command.node))return fault('node','expected a scene node');
      const bad=idOf(command.node.id,'node.id');
      if(bad)return bad;
      if(node(command.node.id))return fault('node.id','a node of this name exists');
      if(command.node.parent!==undefined)return fault('node.parent','an entity is a root node');
      nodes.push(structuredClone(command.node));
      for(const [field,list] of [['body','bodies'],['actor','actors']]){
        if(command[field]===undefined)continue;
        if(!plain(command[field])||'id' in command[field])return fault(field,'expected a component object without an id');
        (simulation[list]??=[]).push({id:command.node.id,...structuredClone(command[field])});
      }
      return null;
    }
    case 'removeEntity':{
      const target=node(command.id);
      if(!target)return fault('id','unknown node');
      if(target.parent!==undefined)return fault('id','an entity is a root node; its parts leave with it');
      // The entity and every part below it; what still refers to them is for admission to refuse.
      const gone=new Set([command.id]);
      for(let grew=true;grew;){
        grew=false;
        for(const entry of nodes)if(entry.parent!==undefined&&gone.has(entry.parent)&&!gone.has(entry.id)){gone.add(entry.id);grew=true;}
      }
      scene.nodes=nodes.filter(entry=>!gone.has(entry.id));
      for(const list of ['bodies','actors']){
        if(!simulation[list])continue;
        simulation[list]=simulation[list].filter(entry=>!gone.has(entry.id));
        if(!simulation[list].length)delete simulation[list];
      }
      return null;
    }
    case 'setMaterial':case 'setTexture':{
      const field=command.kind==='setMaterial'?'material':'texture', list=field+'s', value=command[field];
      if(!plain(value))return fault(field,'expected a '+field);
      const bad=idOf(value.id,field+'.id');
      if(bad)return bad;
      upsert(scene[list]??=[],structuredClone(value));
      return null;
    }
    default:{
      const list=command.kind==='removeMaterial'?'materials':'textures';
      if(!(scene[list]??[]).some(entry=>entry.id===command.id))return fault('id','unknown '+list.slice(0,-1));
      scene[list]=scene[list].filter(entry=>entry.id!==command.id);
      if(!scene[list].length)delete scene[list];
      return null;
    }
  }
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
  compare('node',before.scene.nodes,after.scene.nodes);
  compare('body',before.simulation?.bodies,after.simulation?.bodies);
  compare('actor',before.simulation?.actors,after.simulation?.actors);
  compare('material',before.scene.materials,after.scene.materials);
  compare('texture',before.scene.textures,after.scene.textures);
  return out;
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
  let current=freeze(structuredClone(source)), revision=0;
  const undone=[], redone=[];

  function evaluate(commands){
    if(!Array.isArray(commands)||commands.length<1||commands.length>MAX_COMMANDS)
      return {ok:false,findings:[{command:null,path:'commands',message:'expected 1 to '+MAX_COMMANDS+' commands'}],document:null,changes:[]};
    const draft=structuredClone(current), findings=[];
    let input;
    // A command is read once, as data: a getter or a value that cannot be cloned is a fault of the batch.
    try{input=structuredClone(commands);}
    catch{return {ok:false,findings:[{command:null,path:'commands',message:'commands must be plain data'}],document:null,changes:[]};}
    input.forEach((command,at)=>{
      let finding;
      try{finding=applyCommand(draft,command,at);}
      catch(error){finding={command:at,path:'commands['+at+']',message:String(error?.message??error)};}
      if(finding)findings.push(finding);
    });
    if(findings.length===0){
      if(draft.simulation&&Object.keys(draft.simulation).length===0&&current.simulation===undefined)delete draft.simulation;
      // The whole candidate, by the admission of the world itself.
      try{validateWorldDocument(draft,{assetCatalog});}
      catch(error){findings.push({command:null,path:'document',message:String(error?.message??error)});}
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
