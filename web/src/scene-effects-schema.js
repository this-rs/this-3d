// Validation of the optional root `effects` list of a scene v2 document.
// The Rust twin lives in crates/optics/src/effects.rs; both are exercised by
// crates/optics/tests/fixtures/effects-cases.json. Keep the two tables aligned.
import {placed} from './document-place.js';

export const MAX_EFFECTS=64;
export const MAX_PARTICLES_PER_EFFECT=20000;
export const MAX_PARTICLES_TOTAL=100000;
const ID=/^[a-z0-9]+([-.][a-z0-9]+)*$/;
const COLOR=/^#?(?:[a-f0-9]{3}|[a-f0-9]{6})$/i;
const num=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;
const vec=(v,n,lo,hi)=>Array.isArray(v)&&v.length===n&&v.every(x=>num(x,lo,hi));
const color=v=>(typeof v==='string'&&COLOR.test(v))||vec(v,3,0,1);
const N=(lo,hi)=>v=>num(v,lo,hi);
const I=(lo,hi)=>v=>Number.isInteger(v)&&num(v,lo,hi);
const V3=(lo,hi)=>v=>vec(v,3,lo,hi);
const V2=(lo,hi)=>v=>vec(v,2,lo,hi);
const E=(...o)=>v=>o.includes(v);
const S=max=>v=>typeof v==='string'&&v.trim().length>0&&[...v].length<=max;
const curve=(lo,hi)=>v=>Array.isArray(v)&&v.length>=2&&v.length<=8&&v.every(x=>num(x,lo,hi));
const colorCurve=v=>Array.isArray(v)&&v.length>=2&&v.length<=8&&v.every(color);
const bool=v=>typeof v==='boolean';
const POS=V3(-1000,1000);
const BLEND=E('additive','normal');
const PATTERN=E('ring','cross','splat','soft');
const ICON=E('disc','star','ring','cross','arrow');
export const EFFECT_FIELDS={
  particles:{position:POS,emitter:E('point','box','sphere','cone'),extent:V3(0,100),radius:N(0,100),angle:N(0,90),
    direction:V3(-1,1),rate:N(0.1,20000),lifetime:N(0.05,60),speed:V2(0,100),gravity:V3(-100,100),
    sizeOverLife:curve(0,100),alphaOverLife:curve(0,1),colorOverLife:colorCurve,
    sprite:E('disc','star','smoke'),blend:BLEND,priority:N(-1000,1000)},
  decals:{position:POS,normal:V3(-1,1),size:V2(0.01,100),rotation:N(-360,360),pattern:PATTERN,
    color:color,opacity:N(0,1),blend:BLEND},
  trails:{segments:I(2,256),duration:N(0.05,30),width:N(0.001,10),color:color,opacity:N(0,1),blend:BLEND},
  billboards:{position:POS,text:S(64),icon:ICON,size:N(0.01,100),color:color,opacity:N(0,1),blend:BLEND},
  water:{position:POS,size:V2(0.1,1000),segments:I(1,256),waveHeight:N(0,10),waveLength:N(0.1,100),
    waveSpeed:N(0,20),windDirection:N(-360,360),color:color,absorptionColor:color,depth:N(0.01,100),
    opacity:N(0,1),foam:N(0,1),skyColor:color,horizonColor:color},
  volume:{position:POS,size:V3(0.01,1000),density:N(0,10),color:color,noise:N(0,1),shafts:N(0,1),
    lightDirection:V3(-1000,1000)},
  glow:{color:color,intensity:N(0,16),power:N(0.5,8),scale:N(1,2)},
};
/** What any of them may have besides, and what all of them share. */
export const EFFECT_COMMON=Object.freeze(['id','kind','enabled','attach','seed']), EFFECT_LIMITS=Object.freeze(['maxParticles']);
const fail=(p,d)=>{throw new TypeError(p+': '+d)};
const req=(ok,p,d)=>{if(!ok)fail(p,d)};
export function particleBudget(e){return Math.ceil(e.rate*e.lifetime)}
const REQUIRED={particles:['rate','lifetime'],trails:['attach'],glow:['attach'],water:[],volume:[],decals:['size'],billboards:[]};
function validateEffect(e,i,nodeIds){
  const p='effects['+i+']';
  req(e!==null&&typeof e==='object'&&!Array.isArray(e),p,'expected object');
  const fields=EFFECT_FIELDS[e.kind];
  req(typeof e.kind==='string'&&Object.hasOwn(EFFECT_FIELDS,e.kind),p+'.kind','unsupported effect kind');
  for(const k of Object.keys(e))req(EFFECT_COMMON.includes(k)||Object.hasOwn(fields,k),p+'.'+k,'unsupported field');
  req(typeof e.id==='string'&&e.id.length<=64&&ID.test(e.id),p+'.id','invalid id');
  if(e.enabled!==undefined)req(bool(e.enabled),p+'.enabled','invalid value');
  if(e.seed!==undefined)req(Number.isInteger(e.seed)&&num(e.seed,0,4294967295),p+'.seed','expected uint32');
  if(e.attach!==undefined)req(typeof e.attach==='string'&&nodeIds.has(e.attach),p+'.attach','unknown node');
  for(const k of REQUIRED[e.kind])req(e[k]!==undefined,p+'.'+k,'required');
  for(const [k,check] of Object.entries(fields))if(e[k]!==undefined)req(check(e[k]),p+'.'+k,'invalid value');
  if(e.kind==='particles'){
    req(particleBudget(e)<=MAX_PARTICLES_PER_EFFECT,p,'particle budget exceeded (rate*lifetime > '+MAX_PARTICLES_PER_EFFECT+')');
    if(e.speed)req(e.speed[0]<=e.speed[1],p+'.speed','expected [min,max]');
    if(e.direction)req(Math.hypot(...e.direction)>0,p+'.direction','expected nonzero direction');
  }
  if(e.kind==='decals'&&e.normal)req(Math.hypot(...e.normal)>0,p+'.normal','expected nonzero normal');
  if(e.kind==='billboards')req((e.text===undefined)!==(e.icon===undefined),p,'expected exactly one of text or icon');
}
/** Validates `scene.effects` and `scene.effectLimits`; `nodeIds` is the set of node IDs of the document. */
export function validateSceneEffects(effects,nodeIds,limits){
  if(limits!==undefined){
    req(limits!==null&&typeof limits==='object'&&!Array.isArray(limits),'effectLimits','expected object');
    for(const k of Object.keys(limits))req(EFFECT_LIMITS.includes(k),'effectLimits.'+k,'unsupported field');
    req(I(0,MAX_PARTICLES_TOTAL)(limits.maxParticles),'effectLimits.maxParticles','expected an integer up to '+MAX_PARTICLES_TOTAL);
  }
  if(effects===undefined)return;
  req(Array.isArray(effects)&&effects.length<=MAX_EFFECTS,'effects','expected at most '+MAX_EFFECTS+' entries');
  const seen=new Set();let particles=0;
  effects.forEach((e,i)=>placed('scene.effects['+i+']',e?.id,()=>{
    validateEffect(e,i,nodeIds);
    req(!seen.has(e.id),'effects['+i+'].id','duplicate id');seen.add(e.id);
    if(e.kind==='particles'&&e.enabled!==false)particles+=particleBudget(e);
  }));
  req(particles<=MAX_PARTICLES_TOTAL,'effects','total particle budget exceeded');
}
