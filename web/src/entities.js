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
 * born yet, or retired) is listed in `absent` with none of its parts.
 */
export function resolveNodePoses(document,world){
  need(document&&typeof document==='object'&&Array.isArray(document.scene?.nodes),'expected a world document');
  need(Number.isInteger(world?.tick)&&typeof world.pose==='function','expected a world');
  const simulated=new Set([...(document.simulation?.bodies??[]),...(document.simulation?.actors??[])].map(entry=>entry.id));
  const {ordered}=hierarchy(document.scene);
  const placed=new Map(),nodes=[],absent=[];
  for(const {node,root,parent} of ordered){
    let position=[...(node.position??[0,0,0])],rotation=rotationOf(node);
    const scale=scaleOf(node);
    if(parent===undefined){
      if(simulated.has(node.id)){
        const pose=world.pose(node.id);
        if(!pose){absent.push(node.id);continue;}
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
    nodes.push({id:node.id,entity:root.id,position,rotation,matrix:placed.get(node.id).matrix});
  }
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
