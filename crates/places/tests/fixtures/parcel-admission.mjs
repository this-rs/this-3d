// Source chart and typed native receipt admission for engine-authored buildings.
// No external GLB decoder, no mutation of the existing city.
import {planWaterfrontParcel} from './waterfront-plan.mjs';
const stable=v=>Array.isArray(v)?v.map(stable):v!==null&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
// JSON's Rust/JS binary64 parsers may round one ulp differently. Admit at
// most four representable adjacent values of noninteger source measurements,
// never integer millimetres, IDs, nonfinite values, or a sign change.
const ulpBuffer=new DataView(new ArrayBuffer(8));
const binary64=v=>{ulpBuffer.setFloat64(0,v,false);return ulpBuffer.getBigUint64(0,false);};
const nearSource=(a,b)=>{
  if(!Number.isFinite(a)||!Number.isFinite(b)||Number.isInteger(a)||Number.isInteger(b)||Math.sign(a)!==Math.sign(b))return false;
  const x=binary64(a),y=binary64(b);
  return (x>y?x-y:y-x)<=4n;
};
const sourceEqual=(a,b)=>{
  if(typeof a==='number'&&typeof b==='number')return a===b||nearSource(a,b);
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sourceEqual(a[k],b[k]));
};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
const fail=s=>{throw new TypeError('Parcel: '+s)};
const mm=v=>vec(v,3)&&v.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=64000);
const overlap=(a,b)=>a.min_mm.every((v,i)=>v<b.max_mm[i]&&b.min_mm[i]<a.max_mm[i]);
const inside=(s,a,b)=>a.every((v,i)=>v<=s.min_mm[i]&&s.max_mm[i]<=b[i]);

export function sourcePlacement(lot,plan,project,base) {
  const actual=planWaterfrontParcel(lot);
  for(const k of ['edition','parcel_id','size_mm','wall_mm','slab_mm','top_ceiling_mm','frame','corners_m','source'])
    if(!(['frame','corners_m','source'].includes(k)?sourceEqual(actual[k],plan[k]):same(actual[k],plan[k])))fail('source differs for '+k);
  // Only furnishings may differ; source openings and elevation are immutable.
  if(plan.levels.length!==actual.levels.length)fail('source level count differs');
  for(const l of actual.levels) {
    const p=plan.levels.find(p=>p.key===l.key);
    if(!p||!same(l.front_apertures,p.front_apertures)||l.elevation_mm!==p.elevation_mm||l.clear_height_mm!==p.clear_height_mm)fail('source level or aperture differs');
  }
  if(!finite(base))fail('invalid world building datum');
  const [w,d]=plan.size_mm.map(n=>n/1000);
  const local=(x,z)=>project(plan.frame.origin_m[0]+x*plan.frame.x[0]+z*plan.frame.z[0],plan.frame.origin_m[1]+x*plan.frame.x[1]+z*plan.frame.z[1]);
  const out=p=>[p.x,p.z];
  const a=out(local(0,0)),b=out(local(w,0)),c=out(local(0,d));
  if(![a,b,c].every(p=>vec(p,2)))fail('nonfinite projection');
  const x=b.map((v,i)=>(v-a[i])/w),z=c.map((v,i)=>(v-a[i])/d);
  const norm=v=>Math.hypot(...v), dot=x[0]*z[0]+x[1]*z[1];
  if(Math.abs(norm(x)-1)*w>.001||Math.abs(norm(z)-1)*d>.001||Math.abs(dot)*Math.max(w,d)>.001)fail('projected source not a metric local chart');
  // Orthonormalize once; both render and collision must use the same matrix.
  const xx=x.map(v=>v/norm(x)),hand=Math.sign(x[0]*z[1]-x[1]*z[0]);
  if(!hand)fail('degenerate local basis');
  const zz=[-xx[1]*hand,xx[0]*hand];
  const point=(u,y,v)=>[a[0]+u*xx[0]+v*zz[0],base+y,a[1]+u*xx[1]+v*zz[1]];
  let maxError=0;
  for(let i=0;i<=4;i++)for(let j=0;j<=4;j++){
    const u=w*i/4,v=d*j/4,p=point(u,0,v),q=local(u,v);
    maxError=Math.max(maxError,Math.hypot(p[0]-q.x,p[2]-q.z));
  }
  for(const [i,[u,v]] of [[0,0],[w,0],[w,d],[0,d]].entries()){
    const p=point(u,0,v),q=project(...plan.corners_m[i]);
    maxError=Math.max(maxError,Math.hypot(p[0]-q.x,p[2]-q.z));
  }
  if(!finite(maxError)||maxError>.001)fail('source/projected corner mismatch greater than 1 mm');
  return Object.freeze({id:plan.parcel_id, point, rows:Object.freeze([xx[0],0,zz[0],a[0],0,1,0,base,xx[1],0,zz[1],a[1]]),handedness:hand,maxError});
}

// Receipt is not permission to bypass GLB format/size/texture gates.
// Validates semantic identity/collision topology, not texture decoding.
export function admitParcelReceipt(lot,plan,receipt,project,base){
  const placement=sourcePlacement(lot,plan,project,base);
  if(receipt?.edition!=='parcel-asset/1'||receipt.provenance!=='this-3d-places/measured-compile'||receipt.parcel_id!==plan.parcel_id||
      !same(receipt.size_mm,plan.size_mm)||receipt.wall_mm!==plan.wall_mm||
      receipt.levels?.length!==plan.levels.length)fail('wrong native receipt identity');
  if(!vec(receipt.frame?.origin_m,2)||!vec(receipt.frame?.x,2)||!vec(receipt.frame?.z,2)||
    ['origin_m','x','z'].some(k=>receipt.frame[k].some((v,i)=>Math.abs(v-plan.frame[k][i])>1e-8)))fail('receipt chart mismatch');
  const allIds=new Set(), colliders=[], entrances=[];
  const [w,d]=plan.size_mm,t=plan.wall_mm;
  const topKey=plan.levels.reduce((a,b)=>a.elevation_mm>b.elevation_mm?a:b).key;
  for(const l of plan.levels){
    const r=receipt.levels.find(r=>r.key===l.key),roomId=new TextEncoder().encode(plan.parcel_id).length+':'+plan.parcel_id+'/l'+l.key+'/room/0';
    if(!r||r.room_id!==roomId||r.elevation_mm!==l.elevation_mm||r.clear_height_mm!==l.clear_height_mm||!Array.isArray(r.solids)||!r.solids.length||
      !Array.isArray(r.apertures)||r.apertures.length!==l.front_apertures.length||!Number.isSafeInteger(r.native_glb_bytes)||r.native_glb_bytes<20)fail('wrong level receipt');
    const nodes=new Set(),byObject=new Map();
    for(const s of r.solids){
      if(typeof s.object_id!=='string'||!s.object_id.startsWith(roomId+'/')||!mm(s.min_mm)||!mm(s.max_mm)||s.min_mm.some((n,i)=>n>=s.max_mm[i])||
        s.solid_id!==s.object_id+'/solid/'+[...s.min_mm,...s.max_mm].join('/')||allIds.has(s.solid_id)||
        !Number.isSafeInteger(s.node)||s.node<0||nodes.has(s.node))fail('unmatched native solid');
      nodes.add(s.node);allIds.add(s.solid_id);
      const group=byObject.get(s.object_id)??[];group.push(s);byObject.set(s.object_id,group);
    }
    const box=(suffix,lo,hi)=>{
      const a=byObject.get(roomId+'/'+suffix);
      if(!a||a.length!==1||!same(a[0].min_mm,lo)||!same(a[0].max_mm,hi))fail('wrong required solid '+suffix);
    };
    const h=l.clear_height_mm;
    box('slab',[0,-plan.slab_mm,0],[w,0,d]);
    box('front-left',[0,0,0],[t,h,t]);box('front-right',[w-t,0,0],[w,h,t]);
    box('back-left',[0,0,d-t],[t,h,d]);box('back-right',[w-t,0,d-t],[w,h,d]);
    box('back',[t,0,d-t],[w-t,h,d]);box('left',[0,0,t],[t,h,d-t]);box('right',[w-t,0,t],[w,h,d-t]);
    if(l.key===topKey&&plan.top_ceiling_mm)box('ceiling',[0,h,0],[w,h+plan.top_ceiling_mm,d]);
    const front=byObject.get(roomId+'/front')??[];
    let volume=0;
    for(const s of front){
      if(!inside(s,[t,0,0],[w-t,h,t]))fail('front outside envelope');
      volume+=(s.max_mm[0]-s.min_mm[0])*(s.max_mm[1]-s.min_mm[1])*(s.max_mm[2]-s.min_mm[2]);
    }
    let missing=0;
    for(const a of l.front_apertures){
      const other=r.apertures.find(v=>v.source_id===a.source_id);
      if(!other||other.id!==roomId+'/a/'+a.source_id||other.kind!==a.kind||!same(other.along_mm,a.along_mm)||!same(other.y_mm,a.y_mm))fail('wrong accepted aperture');
      const aperture={min_mm:[a.along_mm[0],a.y_mm[0],0],max_mm:[a.along_mm[1],a.y_mm[1],t]};
      if(r.solids.some(s=>overlap(s,aperture)))fail('blocked source aperture');
      missing+=(a.along_mm[1]-a.along_mm[0])*(a.y_mm[1]-a.y_mm[0])*t;
      if(a.kind==='door')entrances.push(Object.freeze({id:other.id,key:l.key,along_mm:Object.freeze([...a.along_mm]),y_mm:Object.freeze([...a.y_mm]),threshold:'unqualified'}));
    }
    if(volume+missing!==(w-2*t)*h*t)fail('front shell has missing material');
    const known=new Set(['slab','front-left','front-right','back-left','back-right','left','right','back','front'].map(k=>roomId+'/'+k));
    if(l.key===topKey&&plan.top_ceiling_mm)known.add(roomId+'/ceiling');
    for(const f of l.fixtures){box('f/'+f.source_id,f.min_mm,f.max_mm);known.add(roomId+'/f/'+f.source_id);}
    if([...byObject.keys()].some(k=>!known.has(k)))fail('unexpected native object');
    for(const [i,s] of r.solids.entries()){
      if(r.solids.slice(0,i).some(b=>overlap(s,b)))fail('overlapping native solids');
      const pos=s.min_mm.map((v,j)=>(v+s.max_mm[j])/2000),half=s.min_mm.map((v,j)=>(s.max_mm[j]-v)/2000);
      colliders.push(Object.freeze({id:s.solid_id,objectId:s.object_id,level:l.key,node:s.node,
        center:Object.freeze(placement.point(pos[0],pos[1]+l.elevation_mm/1000,pos[2])),
        half:Object.freeze(half),rows:placement.rows,handedness:placement.handedness}));
    }
  }
  return Object.freeze({placement,colliders:Object.freeze(colliders),entrances:Object.freeze(entrances),physicalThresholds:false,upperAccess:false});
}

// The current producer deliberately qualifies neither external threshold nor
// inter-storey flight. Therefore no parcel may be activated from this receipt
// alone. Keep the existing visual shell and original obstacle set together.
// Future host qualification must return a single replacement package (not
// independently remove discs, append PBR pieces, or mutate live collision).
export function retainUntilQualified(previous, admission){
  if(!admission?.physicalThresholds || !admission?.upperAccess)return previous;
  throw new TypeError('Parcel: live render/physical transaction not yet qualified');
}
