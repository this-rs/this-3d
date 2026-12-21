// A library of versioned compositions and their instantiation into an
// ordinary World document. Authoring-time only: plain data in, plain data
// out, nothing is run and no live world is touched. Logic is referenced by
// module ID and version, never embedded.
import {describeNodeRoles, primitiveCollider, resolvePrimitive} from '../src/scene-primitive-contract.js';

export const COMPOSITION_FORMAT='this.composition/1';
const LIMITS={manifests:64,nodes:32,bodies:32,uses:16,parameters:32,modules:8,depth:4,instances:64,output:256};
const token=value=>typeof value==='string'&&value.length<=24&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const hex=value=>typeof value==='string'&&/^#[a-fA-F0-9]{6}$/.test(value);
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const vec=(v,n,limit)=>Array.isArray(v)&&v.length===n&&v.every(x=>finite(x,-limit,limit));
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw new TypeError('composition: '+message);};
const check=(condition,message)=>{if(!condition)fail(message);};
const record=(value,fields,label)=>check(plain(value)&&Object.keys(value).every(key=>fields.includes(key)),'invalid '+label+' fields');
const list=(value,max,label)=>{check(Array.isArray(value??[])&&(value??[]).length<=max,'invalid '+label+' list');return value??[];};
const keyOf=({id,revision})=>id+'@'+revision;
const isRef=value=>plain(value)&&Object.keys(value).length===1&&typeof value.param==='string';
const dependency=(value,label)=>{
  record(value,['id','revision'],label);
  check(token(value.id)&&Number.isSafeInteger(value.revision)&&value.revision>0,'invalid '+label);
  return value;
};

function readManifest(manifest){
  record(manifest,['format','id','revision','parameters','materials','nodes','bodies','uses','modules'],'manifest');
  check(manifest.format===COMPOSITION_FORMAT,'unsupported format '+String(manifest.format));
  dependency({id:manifest.id,revision:manifest.revision},'manifest identity');
  const where=keyOf(manifest)+': ';
  const parameters=manifest.parameters??{};
  check(plain(parameters)&&Object.keys(parameters).length<=LIMITS.parameters,where+'invalid parameters');
  for(const [name,spec] of Object.entries(parameters)){
    check(token(name),where+'invalid parameter name '+name);
    if(spec?.type==='number'){
      record(spec,['type','default','min','max'],'number parameter');
      check(finite(spec.min,-1e6,1e6)&&finite(spec.max,spec.min,1e6)&&finite(spec.default,spec.min,spec.max),where+'invalid range or default for '+name);
    }else if(spec?.type==='choice'){
      record(spec,['type','default','values'],'choice parameter');
      check(Array.isArray(spec.values)&&spec.values.length>0&&spec.values.length<=16&&spec.values.every(token)&&spec.values.includes(spec.default),where+'invalid choices for '+name);
    }else if(spec?.type==='color'){
      record(spec,['type','default'],'color parameter');
      check(hex(spec.default),where+'invalid default colour for '+name);
    }else fail(where+'unknown parameter type for '+name);
  }
  // A {param} reference must name a declared parameter of the expected type.
  const refers=(value,type)=>!isRef(value)||(check(parameters[value.param]?.type===type,where+'reference to an undeclared or mistyped parameter '+value.param),true);
  const ids=new Set();
  const unique=(id,label)=>{check(token(id)&&!ids.has(id),where+'invalid or duplicate local '+label+' ID');ids.add(id);};
  const materials=new Set();
  for(const material of list(manifest.materials,16,'materials')){
    record(material,['id','baseColor'],'material');
    check(token(material.id)&&!materials.has(material.id),where+'invalid or duplicate material');
    check(isRef(material.baseColor)?refers(material.baseColor,'color'):hex(material.baseColor),where+'invalid material colour');
    materials.add(material.id);
  }
  const nodes=new Map();
  for(const node of list(manifest.nodes,LIMITS.nodes,'nodes')){
    record(node,['id','parent','material','position','quaternion','primitive'],'node');
    unique(node.id,'node');
    check(node.parent===undefined||nodes.has(node.parent),where+'unknown or later local parent of '+node.id);
    check(node.material===undefined||materials.has(node.material),where+'unknown material of '+node.id);
    check(vec(node.position??[0,0,0],3,500),where+'invalid position of '+node.id);
    check(node.quaternion===undefined||(vec(node.quaternion,4,1)&&Math.abs(Math.hypot(...node.quaternion)-1)<=1e-6),where+'invalid quaternion of '+node.id);
    check(plain(node.primitive)&&typeof node.primitive.kind==='string',where+'node '+node.id+' needs a primitive');
    for(const [field,value] of Object.entries(node.primitive))if(field!=='kind')check(isRef(value)?refers(value,'number'):typeof value==='number',where+'invalid dimension '+field+' of '+node.id);
    nodes.set(node.id,node);
  }
  const bodies=new Set();
  for(const body of list(manifest.bodies,LIMITS.bodies,'bodies')){
    record(body,['node','mode','collider','activation','sensor','density','friction','restitution'],'body');
    check(nodes.has(body.node)&&nodes.get(body.node).parent===undefined&&!bodies.has(body.node),where+'a body needs its own local root node');
    check(['fixed','dynamic','kinematic'].includes(body.mode),where+'invalid body mode of '+body.node);
    check(body.collider==='exact'||plain(body.collider),where+'collider of '+body.node+' must be "exact" or an explicit shape');
    check(body.activation===undefined||['host','streamed'].includes(body.activation),where+'invalid activation of '+body.node);
    check(body.sensor===undefined||body.sensor===true,where+'invalid sensor flag of '+body.node);
    for(const field of ['density','friction','restitution'])
      check(body[field]===undefined||(isRef(body[field])?refers(body[field],'number'):typeof body[field]==='number'),where+'invalid '+field+' of '+body.node);
    bodies.add(body.node);
  }
  const uses=[];
  for(const use of list(manifest.uses,LIMITS.uses,'uses')){
    record(use,['name','composition','placement','parameters'],'use');
    unique(use.name,'use');
    dependency(use.composition,'pinned dependency');
    check(vec(use.placement??[0,0,0],3,500),where+'invalid placement of '+use.name);
    check(use.parameters===undefined||plain(use.parameters),where+'invalid parameters of '+use.name);
    for(const value of Object.values(use.parameters??{}))if(isRef(value))check(parameters[value.param]!==undefined,where+'reference to an undeclared parameter '+value.param);
    uses.push(use);
  }
  for(const module of list(manifest.modules,LIMITS.modules,'modules')){
    record(module,['ref','version','config'],'module reference');
    check(token(module.ref)&&Number.isSafeInteger(module.version)&&module.version>0,where+'invalid module reference');
    check(module.config===undefined||plain(module.config),where+'module config must be an object');
  }
  check(nodes.size+uses.length>0,where+'empty composition');
  return structuredClone(manifest);
}

/** Validate a set of manifests as a closed library: every pinned dependency present, no cycle. */
export function createCompositionLibrary(manifests){
  check(Array.isArray(manifests)&&manifests.length>0&&manifests.length<=LIMITS.manifests,'expected 1..'+LIMITS.manifests+' manifests');
  const table=new Map();
  for(const manifest of manifests){
    const clean=readManifest(manifest);
    check(!table.has(keyOf(clean)),'duplicate '+keyOf(clean));
    table.set(keyOf(clean),clean);
  }
  // Dependencies are pinned to an exact revision: a newer one in the library does not satisfy an older pin.
  const depth=new Map();
  const visit=(key,trail)=>{
    check(!trail.includes(key),'dependency cycle through '+key);
    if(depth.has(key))return depth.get(key);
    const manifest=table.get(key);
    let deepest=0;
    for(const use of manifest.uses??[]){
      const dep=keyOf(use.composition);
      check(table.has(dep),key+' needs '+dep+', which is not in the library');
      deepest=Math.max(deepest,1+visit(dep,[...trail,key]));
    }
    check(deepest<=LIMITS.depth,key+' nests deeper than '+LIMITS.depth);
    depth.set(key,deepest);
    return deepest;
  };
  for(const key of table.keys())visit(key,[]);

  // Resolve the parameters of one instance: defaults, then validated overrides.
  const settle=(manifest,overrides,where)=>{
    const declared=manifest.parameters??{}, values={};
    for(const name of Object.keys(overrides??{}))check(declared[name]!==undefined,where+'unknown parameter '+name);
    for(const [name,spec] of Object.entries(declared)){
      const value=overrides?.[name]??spec.default;
      check(spec.type==='number'?finite(value,spec.min,spec.max):spec.type==='choice'?spec.values.includes(value):hex(value),
        where+'parameter '+name+' is outside its declared '+(spec.type==='number'?'range '+spec.min+'..'+spec.max:spec.type));
      values[name]=value;
    }
    return values;
  };
  const resolve=(value,values)=>isRef(value)?values[value.param]:value;
  const deep=(value,values)=>isRef(value)?values[value.param]:Array.isArray(value)?value.map(v=>deep(v,values))
    :plain(value)?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,deep(v,values)])):value;

  function expand(out,manifest,scope,origin,overrides,record){
    const where=scope+': ', values=settle(manifest,overrides,where);
    const qualify=id=>scope+'.'+id;
    for(const material of manifest.materials??[])out.materials.push({id:qualify(material.id),baseColor:resolve(material.baseColor,values)});
    for(const node of manifest.nodes??[]){
      const primitive=Object.fromEntries(Object.entries(node.primitive).map(([field,value])=>[field,resolve(value,values)]));
      try{resolvePrimitive(primitive);}catch(error){fail(where+'node '+node.id+': '+error.message);}
      const local=node.position??[0,0,0];
      out.nodes.push({id:qualify(node.id),primitive,position:node.parent===undefined?local.map((v,i)=>v+origin[i]):[...local],
        ...(node.parent===undefined?{}:{parent:qualify(node.parent)}),
        ...(node.material===undefined?{}:{material:qualify(node.material)}),
        ...(node.quaternion===undefined?{}:{quaternion:[...node.quaternion]})});
      // Keyed by the path inside the instance: `deck`, `front.tyre`.
      record.ids[qualify(node.id).slice(record.name.length+1)]=qualify(node.id);
    }
    for(const body of manifest.bodies??[]){
      const node=out.nodes.find(row=>row.id===qualify(body.node));
      const shape=body.collider==='exact'?primitiveCollider(node.primitive):deep(body.collider,values);
      check(shape!==null,where+'no exact collider exists for the '+node.primitive.kind+' of '+body.node+'; declare an explicit shape');
      const entry={id:node.id,mode:body.mode,shape};
      for(const field of ['activation','sensor'])if(body[field]!==undefined)entry[field]=body[field];
      for(const field of ['density','friction','restitution'])if(body[field]!==undefined)entry[field]=resolve(body[field],values);
      out.bodies.push(entry);
      record.bodies.push(node.id);
    }
    for(const module of manifest.modules??[])
      record.modules.push({instance:scope,ref:module.ref,version:module.version,config:deep(module.config??{},values)});
    for(const use of manifest.uses??[]){
      const child=table.get(keyOf(use.composition)), inner=deep(use.parameters??{},values);
      const place=use.placement??[0,0,0];
      expand(out,child,qualify(use.name),place.map((v,i)=>v+origin[i]),inner,record);
    }
    return values;
  }

  return {
    has:(id,revision)=>table.has(keyOf({id,revision})),
    list:()=>[...table.keys()].sort(),
    /**
     * Add instances to a copy of `document`. Returns the new document, one
     * record per instance and the role of every node that was added. The
     * result is the same whatever the order of `placements`.
     */
    instantiate(document,placements){
      check(plain(document)&&plain(document.scene)&&Array.isArray(document.scene.nodes),'expected a world document');
      check(Array.isArray(placements)&&placements.length>0&&placements.length<=LIMITS.instances,'expected 1..'+LIMITS.instances+' placements');
      const names=new Set();
      for(const placement of placements){
        record(placement,['name','composition','placement','parameters'],'placement');
        check(token(placement.name)&&!names.has(placement.name),'invalid or duplicate instance name');
        names.add(placement.name);
        dependency(placement.composition,'requested composition');
        check(table.has(keyOf(placement.composition)),keyOf(placement.composition)+' is not in the library');
        check(vec(placement.placement??[0,0,0],3,500),'invalid placement of '+placement.name);
        check(placement.parameters===undefined||plain(placement.parameters),'invalid parameters of '+placement.name);
      }
      const base=structuredClone(document);
      const out={nodes:base.scene.nodes,materials:base.scene.materials??=[],bodies:(base.simulation??={}).bodies??=[]};
      const before=out.nodes.length, instances=[];
      for(const placement of [...placements].sort((a,b)=>a.name<b.name?-1:1)){
        const manifest=table.get(keyOf(placement.composition));
        const entry={name:placement.name,composition:{id:manifest.id,revision:manifest.revision},ids:{},bodies:[],modules:[]};
        entry.parameters=expand(out,manifest,placement.name,placement.placement??[0,0,0],placement.parameters,entry);
        instances.push(entry);
      }
      if(!out.materials.length)delete base.scene.materials;
      const all=out.nodes.map(node=>node.id);
      check(all.length<=LIMITS.output,'the result has more than '+LIMITS.output+' nodes');
      check(new Set(all).size===all.length,'an instance ID collides with an existing node');
      check(all.every(id=>id.length<=64),'a qualified ID is longer than 64 characters');
      const added=new Set(all.slice(before));
      return {document:base,instances,roles:describeNodeRoles(base).filter(row=>added.has(row.id))};
    },
  };
}
