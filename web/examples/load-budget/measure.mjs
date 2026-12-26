// Measurement and gating for a headless world. Clocks and the world factory
// are injected, so the gate itself is tested with deterministic time.
const quantile=(sorted,q)=>sorted[Math.min(sorted.length-1,Math.ceil(q*sorted.length)-1)];
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const isNamed=value=>typeof value==='string'&&value.trim().length>0;
const isDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
// A slope may go down. Nothing else that is measured here can be less than nothing.
const SLOPES=new Set(['heapGrowthPerCycle','cycles.heapGrowth','cycles.residentGrowth','cycles.wasmGrowth','cycles.objectsGrowth','cycles.bufferGrowth']);
const NO_NUMBER=/^(?:NaN|-?Infinity)$/;
const amiss=(value,path)=>typeof value==='string'&&NO_NUMBER.test(value)?'invalid':typeof value!=='number'?'not-measured':!Number.isFinite(value)||value<0&&!SLOPES.has(path)?'invalid':null;

/**
 * A report as text. The one that is kept has every figure as it was, so that whoever holds it to the same limits finds the same:
 * 1.5004 for a limit of 1.5 is over it, and 1.5 is not. What is no number is told by its name, which JSON has none for.
 */
export const written=report=>JSON.stringify(report,(_,value)=>typeof value==='number'&&!Number.isFinite(value)?String(value):value,1);
/** The same for whoever reads it, to three places: nothing is to be judged by it. */
export const readable=report=>JSON.stringify(report,(_,value)=>typeof value==='number'&&!Number.isInteger(value)?Math.round(1000*value)/1000:value,1);

/** What a checkpoint weighs: its bytes as they are, the rest of it as text. Written as text, a byte would weigh ten. */
export function weigh(checkpoint){
  let bytes=0;
  const rest=JSON.stringify(checkpoint,(_,value)=>ArrayBuffer.isView(value)?(bytes+=value.byteLength,undefined):value);
  return bytes+rest.length;
}

/** Count worlds handed out and disposed, without changing their behaviour. */
export function ledger(createWorld){
  let created=0, disposed=0;
  return {
    get live(){return created-disposed;},get created(){return created;},
    async create(...args){
      const world=await createWorld(...args);created++;
      const dispose=world.dispose.bind(world);
      let done=false;
      world.dispose=()=>{
        const result=dispose();
        // Count a release only once the world really refuses further use.
        if(!done){
          try{world.checkpoint();}catch{done=true;disposed++;}
        }
        return result;
      };
      return world;
    },
  };
}

/**
 * Run one world for `warmup + ticks` ticks with a host-supplied `drive`
 * (returns the commands of a tick). Returns durations in the clock's unit.
 */
export async function measureRun({create,source,ticks,warmup=30,drive=()=>[],now=()=>performance.now(),spikeFactor=4}){
  if(!Number.isInteger(ticks)||ticks<20||ticks>100000||!Number.isInteger(warmup)||warmup<0||warmup>10000)throw new RangeError('measure: tick counts');
  const startedAt=now(), world=await create(source), start=now()-startedAt;
  try{
    let first;
    const samples=[];
    for(let tick=0;tick<warmup+ticks;tick++){
      const commands=drive(world,tick), before=now();
      world.step(commands);
      const elapsed=now()-before;
      if(tick===0)first=elapsed;
      if(tick>=warmup)samples.push(elapsed);
    }
    const sorted=[...samples].sort((a,b)=>a-b), p50=quantile(sorted,.5);
    // A spike is a steady-state tick several times the median.
    const spikes=samples.reduce((list,value,index)=>value>spikeFactor*p50?[...list,{tick:warmup+index,ms:value}]:list,[]);
    return {ticks,warmup,start,first,p50,p95:quantile(sorted,.95),p99:quantile(sorted,.99),max:sorted.at(-1),
      mean:samples.reduce((a,b)=>a+b,0)/samples.length,spikes:spikes.slice(0,16),spikeCount:spikes.length,
      finalTick:world.tick,checkpointBytes:weigh(world.checkpoint())};
  }finally{world.dispose();}
}

/** Create, step and dispose `cycles` worlds; report what stayed behind. */
export async function measureResidency({book,source,cycles=8,ticks=20,heap}){
  if(!Number.isInteger(cycles)||cycles<2||cycles>1000)throw new RangeError('residency: cycles');
  const sample=()=>heap?heap():undefined;
  const readings=[];
  for(let cycle=0;cycle<cycles;cycle++){
    const world=await book.create(source);
    for(let tick=0;tick<ticks;tick++)world.step();
    world.dispose();
    readings.push(sample());
  }
  // Heap is only comparable when the host can force a collection.
  const growth=heap?(readings.at(-1)-readings[Math.floor(cycles/2)])/(cycles-1-Math.floor(cycles/2)):undefined;
  return {cycles,live:book.live,heapGrowthPerCycle:growth};
}

/**
 * Compare a report with a budget that was fixed before the run. A budget
 * with no named hardware profile or date can fail but can never qualify, nor can one whose machine nobody says is that one.
 */
export function gate(report,budget,{matches=false}={}){
  if(budget===null||typeof budget!=='object')throw new TypeError('gate: budget');
  const limits=['startMs','p95Ms','p99Ms','maxMs','liveWorlds','heapGrowthPerCycle'];
  const unknown=Object.keys(budget).filter(key=>!['profile','fixedAt',...limits].includes(key));
  if(unknown.length)throw new TypeError('gate: unknown budget field '+unknown[0]);
  for(const key of limits)if(budget[key]!==undefined&&!finite(budget[key],0,1e12))throw new RangeError('gate: invalid limit '+key);
  const named=typeof budget.profile==='string'&&budget.profile.trim().length>=8&&
    isDay(budget.fixedAt);
  const measured={startMs:report.run?.start,p95Ms:report.run?.p95,p99Ms:report.run?.p99,maxMs:report.run?.max,
    liveWorlds:report.residency?.live,heapGrowthPerCycle:report.residency?.heapGrowthPerCycle};
  const checks=limits.filter(key=>budget[key]!==undefined).map(key=>{
    const value=measured[key];
    return {metric:key,limit:budget[key],value:Number.isFinite(value)?value:null,verdict:amiss(value,key)??(value<=budget[key]?'within':'exceeded')};
  });
  const exceeded=checks.some(check=>check.verdict==='exceeded'||check.verdict==='invalid'), gaps=checks.some(check=>check.verdict==='not-measured');
  return {profile:named?budget.profile:null,fixedAt:named?budget.fixedAt:null,checks,
    verdict:exceeded?'fail':!checks.length||gaps||!named||matches!==true?'unqualified':'pass'};
}

const figures=samples=>{const sorted=[...samples].sort((a,b)=>a-b);return {p50:quantile(sorted,.5),p95:quantile(sorted,.95),p99:quantile(sorted,.99),max:sorted.at(-1)};};
/**
 * Runs an open load for `warmup + ticks` ticks, and tells the first ones apart: a runtime compiles what it runs often, for some
 * seconds, and what it costs until then (`early`) is not what it goes on costing (`tick`). In the unit of the clock. `between`
 * is awaited after each tick, for what comes on its own time. `slow` waits that much more in one tick out of twelve: what a
 * gate has to see.
 */
export async function measureLoad({open,ticks=600,warmup=600,between=async()=>{},now=()=>performance.now(),slow=0,spikeFactor=4}){
  if(!Number.isInteger(ticks)||ticks<20||ticks>100000||!Number.isInteger(warmup)||warmup<1||warmup>10000)throw new RangeError('measure: tick counts');
  const opened=now(), load=await open(), start=now()-opened;
  try{
    const samples=[];
    for(let tick=0;tick<warmup+ticks;tick++){
      const before=now();
      load.tick();
      if(slow&&tick%12===0)for(const until=before+slow;now()<until;);
      samples.push(now()-before);
      await between();
    }
    const steady=samples.slice(warmup), tick=figures(steady);
    return {start,first:samples[0],early:figures(samples.slice(0,warmup)),tick,spikes:steady.filter(value=>value>spikeFactor*tick.p50).length,
      ...(load.world?{checkpoint:weigh(load.world.checkpoint())}:{})};
  }finally{await load.dispose();}
}

const isLimit=value=>typeof value==='number', isMeasure=value=>Number.isFinite(value)&&value>=0;
/** The limits of a budget by their path in the report: `{bodies:{4:{tick:{p95:6}}}}` is `bodies.4.tick.p95`. */
export function limitsOf(budget,path=[]){
  if(isLimit(budget))return Number.isFinite(budget)&&budget>=0?[[path.join('.'),budget]]:refuse(path);
  if(budget===null||typeof budget!=='object'||!Object.keys(budget).length)refuse(path);
  return Object.entries(budget).flatMap(([key,value])=>limitsOf(value,[...path,key]));
}
function refuse(path){throw new TypeError('budget: '+(path.join('.')||'a budget')+' is not a limit');}
const at=(report,path)=>path.split('.').reduce((value,key)=>value?.[key],report);
/**
 * Holds a report to a profile whose limits were written before it ran: `{name, hardware, fixedAt, budget}`. One limit that is
 * exceeded fails it, and so does a figure that cannot be. One that has nothing to be held to, or a machine that nobody says is
 * the one that the profile names (`matches`), leaves it unqualified: the figures are told and nothing is claimed.
 */
export function judge(report,{name,hardware,fixedAt,budget},{matches=false}={}){
  if(!isNamed(name)||!isNamed(hardware)||hardware.trim().length<8||!isDay(fixedAt))throw new TypeError('profile: a name, a hardware and the day that its limits were fixed');
  const checks=limitsOf(budget).map(([path,limit])=>{
    const value=at(report,path);
    return {path,limit,value:Number.isFinite(value)?value:null,verdict:amiss(value,path)??(value<=limit?'within':'exceeded')};
  }), told=wanted=>checks.filter(({verdict})=>verdict===wanted), exceeded=told('exceeded'), missing=told('not-measured'), invalid=told('invalid');
  return {profile:name,hardware,fixedAt,limits:checks.length,exceeded,missing:missing.map(({path})=>path),invalid:invalid.map(({path})=>path),verdict:exceeded.length||invalid.length?'fail':missing.length||matches!==true?'unqualified':'pass',
    // How near the limits it came: the closest first.
    closest:checks.filter(({verdict})=>verdict==='within').map(({path,limit,value})=>({path,limit,value,share:limit?value/limit:0})).sort((a,b)=>b.share-a.share).slice(0,8)};
}
// What each fault is made to exceed: a gate that fails for something else has not seen it.
const FAULTS={waiting:/^parallel\.share\.[24]$/,slow:/^(?:bodies|rigs|cells|worlds)\.[124]\.(?:tick|work)\.p(?:95|99)$/,kept:/^cycles\.(?:worlds|objectsGrowth|bufferGrowth|left\.(?:buffers|textures|programs|vertexArrays|bufferBytes))$/};
/**
 * With what a command ends: 0 once each profile passes, 1 when one fails, 2 when one is not qualified, for want of a figure or
 * of the machine that it names. `elsewhere` looks for a failure alone, on whatever machine, and claims nothing. Without a
 * profile there is a report, and nothing to pass. `expectedFault` has it the other way round: 0 when each fails for that fault.
 */
export function qualificationExit(verdicts,{qualify=false,expectedFault,elsewhere=false}={}){
  if(expectedFault!==undefined){
    const its=FAULTS[expectedFault];
    return qualify&&its&&verdicts.length&&verdicts.every(({verdict,exceeded})=>verdict==='fail'&&exceeded.some(({path})=>its.test(path)))?0:1;
  }
  if(!qualify)return 0;
  if(verdicts.some(({verdict})=>verdict==='fail'))return 1;
  return verdicts.length&&(elsewhere||verdicts.every(({verdict})=>verdict==='pass'))?0:2;
}
/**
 * The middle of several reports of one thing, figure by figure: a round that a busy machine spoiled weighs nothing, and one that
 * lacks a figure takes it from them all. What is not a figure is that of the first.
 */
export function middleOf(reports){
  const [first]=reports;
  if(reports.some(isLimit))return reports.every(isMeasure)?[...reports].sort((a,b)=>a-b)[Math.floor(reports.length/2)]:null;
  if(first===null||typeof first!=='object'||reports.some(report=>report===null||typeof report!=='object'))return first;
  return Object.fromEntries(Object.keys(first).map(key=>[key,middleOf(reports.map(report=>report[key]??null))]));
}
/** How much more four times the load costs than one: `{axis: {tick, submit, graphics}}`, each a ratio of middles; what is too short for the clock is left out. */
export function curveOf(report,axes){
  const rows=axes.filter(axis=>report[axis]?.[1]&&report[axis][4]).map(axis=>[axis,Object.fromEntries(['tick','submit','graphics'].flatMap(what=>{
    const [one,four]=[1,4].map(scale=>report[axis][scale][what]?.p50);
    return one>0&&Number.isFinite(four/one)&&four>0?[[what,four/one]]:[];
  }))]);
  return Object.fromEntries(rows.filter(([,row])=>Object.keys(row).length));
}
/** What one more cycle leaves behind, once the first ones have warmed everything up: the slope over the second half. */
export function growth(readings){
  if(readings.length<4||!readings.every(isMeasure))return null;
  const half=readings.slice(Math.floor(readings.length/2)), mean=(half.length-1)/2, level=half.reduce((a,b)=>a+b,0)/half.length;
  return half.reduce((sum,value,k)=>sum+(k-mean)*(value-level),0)/half.reduce((sum,_,k)=>sum+(k-mean)**2,0);
}
