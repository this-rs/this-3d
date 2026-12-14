import {createWorld} from '@this-rs/3d/world';

const token=value=>typeof value==='string'&&value.length<=24&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const hex=value=>typeof value==='string'&&/^#[a-fA-F0-9]{6}$/.test(value);
const range=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const tuple=(value,bound)=>Array.isArray(value)&&value.length===3&&
  Array.from(value).every(n=>range(n,-bound,bound));
const check=(condition,message)=>{if(!condition)throw new TypeError('assembly: '+message);};
function record(value,fields,label){
  check(value!==null&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype&&
    Object.keys(value).every(k=>fields.includes(k)), 'invalid '+label+' fields');
}
function list(value,max,label){
  check(Array.isArray(value)&&value.length<=max,'invalid '+label+' budget');
  return value;
}
function index(rows,label){
  const map=new Map();
  for(const item of rows){
    check(item&&token(item.id)&&!map.has(item.id),'invalid or duplicate local '+label+' ID');
    map.set(item.id,item);
  }
  return map;
}

function readPrimitive(value){
  const dimensions=value?.kind==='box'?['width','height','depth']:value?.kind==='sphere'?['radius']:null;
  check(dimensions,'only concrete boxes and spheres are supported');
  record(value,['kind',...dimensions],'primitive');
  check(dimensions.every(k=>range(value[k],.01,100)),'invalid primitive dimensions');
  return value;
}

/**
 * Consumer recipe for a trusted host's parsed JSON. No runtime prefab API or
 * live edit. Returns a detached, admitted ordinary World document.
 */
export async function prepareAssembly(source, definition, placements){
  return (await prepare(source,definition,placements,false)).world;
}

/** Opt-in v2 recipe. Socket records are host data, not World entities. */
export function prepareAssemblyWithSockets(source,definition,placements){
  return prepare(source,definition,placements,true);
}

function rotate(v,q){
  if(q===undefined)return v;
  const [x,y,z,w]=q,[a,b,c]=v;
  const u=2*(y*c-z*b), d=2*(z*a-x*c), e=2*(x*b-y*a);
  return [a+w*u+y*e-z*d,b+w*d+z*u-x*e,c+w*e+x*d-y*u];
}

async function prepare(source, definition, placements, anchored){
  const base=structuredClone(source), manifest=structuredClone(definition), instances=structuredClone(placements);
  record(manifest,['format','id','revision','materials','nodes','fixedColliders',...(anchored?['sockets']:[])],'manifest');
  check(manifest.format===(anchored?'this.assembly/2':'this.assembly/1')&&token(manifest.id)&&
    Number.isSafeInteger(manifest.revision)&&manifest.revision>0,'unsupported manifest identity or revision');
  const materials=index(list(manifest.materials,16,'materials'),'material');
  const nodes=index(list(manifest.nodes,32,'nodes'),'node');
  check(nodes.size>0,'empty assembly');
  for(const m of materials.values()){
    record(m,['id','baseColor'],'material');
    check(hex(m.baseColor),'invalid material colour');
  }
  for(const n of nodes.values()){
    record(n,['id','parent','material','position','primitive',...(anchored?['quaternion']:[])],'node');
    if(n.quaternion!==undefined){
      const q=n.quaternion;
      check(Array.isArray(q)&&q.length===4&&Array.from(q).every(v=>range(v,-1,1))&&
        Math.abs(Math.hypot(...q)-1)<1e-6,'invalid node quaternion');
      const length=Math.hypot(...q);
      n.quaternion=q.map(v=>v/length);
    }
    check(n.parent===undefined||nodes.has(n.parent),'unknown local parent');
    check(n.material===undefined||materials.has(n.material),'unknown local material slot');
    check(tuple(n.position,100),'invalid local position');
    readPrimitive(n.primitive);
  }
  const sockets=anchored?index(list(manifest.sockets,32,'sockets'),'socket'):new Map();
  for(const socket of sockets.values()){
    record(socket,['id','node','offset'],'socket');
    check(nodes.has(socket.node)&&tuple(socket.offset,100),'invalid local socket anchor or offset');
  }
  const colliderIds=new Set();
  for(const id of list(manifest.fixedColliders,16,'fixed colliders')){
    check(nodes.has(id)&&nodes.get(id).parent===undefined&&!colliderIds.has(id),'invalid local root collider');
    colliderIds.add(id);
  }

  const seen=new Set(), resolved=list(instances,8,'instances');
  check(resolved.length>0,'no requested instances');
  for(const instance of resolved){
    record(instance,['name','assembly','placement','colors'],'instance');
    check(token(instance.name)&&!seen.has(instance.name),'invalid or duplicate instance name');
    seen.add(instance.name);
    record(instance.assembly,['id','revision'],'dependency');
    check(instance.assembly.id===manifest.id&&instance.assembly.revision===manifest.revision,'assembly revision mismatch');
    check(tuple(instance.placement,500),'invalid instance placement');
    const slots=new Set();
    for(const entry of list(instance.colors??[],16,'colour overrides')){
      record(entry,['material','baseColor'],'colour override');
      check(materials.has(entry.material)&&hex(entry.baseColor)&&!slots.has(entry.material),'invalid or duplicate colour override');
      slots.add(entry.material);
    }
  }

  // Local IDs and the instance namespace cannot contain a dot; a collision
  // with an unrelated authored world ID is still rejected by final admission.
  const scene=base.scene, simulation=base.simulation??={};
  scene.materials??=[];
  simulation.bodies??=[];
  resolved.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  for(const instance of resolved){
    const qualify=id=>instance.name+'.'+id;
    const overrides=new Map((instance.colors??[]).map(row=>[row.material,row.baseColor]));
    for(const m of materials.values())scene.materials.push({id:qualify(m.id),baseColor:overrides.get(m.id)??m.baseColor});
    for(const n of nodes.values()){
      const id=qualify(n.id), primitive=structuredClone(n.primitive);
      const position=n.parent===undefined?n.position.map((v,i)=>v+instance.placement[i]):n.position.slice();
      scene.nodes.push({id,primitive,position,...(n.parent===undefined?{}:{parent:qualify(n.parent)}),
        ...(n.material===undefined?{}:{material:qualify(n.material)}),
        ...(n.quaternion===undefined?{}:{quaternion:n.quaternion.slice()})});
      if(colliderIds.has(n.id))simulation.bodies.push({id,mode:'fixed',shape:primitive.kind==='sphere'
        ?{kind:'sphere',radius:primitive.radius}:{kind:'box',halfExtents:[primitive.width/2,primitive.height/2,primitive.depth/2]}});
    }
  }
  // Existing SceneV2 and real Rapier admission catch cycles, conflicts with
  // the base document, aggregate bounds and collider constraints. No active
  // World or host journal was touched regardless of acceptance.
  const candidate=await createWorld(base);
  candidate.dispose();
  const anchors=[];
  for(const instance of resolved)for(const socket of sockets.values()){
    let position=socket.offset.slice();
    for(let id=socket.node;id!==undefined;){
      const n=nodes.get(id);
      position=rotate(position,n.quaternion).map((v,i)=>v+n.position[i]);
      id=n.parent;
    }
    position=position.map((v,i)=>v+instance.placement[i]);
    anchors.push({id:instance.name+'.'+socket.id,node:instance.name+'.'+socket.node,position});
  }
  return {world:base,sockets:anchors};
}
