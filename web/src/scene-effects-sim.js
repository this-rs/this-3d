// Pure, stateless and deterministic effect simulation (no Three, no DOM).
// A particle is a closed-form function of (seed, slot, time): the same seed
// and time always give the same state, whatever the frame rate or call order.
const U32=4294967296;
/** 32-bit integer hash (lowbias32 variant) of up to three uint32 inputs. */
export function hash32(a,b=0,c=0){
  let h=(Math.imul(a>>>0,0x9e3779b1)^Math.imul(b>>>0,0x85ebca6b)^Math.imul(c>>>0,0xc2b2ae35))>>>0;
  h^=h>>>16;h=Math.imul(h,0x7feb352d)>>>0;h^=h>>>15;h=Math.imul(h,0x846ca68b)>>>0;h^=h>>>16;
  return h>>>0;
}
/** Uniform float in [0,1) for (seed, slot-generation, channel). */
export const rand=(seed,k,channel)=>hash32(seed,k,channel)/U32;
const hex=v=>{
  if(Array.isArray(v))return [v[0],v[1],v[2]];
  let s=v.replace('#','');if(s.length===3)s=[...s].map(c=>c+c).join('');
  return [0,2,4].map(i=>parseInt(s.slice(i,i+2),16)/255);
};
export const parseColor=hex;
/** Samples an evenly spaced curve of numbers at u in [0,1]. */
export function sampleCurve(c,u){
  const x=Math.min(1,Math.max(0,u))*(c.length-1),i=Math.min(c.length-2,Math.floor(x)),f=x-i;
  return c[i]+(c[i+1]-c[i])*f;
}
export function sampleColorCurve(c,u,out){
  const x=Math.min(1,Math.max(0,u))*(c.length-1),i=Math.min(c.length-2,Math.floor(x)),f=x-i;
  for(let k=0;k<3;k++)out[k]=c[i][k]+(c[i+1][k]-c[i][k])*f;
  return out;
}
export function particleDefaults(spec){
  return {position:[0,0,0],emitter:'point',extent:[1,1,1],radius:1,angle:25,direction:[0,1,0],
    speed:[1,1],gravity:[0,0,0],sizeOverLife:[0.1,0.1],alphaOverLife:[1,0],
    colorOverLife:[[1,1,1],[1,1,1]],sprite:'disc',blend:'normal',seed:0,...spec};
}
export function normalizeParticles(spec){
  const s=particleDefaults(spec);
  s.colorOverLife=s.colorOverLife.map(hex);
  const d=s.direction,l=Math.hypot(...d);s.direction=d.map(x=>x/l);
  s.count=Math.ceil(s.rate*s.lifetime);
  return s;
}
// Orthonormal basis (u,v) perpendicular to unit n.
function basis(n){
  const a=Math.abs(n[1])<.9?[0,1,0]:[1,0,0];
  let u=[a[1]*n[2]-a[2]*n[1],a[2]*n[0]-a[0]*n[2],a[0]*n[1]-a[1]*n[0]];
  const l=Math.hypot(...u);u=u.map(x=>x/l);
  return [u,[n[1]*u[2]-n[2]*u[1],n[2]*u[0]-n[0]*u[2],n[0]*u[1]-n[1]*u[0]]];
}
/**
 * State of slot `j` at time `t` (seconds, local to the emitter).
 * Returns false when the slot is empty; otherwise fills `out`
 * ({x,y,z,age,life,k}) with the particle born at k/rate.
 */
export function particleAt(s,j,t,out){
  const n=Math.floor(t*s.rate+1e-9);
  if(t<0||n<j)return false;
  const k=j+s.count*Math.floor((n-j)/s.count),age=t-k/s.rate;
  if(age<0||age>=s.lifetime)return false;
  const r=c=>rand(s.seed,k,c);
  let px=0,py=0,pz=0;
  const dir=s.direction;let vx=dir[0],vy=dir[1],vz=dir[2];
  if(s.emitter==='box'){
    px=(r(1)*2-1)*s.extent[0];py=(r(2)*2-1)*s.extent[1];pz=(r(3)*2-1)*s.extent[2];
  }else if(s.emitter==='sphere'){
    const z=r(1)*2-1,a=r(2)*Math.PI*2,q=Math.sqrt(1-z*z),rad=s.radius*Math.cbrt(r(3));
    px=rad*q*Math.cos(a);py=rad*z;pz=rad*q*Math.sin(a);
    const m=Math.hypot(px,py,pz)||1;vx=px/m;vy=py/m;vz=pz/m;
  }else if(s.emitter==='cone'){
    const [u,v]=basis(dir),theta=Math.acos(1-r(1)*(1-Math.cos(s.angle*Math.PI/180))),a=r(2)*Math.PI*2;
    const st=Math.sin(theta),ct=Math.cos(theta),ca=Math.cos(a),sa=Math.sin(a);
    vx=dir[0]*ct+st*(u[0]*ca+v[0]*sa);vy=dir[1]*ct+st*(u[1]*ca+v[1]*sa);vz=dir[2]*ct+st*(u[2]*ca+v[2]*sa);
  }
  const sp=s.speed[0]+(s.speed[1]-s.speed[0])*r(4),g=s.gravity,h=.5*age*age;
  out.x=s.position[0]+px+vx*sp*age+g[0]*h;
  out.y=s.position[1]+py+vy*sp*age+g[1]*h;
  out.z=s.position[2]+pz+vz*sp*age+g[2]*h;
  out.age=age;out.life=age/s.lifetime;out.k=k;out.phase=r(5);
  return true;
}
/** Fills Float32 buffers for all slots; returns the number of live particles (packed first). */
export function fillParticles(s,t,pos,col,size){
  const o={},c=[0,0,0];let live=0;
  for(let j=0;j<s.count;j++){
    if(!particleAt(s,j,t,o))continue;
    pos[3*live]=o.x;pos[3*live+1]=o.y;pos[3*live+2]=o.z;
    sampleColorCurve(s.colorOverLife,o.life,c);
    const a=sampleCurve(s.alphaOverLife,o.life);
    col[4*live]=c[0];col[4*live+1]=c[1];col[4*live+2]=c[2];col[4*live+3]=a;
    size[live]=sampleCurve(s.sizeOverLife,o.life);
    live++;
  }
  return live;
}
/**
 * Share one particle budget between emitters. In priority order (highest
 * first, then by identifier) each emitter is granted what it asks for until
 * the budget runs out; a granted emitter emits at a rate reduced to its
 * share, so at no time are more than `maxParticles` alive in total. The
 * returned simulations are as stateless as their sources: a time alone gives
 * the state, before or after a restore.
 */
export function allocateParticleQuota(emitters,{maxParticles}={}){
  if(!Number.isInteger(maxParticles)||maxParticles<0||maxParticles>1_000_000)throw new RangeError('maxParticles');
  if(!Array.isArray(emitters)||emitters.length>1024)throw new RangeError('At most 1024 emitters');
  const seen=new Set();
  const rows=emitters.map((emitter,index)=>{
    if(emitter===null||typeof emitter!=='object'||typeof emitter.id!=='string'||!emitter.id||seen.has(emitter.id))throw new TypeError('Emitter needs a unique identifier');
    seen.add(emitter.id);
    const {id,sim,priority=0}=emitter;
    if(sim===null||typeof sim!=='object'||!Number.isInteger(sim.count)||sim.count<0||!(sim.lifetime>0)||!(sim.rate>=0))throw new TypeError(id+': a normalized particle simulation');
    if(typeof priority!=='number'||!Number.isFinite(priority))throw new TypeError(id+': priority');
    return {id,sim,priority,index,requested:sim.count,granted:0};
  });
  let left=maxParticles;
  for(const row of [...rows].sort((a,b)=>b.priority-a.priority||(a.id<b.id?-1:a.id>b.id?1:0))){
    row.granted=Math.min(row.requested,left);
    left-=row.granted;
  }
  return rows.map(({id,sim,requested,granted})=>({id,requested,granted,
    sim:granted===requested?sim:{...sim,rate:granted/sim.lifetime,count:granted}}));
}
/** Ring-buffer of world positions for a ribbon; sample() is deterministic in the pushed history. */
export class TrailHistory{
  constructor(segments,duration){this.segments=segments;this.duration=duration;this.points=[];}
  push(t,x,y,z){
    const p=this.points,last=p[p.length-1];
    if(last&&t<last.t)p.length=0;
    if(last&&t===last.t){last.x=x;last.y=y;last.z=z;}else p.push({t,x,y,z});
    while(p.length&&t-p[0].t>this.duration)p.shift();
    while(p.length>this.segments)p.shift();
  }
}
