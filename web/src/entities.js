// Entities of a world document: what each one is made of, where every one of
// its parts is at the committed tick, and the command batches that give birth
// to several of them, or retire them, in one tick. Read-only: nothing here
// steps or edits a world.
import {describeNodeRoles} from './scene-primitive-contract.js';

export const ENTITY_SCHEMA='this.entity/1';
function need(ok,message){
  if(!ok)throw new TypeError('entities: '+message);
}
const DEG=Math.PI/180;
// The node rotation as a unit quaternion [x,y,z,w]: authored as one, or as
// degrees about X, then Y, then Z in the node's own frame.
function rotationOf(node){
  if(node.quaternion){
    const [x,y,z,w]=node.quaternion,n=Math.hypot(x,y,z,w);
    return [x/n,y/n,z/n,w/n];
  }
  if(!node.rotation)return [0,0,0,1];
  const [a,b,c]=node.rotation.map(v=>v*DEG/2),c1=Math.cos(a),c2=Math.cos(b),c3=Math.cos(c),s1=Math.sin(a),s2=Math.sin(b),s3=Math.sin(c);
  return [s1*c2*c3+c1*s2*s3,c1*s2*c3-s1*c2*s3,c1*c2*s3+s1*s2*c3,c1*c2*c3-s1*s2*s3];
}
const scaleOf=node=>Array.isArray(node.scale)?[...node.scale]:[node.scale??1,node.scale??1,node.scale??1];
const combine=(p,q)=>[
  p[3]*q[0]+p[0]*q[3]+p[1]*q[2]-p[2]*q[1],p[3]*q[1]-p[0]*q[2]+p[1]*q[3]+p[2]*q[0],
  p[3]*q[2]+p[0]*q[1]-p[1]*q[0]+p[2]*q[3],p[3]*q[3]-p[0]*q[0]-p[1]*q[1]-p[2]*q[2]];
// Column-major 4 × 4, translation in elements 12..14: T · R · S.
function compose([px,py,pz],[x,y,z,w],[sx,sy,sz]){
  const xx=x*x,yy=y*y,zz=z*z,xy=x*y,xz=x*z,yz=y*z,wx=w*x,wy=w*y,wz=w*z;
  return [(1-2*(yy+zz))*sx,2*(xy+wz)*sx,2*(xz-wy)*sx,0,2*(xy-wz)*sy,(1-2*(xx+zz))*sy,2*(yz+wx)*sy,0,
    2*(xz+wy)*sz,2*(yz-wx)*sz,(1-2*(xx+yy))*sz,0,px,py,pz,1];
}
function multiply(a,b){
  const out=new Array(16);
  for(let column=0;column<4;column++)for(let row=0;row<4;row++){
    let sum=0;
    for(let k=0;k<4;k++)sum+=a[k*4+row]*b[column*4+k];
    out[column*4+row]=sum;
  }
  return out;
}

// Roots in authored order, each followed by its descendants, parents first.
function hierarchy(scene){
  const children=new Map(),roots=[];
  for(const node of scene.nodes){
    if(node.parent===undefined)roots.push(node);
    else{
      if(!children.has(node.parent))children.set(node.parent,[]);
      children.get(node.parent).push(node);
    }
  }
  const ordered=[];
  const visit=(node,root,parent)=>{
    ordered.push({node,root,parent});
    for(const child of children.get(node.id)??[])visit(child,root,node);
  };
  for(const root of roots)visit(root,root,undefined);
  need(ordered.length===scene.nodes.length,'a node has an unknown parent or the parents form a cycle');
  return {ordered,roots,children};
}

/**
 * One record per root node of the document: the entity's identity, its
 * components and its parts in propagation order.
 */
export function describeEntities(document){
  need(document&&typeof document==='object'&&Array.isArray(document.scene?.nodes),'expected a world document');
  const roles=new Map(describeNodeRoles(document).map(role=>[role.id,role]));
  const {ordered,roots}=hierarchy(document.scene);
  const bodies=new Map((document.simulation?.bodies??[]).map(body=>[body.id,body]));
  const actors=new Map((document.simulation?.actors??[]).map(actor=>[actor.id,actor]));
  return roots.map(root=>{
    const role=roles.get(root.id),body=bodies.get(root.id),actor=actors.get(root.id);
    const components={transform:{position:[...(root.position??[0,0,0])],rotation:rotationOf(root),scale:scaleOf(root)},
      visual:{source:role.source}};
    if(body){
      if(body.sensor)components.sensor={shape:structuredClone(body.shape)};
      else components.body={mode:body.mode,shape:structuredClone(body.shape)};
    }
    if(actor)components.actor=structuredClone(actor);
    return {schema:ENTITY_SCHEMA,id:root.id,
      // Who decides when the entity is in the world.
      lifetime:body?.activation??'authored',
      components,
      parts:ordered.filter(entry=>entry.root===root&&entry.node!==root).map(entry=>entry.node.id)};
  });
}

/**
 * Where every node is at the world's committed tick. A root that the world
 * simulates takes its pose from the world; a child is its parent's matrix
 * times its own authored transform. An entity the world does not hold (not
 * born yet, or retired) is listed in `absent` with none of its parts. An
 * identity the document does not name comes last, with the parts of the
 * reserved entity it copies: `parcel-3/label` is the `label` of `parcel-3`.
 */
export function resolveNodePoses(document,world){
  need(document&&typeof document==='object'&&Array.isArray(document.scene?.nodes),'expected a world document');
  need(Number.isInteger(world?.tick)&&typeof world.pose==='function','expected a world');
  const simulated=new Set([...(document.simulation?.bodies??[]),...(document.simulation?.actors??[])].map(entry=>entry.id));
  const {ordered}=hierarchy(document.scene),origin=world.origin??[0,0,0];
  const nodes=[],absent=[];
  // One pass over some entries; `named` says how a copy calls each of them.
  const place=(entries,named)=>{
    const placed=new Map();
    for(const {node,root,parent} of entries){
      const id=named(node.id);
      let position=[...(node.position??[0,0,0])],rotation=rotationOf(node);
      const scale=scaleOf(node);
      if(parent===undefined){
        // Everything is told from the frame of the world, as its poses are.
        position=position.map((v,k)=>v-origin[k]);
        if(simulated.has(node.id)){
          const pose=world.pose(id);
          if(!pose){absent.push(id);continue;}
          // The backend's quaternion is single precision: bring it back to unit length.
          position=[...pose.position];rotation=rotationOf({quaternion:pose.rotation});
        }
        placed.set(node.id,{matrix:compose(position,rotation,scale),rotation});
      }else{
        const above=placed.get(parent.id);
        if(!above)continue; // part of an absent entity
        const matrix=multiply(above.matrix,compose(position,rotation,scale));
        rotation=combine(above.rotation,rotation);
        position=[matrix[12],matrix[13],matrix[14]];
        placed.set(node.id,{matrix,rotation});
      }
      nodes.push({id,entity:named(root.id),position,rotation,matrix:placed.get(node.id).matrix});
    }
  };
  place(ordered,id=>id);
  for(const {id,like} of world.admitted?.()??[])
    place(ordered.filter(entry=>entry.root.id===like),part=>part===like?id:id+'/'+part);
  return {tick:world.tick,nodes,absent};
}

/** The spawn commands that give birth to these reserved entities in one tick. */
export function spawnEntities(ids,atTick,placements={}){
  need(Array.isArray(ids)&&ids.length>0&&ids.every(id=>typeof id==='string')&&new Set(ids).size===ids.length,'expected distinct entity IDs');
  need(Number.isInteger(atTick)&&atTick>=0,'atTick must be a non-negative integer');
  need(placements&&typeof placements==='object'&&Object.keys(placements).every(id=>ids.includes(id)),'placement for an entity that is not in the batch');
  return ids.map(body=>({body,atTick,...structuredClone(placements[body]??{})}));
}
/**
 * The despawn commands that retire these entities in one tick, each bound to
 * the generation the world holds now: replayed against another incarnation
 * of the same identity, the batch is refused.
 */
export function despawnEntities(world,ids,atTick){
  need(Array.isArray(ids)&&ids.length>0&&new Set(ids).size===ids.length,'expected distinct entity IDs');
  need(Number.isInteger(atTick)&&atTick>=0,'atTick must be a non-negative integer');
  need(typeof world?.rigidBodyReference==='function','expected a world');
  return ids.map(body=>{
    const reference=world.rigidBodyReference(body);
    need(reference,'entity '+body+' is not a dynamic body the world holds');
    return {body,atTick,generation:reference.generation};
  });
}

// --- Assemblies -------------------------------------------------------------
/**
 * The reserved bodies that joints link together: they are born together and
 * retired together, with those joints. `anchors` are the fixed bodies of the
 * document an assembly is jointed to. In document order.
 */
export function describeAssemblies(document){
  need(document&&typeof document==='object'&&Array.isArray(document.scene?.nodes),'expected a world document');
  const hosted=new Set((document.simulation?.bodies??[]).filter(body=>body.activation==='host').map(body=>body.id));
  const rows=[];
  (document.simulation?.joints??[]).forEach((joint,index)=>{
    const ends=[joint.a,joint.b],bodies=ends.filter(id=>hosted.has(id));
    if(!bodies.length)return;
    const met=rows.filter(row=>bodies.some(id=>row.bodies.has(id))),row=met[0]??{bodies:new Set(),joints:[],anchors:new Set()};
    for(const other of met.slice(1)){
      for(const id of other.bodies)row.bodies.add(id);
      for(const id of other.anchors)row.anchors.add(id);
      row.joints.push(...other.joints);
      rows.splice(rows.indexOf(other),1);
    }
    if(!met.length)rows.push(row);
    for(const id of ends)(hosted.has(id)?row.bodies:row.anchors).add(id);
    row.joints.push(index);
  });
  return rows.map(row=>({bodies:[...row.bodies].sort(),joints:row.joints.sort((a,b)=>a-b),anchors:[...row.anchors].sort()}));
}
/** The assembly a reserved body belongs to, or undefined when no joint holds it. */
export function assemblyOf(document,id){
  return describeAssemblies(document).find(row=>row.bodies.includes(id));
}

const inverse=([x,y,z,w])=>[-x,-y,-z,w];
const turn=(q,v)=>combine(combine(q,[...v,0]),inverse(q)).slice(0,3);
/**
 * The spawn commands that give birth to the whole assembly of a body in one
 * tick. `placement` puts that body somewhere else, or turned; the others
 * follow as if the assembly were one rigid thing, so that its joints meet.
 */
export function spawnAssembly(document,id,atTick,placement={}){
  need(Number.isInteger(atTick)&&atTick>=0,'atTick must be a non-negative integer');
  const assembly=assemblyOf(document,id);
  need(assembly,'no joint holds '+String(id)+': spawnEntities gives birth to it alone');
  need(placement&&typeof placement==='object'&&Object.keys(placement).every(key=>key==='position'||key==='rotation'),'invalid placement of '+id);
  const nodes=new Map(document.scene.nodes.map(node=>[node.id,node]));
  const at=node=>[...(node.position??[0,0,0])],from=at(nodes.get(id)),rest=rotationOf(nodes.get(id));
  const position=placement.position??from,rotation=rotationOf({quaternion:placement.rotation??rest});
  need([position,rotation].every(value=>Array.isArray(value)&&value.every(Number.isFinite)),'invalid placement of '+id);
  const motion=combine(rotation,inverse(rest));
  return [id,...assembly.bodies.filter(body=>body!==id)].map(body=>{
    if(body===id)return {body,atTick,position:[...position],rotation:[...rotation]};
    const node=nodes.get(body),offset=turn(motion,at(node).map((v,i)=>v-from[i]));
    return {body,atTick,position:position.map((v,i)=>v+offset[i]),rotation:combine(motion,rotationOf(node))};
  });
}
/** The despawn commands that retire, in one tick, all that the world still holds of the assembly of a body. */
export function despawnAssembly(world,document,id,atTick){
  const assembly=assemblyOf(document,id);
  need(assembly,'no joint holds '+String(id)+': despawnEntities retires it alone');
  need(typeof world?.rigidBodyReference==='function','expected a world');
  const held=assembly.bodies.filter(body=>world.rigidBodyReference(body));
  need(held.length>0,'the world holds nothing of the assembly of '+id);
  return despawnEntities(world,held,atTick);
}

// --- Composition instances at run time --------------------------------------
// A world document is closed when the world is created. What a host can do
// later is give birth to the entities an instance reserved, all in one tick
// or not at all, and retire them the same way.
function instanceTable(document,instances){
  need(document&&typeof document==='object'&&Array.isArray(document.scene?.nodes),'expected a world document');
  need(Array.isArray(instances)&&instances.every(row=>row&&typeof row.name==='string'&&Array.isArray(row.bodies)),'expected the instance records of a composition library');
  const table=new Map(instances.map(row=>[row.name,row]));
  need(table.size===instances.length,'two instance records share a name');
  return table;
}
const pick=(table,names)=>{
  need(Array.isArray(names)&&names.length>0&&new Set(names).size===names.length,'expected distinct instance names');
  return names.map(name=>{
    need(table.has(name),'unknown instance '+String(name));
    return table.get(name);
  });
};

/**
 * Every composition instance, entity by entity, at the world's committed
 * tick: who decides its lifetime, whether the world holds it, and the
 * generation of a dynamic body.
 */
export function describeInstances(document,instances,world){
  const table=instanceTable(document,instances);
  need(Number.isInteger(world?.tick)&&typeof world.pose==='function'&&typeof world.rigidBodyReference==='function','expected a world');
  const bodies=new Map((document.simulation?.bodies??[]).map(body=>[body.id,body]));
  return [...table.values()].map(row=>{
    const entities=[...row.bodies.map(id=>({id,kind:bodies.get(id)?.sensor?'sensor':'body',lifetime:bodies.get(id)?.activation??'authored'})),
      ...(row.actors??[]).map(id=>({id,kind:'actor',lifetime:'authored'}))].map(entity=>{
        const present=world.pose(entity.id)!=null,generation=world.rigidBodyReference(entity.id)?.generation;
        return {...entity,present,...(generation===undefined?{}:{generation})};
      });
    const held=entities.filter(entity=>entity.present).length;
    return {name:row.name,composition:{...row.composition},tick:world.tick,
      state:!entities.length||held===entities.length?'whole':held===0?'absent':'partial',entities};
  });
}

/**
 * The spawn commands that give birth, in one tick, to every reserved entity
 * of the named instances. `offsets[name]` moves a whole instance from its
 * authored place; the parts keep their arrangement.
 */
export function spawnInstances(document,instances,names,atTick,offsets={}){
  const rows=pick(instanceTable(document,instances),names);
  need(Number.isInteger(atTick)&&atTick>=0,'atTick must be a non-negative integer');
  need(offsets&&typeof offsets==='object'&&Object.keys(offsets).every(name=>names.includes(name)),'offset for an instance that is not in the batch');
  const bodies=new Map((document.simulation?.bodies??[]).map(body=>[body.id,body]));
  const nodes=new Map(document.scene.nodes.map(node=>[node.id,node]));
  const spawns=[];
  for(const row of rows){
    const offset=offsets[row.name];
    need(offset===undefined||(Array.isArray(offset)&&offset.length===3&&offset.every(Number.isFinite)),'invalid offset of '+row.name);
    const reserved=row.bodies.filter(id=>bodies.get(id)?.activation!==undefined);
    need(reserved.length>0,'instance '+row.name+' reserved nothing: it is in the world from the first tick');
    for(const body of reserved)spawns.push({body,atTick,
      ...(offset&&bodies.get(body).activation==='host'?{position:(nodes.get(body).position??[0,0,0]).map((v,i)=>v+offset[i])}:{})});
    need(!offset||reserved.every(id=>bodies.get(id).activation==='host'),'instance '+row.name+' holds streamed cells, which are published where they were authored');
  }
  return spawns;
}

/**
 * The despawn commands that retire, in one tick, every entity of the named
 * instances that a host may retire, each bound to the generation the world
 * holds now.
 */
export function despawnInstances(world,document,instances,names,atTick){
  const rows=pick(instanceTable(document,instances),names);
  need(Number.isInteger(atTick)&&atTick>=0,'atTick must be a non-negative integer');
  need(typeof world?.rigidBodyReference==='function','expected a world');
  const despawns=[];
  for(const row of rows){
    const held=row.bodies.map(body=>({body,reference:world.rigidBodyReference(body)})).filter(entry=>entry.reference);
    need(held.length>0,'instance '+row.name+' has no dynamic body in the world');
    for(const {body,reference} of held)despawns.push({body,atTick,generation:reference.generation});
  }
  return despawns;
}
