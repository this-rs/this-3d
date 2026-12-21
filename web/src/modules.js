// Host-side extension port for a World. A module is a pure tick function
// that receives only the capabilities it was granted, returns bounded
// commands and a bounded JSON state, and can be replaced at a tick boundary
// with rollback. This is a discipline for trusted host code, not a sandbox:
// a module is ordinary JavaScript and nothing here isolates it from the
// process.
export const MODULE_API='this.module/1';
const STATE_ENCODER=new TextEncoder();
const READS=['pose','raycast','overlapSphere','overlapBox','overlapCapsule','sweepSphere','sweepBox','sweepCapsule',
  'rigidBodyKinematics','rigidBodyReference','jointState','removal'];
const LIMITS={modules:32,commands:64,stateBytes:1<<20,strikes:16};
const token=value=>typeof value==='string'&&/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(value)&&value.length<=64;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new TypeError('module: invalid '+label);
};
const vector=(v,n,limit)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit);
// 'pose', 'observe:walker', 'intent:walker', 'wrench:crate'
const capability=value=>typeof value==='string'&&(READS.includes(value)||/^(observe|intent|wrench):/.test(value)&&token(value.slice(value.indexOf(':')+1)));

function readModule(module){
  only(module,['api','id','version','requires','budget','tick','migrate'],'definition');
  if(module.api!==MODULE_API)throw new TypeError('module: unsupported api '+String(module.api));
  if(!token(module.id)||!int(module.version,1,0x7fffffff)||typeof module.tick!=='function'||
     (module.migrate!==undefined&&typeof module.migrate!=='function'))throw new TypeError('module: invalid identity, version or functions');
  if(!Array.isArray(module.requires)||module.requires.length>64||module.requires.some(c=>!capability(c))||
     new Set(module.requires).size!==module.requires.length)throw new TypeError('module: invalid capability list');
  only(module.budget,['commands','stateBytes','millis'],'budget');
  const {commands,stateBytes,millis}=module.budget;
  if(!int(commands,0,LIMITS.commands)||!int(stateBytes,2,LIMITS.stateBytes)||(millis!==undefined&&!(typeof millis==='number'&&millis>0&&millis<=1000)))
    throw new TypeError('module: invalid budget');
  return module;
}

/**
 * `grants` maps module IDs to the capabilities the host allows them.
 * `now` is only used to enforce a module's optional time budget.
 */
export function createModuleHost(world,{grants={},maxStrikes=3,now=()=>performance.now()}={}){
  if(!plain(grants)||Object.keys(grants).length>LIMITS.modules||!int(maxStrikes,1,LIMITS.strikes)||typeof now!=='function')
    throw new TypeError('module: invalid host options');
  for(const [id,list] of Object.entries(grants))
    if(!token(id)||!Array.isArray(list)||list.some(c=>!capability(c)))throw new TypeError('module: invalid grant for '+id);
  const slots=new Map(), staged=new Map();
  const admit=module=>{
    readModule(module);
    const granted=new Set(grants[module.id]??[]);
    const missing=module.requires.filter(c=>!granted.has(c));
    if(missing.length)throw new TypeError('module: '+module.id+' requires a capability it was not granted: '+missing[0]);
    return module;
  };
  // Only what the module declared, and only what the host granted.
  const viewFor=module=>{
    const view={tick:world.tick};
    for(const name of module.requires){
      if(READS.includes(name))view[name]=(...args)=>world[name](...args);
      else if(name.startsWith('observe:')){
        const actor=name.slice(8);
        view.observe={...(view.observe??{}),[actor]:()=>world.actor(actor).observe()};
      }
    }
    if(view.observe)Object.freeze(view.observe);
    return Object.freeze(view);
  };
  const sealState=(module,state)=>{
    let text;
    try{text=JSON.stringify(state);}catch{throw new RangeError('state is not JSON');}
    if(text===undefined)throw new RangeError('state is not JSON');
    const limit=module.budget.stateBytes;
    if(text.length>limit||STATE_ENCODER.encode(text).byteLength>limit)throw new RangeError('state exceeds '+limit+' bytes');
    return JSON.parse(text);
  };
  // Run one tick of a module against a detached copy of its state. Returns
  // validated output, or throws with the reason; nothing is committed here.
  const trial=(module,state)=>{
    const allowed=new Set(module.requires), started=now();
    const output=module.tick({tick:world.tick,state:structuredClone(state),view:viewFor(module)});
    const elapsed=now()-started;
    if(module.budget.millis!==undefined&&elapsed>module.budget.millis)throw new RangeError('time budget exceeded');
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
  };
  const host={
    get tick(){return world.tick;},
    /** Add a module; its state starts as `initialState` (JSON, within its budget). */
    register(module,initialState=null){
      admit(module);
      if(slots.has(module.id))throw new TypeError('module: '+module.id+' is already registered');
      if(slots.size>=LIMITS.modules)throw new RangeError('module: host is full');
      slots.set(module.id,{module,state:sealState(module,initialState),strikes:0,status:'ok'});
    },
    /** Queue a replacement for the next tick boundary. Statically invalid replacements are refused here. */
    stage(module){
      admit(module);
      if(!slots.has(module.id))throw new TypeError('module: '+module.id+' is not registered');
      staged.set(module.id,module);
    },
    state(id){
      const slot=slots.get(id);
      return slot&&{id,version:slot.module.version,status:slot.status,strikes:slot.strikes,state:structuredClone(slot.state)};
    },
    /** Lift a suspension; the module resumes from its last good state. */
    resume(id){
      const slot=slots.get(id);
      if(!slot)throw new TypeError('module: '+id+' is not registered');
      slot.status='ok';slot.strikes=0;
    },
    /**
     * One tick: apply staged replacements, run every active module on the
     * committed state, then step the world once with all accepted commands
     * and the host's own `commands` and `options`.
     */
    step(commands=[],options={}){
      const tick=world.tick, reports=[], accepted=[], faults=[];
      for(const id of [...slots.keys()].sort()){
        const slot=slots.get(id), report={id,version:slot.module.version,status:slot.status};
        const next=staged.get(id);
        let run;
        if(next){
          // The replacement is proven on this very tick before it replaces anything.
          try{
            const carried=next.migrate?next.migrate(structuredClone(slot.state),slot.module.version)
              :next.version===slot.module.version?slot.state
              :(()=>{throw new RangeError('no migration from version '+slot.module.version);})();
            run={module:next,output:trial(next,sealState(next,carried))};
            report.reload={outcome:'committed',from:slot.module.version,to:next.version};
          }catch(error){
            report.reload={outcome:'rolled-back',from:slot.module.version,to:next.version,reason:String(error?.message??error)};
          }
        }
        if(!run&&slot.status==='ok'){
          try{run={module:slot.module,output:trial(slot.module,slot.state)};}
          catch(error){
            // A faulty tick contributes nothing and leaves the last good state.
            report.status='fault';report.reason=String(error?.message??error);
            if(slot.strikes+1>=maxStrikes)report.suspended=true;
            faults.push(slot);
          }
        }
        if(run)accepted.push({slot,run,report});
        reports.push(report);
      }
      const intents=[...commands], wrenches=[...(options.wrenches??[])];
      for(const {run} of accepted){
        for(const intent of run.output.intents)intents.push(world.actor(intent.actor).intent(intent.move,tick,intent.jump===undefined?{}:{jump:intent.jump}));
        for(const wrench of run.output.wrenches)wrenches.push({...wrench,atTick:tick});
      }
      // The world validates the whole batch before changing anything. If it
      // refuses, this throws and nothing above has been committed: module
      // states, strikes and staged replacements are as they were.
      const receipt=world.step(intents,wrenches.length?{...options,wrenches}:options);
      staged.clear();
      for(const slot of faults){
        slot.strikes++;
        if(slot.strikes>=maxStrikes)slot.status='suspended';
      }
      for(const {slot,run,report} of accepted){
        slot.module=run.module;slot.state=run.output.state;slot.strikes=0;slot.status='ok';
        report.version=run.module.version;report.status='ok';
      }
      return {receipt,modules:reports};
    },
  };
  return host;
}
