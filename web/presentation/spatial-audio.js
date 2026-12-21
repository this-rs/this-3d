/** Pure presentation sampler. No browser APIs, mixer, clip playback, or world access. */
const MAX_SOURCES=64;
const MAX_METRES=1_000_000;
const MIN_RANGE_METRES=.001;
const idPattern=/^[A-Za-z0-9._:-]{1,64}$/;

function bounded(n,min,max,name){
  if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw new RangeError(name);
  return n;
}
function vec(v,name){
  if(!Array.isArray(v)||v.length!==3)throw new TypeError(name);
  return [0,1,2].map(i=>bounded(v[i],-MAX_METRES,MAX_METRES,name));
}
function boolean(v,defaultValue,name){
  if(v===undefined)return defaultValue;
  if(typeof v!=='boolean')throw new TypeError(name);
  return v;
}
function unit(v,name){
  const n=Math.hypot(...v);
  if(n<1e-8)throw new RangeError(name);
  return v.map(d=>d/n);
}
function cross([x,y,z],[a,b,c]){return [y*c-z*b,z*a-x*c,x*b-y*a];}
function dot([x,y,z],[a,b,c]){return x*a+y*b+z*c;}

/**
 * Amplitude factor of a directed source towards the listener: 1 inside the
 * inner cone, `outerGain` outside the outer one, linear in the angle between.
 * Undefined for a source that declares no cone.
 */
function cone(source,delta,d){
  if(source.cone===undefined){
    if(source.forward!==undefined)vec(source.forward,'source.forward');
    return undefined;
  }
  const c=source.cone;
  if(!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).some(key=>!['innerDegrees','outerDegrees','outerGain'].includes(key)))throw new TypeError('source.cone');
  const inner=bounded(c.innerDegrees,0,360,'source.cone.innerDegrees'), outer=bounded(c.outerDegrees,inner,360,'source.cone.outerDegrees');
  const floor=bounded(c.outerGain===undefined?0:c.outerGain,0,1,'source.cone.outerGain');
  const forward=unit(vec(source.forward,'source.forward'),'source.forward');
  if(!d)return 1;
  // Angle between where the source points and where the listener is, seen from the source.
  const angle=Math.acos(Math.max(-1,Math.min(1,-dot(delta,forward)/d)))*180/Math.PI;
  if(angle<=inner/2)return 1;
  if(angle>=outer/2)return floor;
  return 1+(floor-1)*(angle-inner/2)/(outer/2-inner/2);
}

/**
 * Sample a pose snapshot using metres and linear amplitude gain. Listener-relative
 * pan is the direction projected onto the listener's right, not an angle in world
 * coordinates. The host chooses how and whether to apply the returned gains.
 */
export function sampleSpatialAudio(listener,sources,{outputAvailable=true,maxVoices=MAX_SOURCES}={}){
  if(!listener||typeof listener!=='object')throw new TypeError('listener');
  const at=vec(listener.position,'listener.position');
  const forward=unit(vec(listener.forward,'listener.forward'),'listener.forward');
  const up=unit(vec(listener.up,'listener.up'),'listener.up');
  const right=unit(cross(forward,up),'listener axes are parallel');
  boolean(outputAvailable,true,'outputAvailable');
  if(!Number.isInteger(maxVoices)||maxVoices<0||maxVoices>MAX_SOURCES)throw new RangeError('maxVoices');
  if(!Array.isArray(sources)||sources.length>MAX_SOURCES)throw new RangeError('sources');
  const seen=new Set(), candidates=[];
  const samples=Array.from(sources,s=>{
    if(!s||typeof s!=='object'||typeof s.id!=='string'||!idPattern.test(s.id)||seen.has(s.id))throw new TypeError('unique source id');
    const {id}=s;seen.add(id);
    const p=vec(s.position,'source.position');
    const delta=p.map((v,i)=>v-at[i]);
    const d=Math.hypot(...delta);
    const amplitude=bounded(s.gain===undefined?1:s.gain,0,1,'source.gain');
    const ref=bounded(s.referenceDistance===undefined?1:s.referenceDistance,MIN_RANGE_METRES,MAX_METRES,'source.referenceDistance');
    const end=bounded(s.maxDistance===undefined?MAX_METRES:s.maxDistance,ref,MAX_METRES,'source.maxDistance');
    const muted=boolean(s.muted,false,'source.muted'), connected=boolean(s.connected,true,'source.connected');
    const pan=d ? Math.max(-1,Math.min(1,dot(delta,right)/d))||0 : 0;
    const directivity=cone(s,delta,d);
    const gain=amplitude*ref/Math.max(ref,d)*(directivity??1);
    const status=!connected?'disconnected':muted||gain===0?'muted':!outputAvailable?'unavailable':d>=end?'out-of-range':'active';
    const sample={id,distanceMetres:d,pan,gain:0,left:0,right:0,status,...(directivity===undefined?{}:{directivity})};
    if(status==='active')candidates.push({id,gain,sample});
    return sample;
  });
  // Rank by the actually attenuated amplitude. ES code-unit ordering provides
  // a stable, locale-independent tie break even if the host reorders its inputs.
  candidates.sort((a,b)=>b.gain-a.gain||(a.id<b.id?-1:a.id>b.id?1:0));
  for(let i=0;i<candidates.length;i++){
    const {gain,sample}=candidates[i];
    if(i>=maxVoices){sample.status='voice-limit';continue;}
    sample.gain=gain;
    sample.left=gain*Math.sqrt((1-sample.pan)/2);
    sample.right=gain*Math.sqrt((1+sample.pan)/2);
  }
  return samples;
}
