// What a module may ask for and what it may answer, judged on plain data. The
// host that runs modules in its own thread and the one that runs them in a
// worker apply these same checks.
export const MODULE_API='this.module/1';
const STATE_ENCODER=new TextEncoder();
export const READS=['pose','raycast','overlapSphere','overlapBox','overlapCapsule','sweepSphere','sweepBox','sweepCapsule','overlap','sweep','sweepAll',
  'rigidBodyKinematics','rigidBodyReference','jointState','removal'];
export const LIMITS={modules:32,commands:64,stateBytes:1<<20,strikes:16};
export const token=value=>typeof value==='string'&&/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(value)&&value.length<=64;
export const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
export const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export const only=(value,keys,label)=>{
  if(!plain(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new TypeError('module: invalid '+label);
};
const vector=(v,n,limit)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit);
// 'pose', 'observe:walker', 'intent:walker', 'wrench:crate'
export const capability=value=>typeof value==='string'&&(READS.includes(value)||/^(observe|intent|wrench):/.test(value)&&token(value.slice(value.indexOf(':')+1)));

/** What every definition says of itself besides its code: identity, capabilities and budget. */
export function readManifest({api,id,version,requires,budget},longest=1000){
  if(api!==MODULE_API)throw new TypeError('module: unsupported api '+String(api));
  if(!token(id)||!int(version,1,0x7fffffff))throw new TypeError('module: invalid identity, version or functions');
  if(!Array.isArray(requires)||requires.length>64||requires.some(c=>!capability(c))||
     new Set(requires).size!==requires.length)throw new TypeError('module: invalid capability list');
  only(budget,['commands','stateBytes','millis'],'budget');
  const {commands,stateBytes,millis}=budget;
  if(!int(commands,0,LIMITS.commands)||!int(stateBytes,2,LIMITS.stateBytes)||(millis!==undefined&&!(typeof millis==='number'&&millis>0&&millis<=longest)))
    throw new TypeError('module: invalid budget');
}
/** The grants of a host, checked. */
export function readGrants(grants){
  if(!plain(grants)||Object.keys(grants).length>LIMITS.modules)throw new TypeError('module: invalid host options');
  for(const [id,list] of Object.entries(grants))
    if(!token(id)||!Array.isArray(list)||list.some(c=>!capability(c)))throw new TypeError('module: invalid grant for '+id);
}
export function assertGranted(module,grants){
  const granted=new Set(grants[module.id]??[]), missing=module.requires.filter(c=>!granted.has(c));
  if(missing.length)throw new TypeError('module: '+module.id+' requires a capability it was not granted: '+missing[0]);
}
/** A state as the host holds it: JSON, detached, within the bytes of its budget. */
export function sealState(module,state){
  let text;
  try{text=JSON.stringify(state);}catch{throw new RangeError('state is not JSON');}
  if(text===undefined)throw new RangeError('state is not JSON');
  const limit=module.budget.stateBytes;
  if(text.length>limit||STATE_ENCODER.encode(text).byteLength>limit)throw new RangeError('state exceeds '+limit+' bytes');
  return JSON.parse(text);
}
/** What one tick of a module answered, checked against its manifest: detached state, intents and wrenches. */
export function readOutput(module,output){
  const allowed=new Set(module.requires);
  only(output,['state','intents','wrenches'],'tick output');
  const intents=output.intents??[], wrenches=output.wrenches??[];
  if(!Array.isArray(intents)||!Array.isArray(wrenches)||intents.length+wrenches.length>module.budget.commands)
    throw new RangeError('command budget exceeded');
  const seen=new Set();
  const cleanIntents=intents.map(intent=>{
    only(intent,['actor','move','jump'],'intent');
    if(!allowed.has('intent:'+intent.actor)||seen.has(intent.actor))throw new RangeError('intent for an actor it may not command: '+String(intent.actor));
    if(!vector(intent.move,2,1)||Math.hypot(...intent.move)>1+1e-9||(intent.jump!==undefined&&typeof intent.jump!=='boolean'))throw new RangeError('invalid intent');
    seen.add(intent.actor);
    return {actor:intent.actor,move:[...intent.move],...(intent.jump===undefined?{}:{jump:intent.jump})};
  });
  const cleanWrenches=wrenches.map(wrench=>{
    only(wrench,['body','force','torque'],'wrench');
    if(!allowed.has('wrench:'+wrench.body)||seen.has('w:'+wrench.body))throw new RangeError('wrench on a body it may not push: '+String(wrench.body));
    if((wrench.force===undefined&&wrench.torque===undefined)||(wrench.force!==undefined&&!vector(wrench.force,3,1e6))||
       (wrench.torque!==undefined&&!vector(wrench.torque,3,1e6)))throw new RangeError('invalid wrench');
    seen.add('w:'+wrench.body);
    return {body:wrench.body,...(wrench.force?{force:[...wrench.force]}:{}),...(wrench.torque?{torque:[...wrench.torque]}:{})};
  });
  return {state:sealState(module,output.state??null),intents:cleanIntents,wrenches:cleanWrenches};
}
/** The commands of the world for a tick: the host's own, then those of the modules, in their order. */
export function gatherCommands(world,tick,commands,options,outputs){
  const intents=[...commands], wrenches=[...(options.wrenches??[])];
  for(const output of outputs){
    for(const intent of output.intents)intents.push(world.actor(intent.actor).intent(intent.move,tick,intent.jump===undefined?{}:{jump:intent.jump}));
    for(const wrench of output.wrenches)wrenches.push({...wrench,atTick:tick});
  }
  return [intents,wrenches.length?{...options,wrenches}:options];
}
