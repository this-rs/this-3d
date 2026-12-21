import {SCENE_PRIMITIVE_FIELDS} from './scene-primitive-fields.js';

// One renderer-free statement of what each SceneV2 primitive is: its fields,
// defaults, axes, pivot and the collider that is exactly the same solid, if
// any. Renderers, the editor and the world are checked against it; nothing
// here derives a collider from a mesh.
const deepFreeze=value=>{if(value&&typeof value==='object')Object.values(value).forEach(deepFreeze);return Object.freeze(value);};
export const PRIMITIVE_CONTRACT=deepFreeze({
  unit:'metre',
  /** Every primitive is centred on its node origin. */
  pivot:'centre',
  /** Inclusive bounds of every dimension. */
  min:.01,max:100,
  kinds:{
    box:{defaults:{width:1,height:1,depth:1},axes:{width:'x',height:'y',depth:'z'},solid:true,collider:'box'},
    sphere:{defaults:{radius:.5},axes:{radius:'xyz'},solid:true,collider:'sphere'},
    cylinder:{defaults:{radius:.5,height:1},axes:{radius:'xz',height:'y'},solid:true,collider:'cylinder'},
    // halfHeight is the cylindrical part only: the total height is 2·(halfHeight + radius).
    capsule:{defaults:{radius:.5,halfHeight:.5},axes:{radius:'xz',halfHeight:'y'},solid:true,collider:'capsule'},
    // Zero-thickness surfaces: visible from the side their normal points to.
    plane:{defaults:{width:1,depth:1},axes:{width:'x',depth:'z'},normal:[0,1,0],solid:false,collider:null},
    quad:{defaults:{width:1,height:1},axes:{width:'x',height:'y'},normal:[0,0,1],solid:false,collider:null},
    // A shaft along +Y with a head 2.6 radii wide over its last 33%. radius defaults to 0.035 × length.
    arrow:{defaults:{length:1,radius:null},axes:{length:'y',radius:'xz'},solid:false,collider:null},
  },
});
const ARROW_RADIUS=.035, ARROW_HEAD=2.6;
const fail=message=>{throw new TypeError('primitive contract: '+message);};
const dimension=value=>typeof value==='number'&&Number.isFinite(value)&&value>=PRIMITIVE_CONTRACT.min&&value<=PRIMITIVE_CONTRACT.max;

/** The primitive with every default written out; refuses unknown kinds, unknown fields and out-of-range sizes. */
export function resolvePrimitive(primitive){
  if(primitive===null||typeof primitive!=='object'||Array.isArray(primitive))fail('expected a primitive object');
  const entry=Object.hasOwn(PRIMITIVE_CONTRACT.kinds,primitive.kind)?PRIMITIVE_CONTRACT.kinds[primitive.kind]:fail('unsupported kind');
  const names=Object.keys(entry.defaults);
  for(const key of Object.keys(primitive))if(key!=='kind'&&!names.includes(key))fail('unknown field '+key+' for '+primitive.kind);
  const out={kind:primitive.kind};
  for(const name of names){
    const value=primitive[name]??entry.defaults[name]??(primitive.length??entry.defaults.length)*ARROW_RADIUS;
    if(!dimension(value))fail(primitive.kind+'.'+name+' must be within '+PRIMITIVE_CONTRACT.min+'..'+PRIMITIVE_CONTRACT.max);
    out[name]=value;
  }
  return out;
}

/** Half extents of the local axis-aligned bounds; the bounds are symmetric about the node origin. */
export function primitiveHalfExtents(primitive){
  const p=resolvePrimitive(primitive);
  switch(p.kind){
    case 'box': return [p.width/2,p.height/2,p.depth/2];
    case 'sphere': return [p.radius,p.radius,p.radius];
    case 'cylinder': return [p.radius,p.height/2,p.radius];
    case 'capsule': return [p.radius,p.halfHeight+p.radius,p.radius];
    case 'plane': return [p.width/2,0,p.depth/2];
    case 'quad': return [p.width/2,p.height/2,0];
    default: return [p.radius*ARROW_HEAD,p.length/2,p.radius*ARROW_HEAD];
  }
}

const scaleOf=scale=>{
  const s=scale===undefined?[1,1,1]:typeof scale==='number'?[scale,scale,scale]:scale;
  if(!Array.isArray(s)||s.length!==3||!s.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0))fail('scale must be a positive number or [x, y, z]');
  return s;
};
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));

/**
 * The rigid shape that is exactly this primitive under `scale`, or null
 * when none exists: surfaces and arrows have no solid, and a sphere,
 * capsule or cylinder stops being one under a scale that distorts it.
 */
export function primitiveCollider(primitive,scale){
  const p=resolvePrimitive(primitive), [sx,sy,sz]=scaleOf(scale);
  switch(p.kind){
    case 'box': return {kind:'box',halfExtents:[p.width*sx/2,p.height*sy/2,p.depth*sz/2]};
    case 'sphere': return close(sx,sy)&&close(sy,sz)?{kind:'sphere',radius:p.radius*sx}:null;
    case 'cylinder': return close(sx,sz)?{kind:'cylinder',radius:p.radius*sx,halfHeight:p.height*sy/2}:null;
    case 'capsule': return close(sx,sy)&&close(sy,sz)?{kind:'capsule',radius:p.radius*sx,halfHeight:p.halfHeight*sx}:null;
    default: return null;
  }
}

function shapeDifferences(visual,collider){
  if(!visual)return [{field:'kind',visual:null,collider:collider.kind}];
  if(visual.kind!==collider.kind)return [{field:'kind',visual:visual.kind,collider:collider.kind}];
  const rows=[];
  for(const field of Object.keys(visual)){
    if(field==='kind')continue;
    const a=visual[field], b=collider[field];
    if(Array.isArray(a)){
      a.forEach((value,i)=>{if(!Array.isArray(b)||typeof b[i]!=='number'||!close(value,b[i]))rows.push({field:field+'['+i+']',visual:value,collider:Array.isArray(b)?b[i]??null:null});});
    }else if(typeof b!=='number'||!close(a,b))rows.push({field,visual:a,collider:b??null});
  }
  return rows;
}

/**
 * State, for each scene node of a world document, what it is to the
 * simulation: `visual` (no collider), `actor`, `sensor`, `physical` (its
 * collider is exactly the drawn primitive) or `proxy` (a separately declared
 * collider, with the fields that differ). Read-only; validates nothing else.
 */
export function describeNodeRoles(document){
  const nodes=document?.scene?.nodes, simulation=document?.simulation??{};
  if(!Array.isArray(nodes))fail('expected a world document with scene nodes');
  const bodies=new Map((simulation.bodies??[]).map(body=>[body.id,body]));
  const actors=new Set((simulation.actors??[]).map(actor=>actor.id));
  return nodes.map(node=>{
    const source=node.primitive!==undefined?'primitive':node.mesh!==undefined?'mesh':'asset';
    const row={id:node.id,source};
    if(actors.has(node.id))return {...row,role:'actor'};
    const body=bodies.get(node.id);
    if(!body)return {...row,role:'visual'};
    const exact=source==='primitive'?primitiveCollider(node.primitive,node.scale):null;
    const differences=shapeDifferences(exact,body.shape);
    const role=body.sensor===true?'sensor':differences.length?'proxy':'physical';
    return {...row,role,collider:structuredClone(body.shape),exact,...(differences.length?{differences}:{})};
  });
}

// The vocabulary is the one of the shared scene table: fail at load if the
// two ever disagree.
for(const [kind,fields] of Object.entries(SCENE_PRIMITIVE_FIELDS)){
  const mine=Object.keys(PRIMITIVE_CONTRACT.kinds[kind]?.defaults??{});
  if(mine.length!==fields.length||fields.some(name=>!mine.includes(name)))throw new Error('primitive contract out of step with the scene table: '+kind);
}
if(Object.keys(PRIMITIVE_CONTRACT.kinds).length!==Object.keys(SCENE_PRIMITIVE_FIELDS).length)throw new Error('primitive contract out of step with the scene table');
