// Comparison of declared native-portable trace fields, not physics checkpoints.
const MISSING=Symbol('missing');
const FORMAT='this-3d.native-conformance/1';
const MAX_FRAMES=3600,MAX_POSES=4096,MAX_NESTED=4096,MAX_DEPTH=12;
const portable=Object.freeze({otherPosition:2e-5,ballPosition:.01,orientation:2e-4,despawnPosition:2e-5});
const exact=Object.freeze({otherPosition:0,ballPosition:0,orientation:0,despawnPosition:0});
function shown(value){
  if(value===MISSING)return {missing:true};
  if(value===undefined)return {undefined:true};
  if(typeof value==='number'&&!Number.isFinite(value))return String(value);
  if(Array.isArray(value))return {type:'array',length:value.length};
  if(value&&typeof value==='object')return {type:'object'};
  return typeof value==='string'?value.slice(0,160):value;
}
const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k)?x[k]:MISSING;
const label=x=>typeof x==='string'?x.slice(0,160):null;
const field=(p,k)=>/^[$\w]+$/u.test(k)?p+'.'+k:p+'['+JSON.stringify(k)+']';
const failure=(path,kind,a,b,extra)=>({path,kind,expected:shown(a),actual:shown(b),...extra});

function firstExact(a,b,path,budget,depth=0){
  if(--budget.remaining<0||depth>MAX_DEPTH)return failure(path,'budget',a,b);
  if(Object.is(a,b))return null;
  if(Array.isArray(a)&&Array.isArray(b)){
    if(a.length!==b.length)return failure(path+'.length','exact',a.length,b.length);
    if(a.length>budget.remaining)return failure(path,'budget',a,b);
    for(let i=0;i<a.length;i++){
      const d=firstExact(a[i],b[i],path+'['+i+']',budget,depth+1);
      if(d)return d;
    }
    return null;
  }
  if(isObject(a)&&isObject(b)){
    const keys=new Set([...Object.keys(a),...Object.keys(b)]);
    if(keys.size>budget.remaining)return failure(path,'budget',a,b);
    for(const k of [...keys].sort()){
      if(k.length>160)return failure(path,'budget',a,b);
      const d=firstExact(own(a,k),own(b,k),field(path,k),budget,depth+1);
      if(d)return d;
    }
    return null;
  }
  return failure(path,'exact',a,b);
}

function vector(a,b,n,tolerance,path,signEquivalent=false){
  if(![a,b].every(v=>Array.isArray(v)&&v.length===n))return failure(path,'shape',a,b);
  for(let i=0;i<n;i++)if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))
    return failure(path+'['+i+']','non-finite',a[i],b[i]);
  if(tolerance===0){
    for(let i=0;i<n;i++)if(a[i]!==b[i])return failure(path+'['+i+']','exact',a[i],b[i]);
    return null;
  }
  let sign=1;
  let error=Math.hypot(...a.map((x,i)=>x-b[i]));
  if(signEquivalent){
    const inverse=Math.hypot(...a.map((x,i)=>x+b[i]));
    if(inverse<error){error=inverse;sign=-1;}
  }
  if(error<=tolerance)return null;
  let axis=0;
  for(let i=1;i<n;i++)if(Math.abs(a[i]-sign*b[i])>Math.abs(a[axis]-sign*b[axis]))axis=i;
  return failure(path+'['+axis+']','tolerance',a[axis],b[axis],
    {vectorPath:path,error:shown(error),tolerance,candidateSign:sign});
}

export function firstNativeDifference(expected,actual,context){
  const {fixture,reference,candidate,mode='portable',sceneIds=[]}=context;
  if(mode!=='portable'&&mode!=='same-runtime')throw new Error('unknown comparison mode');
  const limits=mode==='portable'?portable:exact;
  const report=(d,tick=null,entity=null)=>d&&{fixture:label(fixture),reference:label(reference),
    candidate:label(candidate),tick,entity:label(entity),...d};
  const check=(a,b,path)=>firstExact(a,b,path,{remaining:MAX_NESTED});
  if(!isObject(expected)||!isObject(actual))return report(failure('$','shape',expected,actual));
  let d=check(expected.format,actual.format,'format');
  if(!d&&expected.format!==FORMAT)d=failure('format','unsupported',FORMAT,expected.format);
  if(d)return report(d);
  const a=expected.frames,b=actual.frames;
  if(![a,b].every(Array.isArray))return report(failure('frames','shape',a,b));
  if(a.length!==b.length)return report(failure('frames.length','exact',a.length,b.length));
  if(a.length>MAX_FRAMES)return report(failure('frames','budget',a,b));
  for(let i=0;i<a.length;i++){
    const x=a[i],y=b[i],p='frames['+i+']',tick=Number.isSafeInteger(x?.tick)?x.tick:null;
    if(!isObject(x)||!isObject(y))return report(failure(p,'shape',x,y),tick);
    d=check(x.tick,y.tick,p+'.tick')||check(x.sensorEvents,y.sensorEvents,p+'.sensorEvents');
    if(d)return report(d,tick);
    if(![x.poses,y.poses].every(Array.isArray))return report(failure(p+'.poses','shape',x.poses,y.poses),tick);
    if(x.poses.length!==y.poses.length)return report(failure(p+'.poses.length','exact',x.poses.length,y.poses.length),tick);
    if(x.poses.length>MAX_POSES)return report(failure(p+'.poses','budget',x.poses,y.poses),tick);
    for(let j=0;j<x.poses.length;j++){
      const pose=x.poses[j],q=y.poses[j],at=p+'.poses['+j+']',entity=sceneIds[j]??pose?.id??null;
      if(pose===null&&q===null)continue;
      if(!isObject(pose)||!isObject(q))return report(failure(at,'shape',pose,q),tick,entity);
      d=check(pose.id,q.id,at+'.id')||
        vector(pose.position,q.position,3,pose.id==='ball'?limits.ballPosition:limits.otherPosition,at+'.position')||
        vector(pose.rotation,q.rotation,4,limits.orientation,at+'.rotation',mode==='portable');
      if(d)return report(d,tick,entity);
    }
    if(![x.despawned,y.despawned].every(Array.isArray))
      return report(failure(p+'.despawned','shape',x.despawned,y.despawned),tick);
    if(x.despawned.length!==y.despawned.length)
      return report(failure(p+'.despawned.length','exact',x.despawned.length,y.despawned.length),tick);
    if(x.despawned.length>MAX_POSES)return report(failure(p+'.despawned','budget',x.despawned,y.despawned),tick);
    for(let j=0;j<x.despawned.length;j++){
      const ev=x.despawned[j],eq=y.despawned[j],at=p+'.despawned['+j+']',entity=ev?.id??null;
      if(!isObject(ev)||!isObject(eq))return report(failure(at,'shape',ev,eq),tick,entity);
      for(const k of ['id','tick','reason']){
        d=check(ev[k],eq[k],at+'.'+k);
        if(d)return report(d,tick,entity);
      }
    }
    for(let j=0;j<x.despawned.length;j++){
      const ev=x.despawned[j],eq=y.despawned[j],at=p+'.despawned['+j+'].position';
      d=vector(ev.position,eq.position,3,limits.despawnPosition,at);
      if(d)return report(d,tick,ev.id);
    }
  }
  return null;
}
