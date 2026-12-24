import {createWorld} from './world.js';
import {detached} from './detached.js';

export const TRIAL_FORMAT='this.world.trial/1';
const MAX_EPISODE=10000;
const MAX_CAPTURED_TICKS=100000;
const unsigned=v=>Number.isInteger(v)&&v>=0&&v<=0xffffffff;
const asMeasure=value=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.values(value).some(v=>typeof v!=='number'||!Number.isFinite(v)))
    throw new TypeError('Expected finite numeric measurements');
  return structuredClone(value);
};

// The host chooses policy and measurements. Policy receives only the actor's
// observation, never host handles, worlds, or the name of the experiment arm.
export async function runTrial({source,actor,seed,ticks,policy,observe,measure,assetCatalog}, {capture=false,signal}={}){
  if(typeof actor!=='string'||!unsigned(seed)||!Number.isInteger(ticks)||ticks<1||ticks>MAX_EPISODE||typeof policy!=='function')
    throw new TypeError('Invalid trial configuration');
  signal?.throwIfAborted();
  const document={...detached(source,'world document'),seed};
  const world=await createWorld(document,{journalLimit:0,assetCatalog});
  try {
    const port=world.actor(actor);
    const decide=await policy({seed});
    if(typeof decide!=='function')throw new TypeError('Expected a new controller from the policy for each trial');
    const trace=capture?[]:undefined;
    let blocked=0;
    for(let i=0;i<ticks;i++){
      signal?.throwIfAborted();
      const sensed=port.observe(), returned=observe?await observe(structuredClone(sensed)):sensed;
      signal?.throwIfAborted();
      // The tick and identity are bound by the runner, never by the policy.
      const move=await decide(structuredClone(returned),{signal});
      signal?.throwIfAborted();
      const command=port.intent(move??[0,0],sensed.tick);
      const receipt=world.step([command]);
      blocked+=Number(receipt.events.some(e=>e.id===actor&&e.blocked));
      if(trace)trace.push(receipt);
    }
    const final=port.observe();
    const metrics=measure?asMeasure(await measure(structuredClone(final),{blocked})): {};
    if('blocked' in metrics)throw new TypeError('Metric name blocked is reserved');
    return {format:TRIAL_FORMAT,seed,actor,ticks,metrics:{...metrics,blocked},final,...(trace?{trace}: {})};
  }finally{world.dispose()}
}

export async function runPairedExperiment(config,{capture=false,signal}={}){
  const {seeds,ticks,control,treatment}=config;
  if(!Array.isArray(seeds)||seeds.length<1||seeds.length>1000||new Set(seeds).size!==seeds.length||
      !seeds.every(unsigned)||!Number.isInteger(ticks)||ticks<1||ticks>MAX_EPISODE||
      (capture&&2*ticks*seeds.length>MAX_CAPTURED_TICKS)||
      (control!==undefined&&typeof control!=='function')||typeof treatment!=='function')
    throw new TypeError('Invalid or over-budget paired experiment');
  const pairs=[];
  for(const seed of seeds){
    const baseline=await runTrial({...config,seed,observe:control},{capture,signal});
    const variant=await runTrial({...config,seed,observe:treatment},{capture,signal});
    const keys=Object.keys(baseline.metrics).sort();
    if(keys.join('\0')!==Object.keys(variant.metrics).sort().join('\0'))throw new TypeError('Metric keys differ between arms');
    const deltas=Object.fromEntries(keys.map(k=>[k,variant.metrics[k]-baseline.metrics[k]]));
    if(Object.values(deltas).some(x=>!Number.isFinite(x)))throw new RangeError('Metric delta is not finite');
    pairs.push({seed,baseline,variant,deltas});
  }
  return {format:'this.world.experiment/1',pairs};
}

// Reapply accepted inputs, not policy calls. Checks tick, intent receipts
// and observable final state; it does not claim semantic equivalence between builds.
export async function replayTrial(source,trial,{signal,assetCatalog}={}){
  trial=detached(trial,'trial');
  if(trial?.format!==TRIAL_FORMAT||!unsigned(trial.seed)||!Array.isArray(trial.trace)||
      trial.trace.length!==trial.ticks||trial.trace.length>MAX_EPISODE||!trial.trace.every(entry=>Array.isArray(entry?.commands)))throw new TypeError('Invalid captured trial');
  const world=await createWorld({...detached(source,'world document'),seed:trial.seed},{journalLimit:0,assetCatalog});
  try{
    for(const entry of trial.trace){
      signal?.throwIfAborted();
      const receipt=world.step(entry.commands);
      if(JSON.stringify(receipt)!==JSON.stringify(entry))return {matched:false,tick:receipt.tick};
    }
    const final=world.actor(trial.actor).observe();
    return {matched:JSON.stringify(final)===JSON.stringify(trial.final),tick:world.tick};
  }finally{world.dispose()}
}
