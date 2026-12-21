// Measurement and gating for a headless world. Clocks and the world factory
// are injected, so the gate itself is tested with deterministic time.
const quantile=(sorted,q)=>sorted[Math.min(sorted.length-1,Math.ceil(q*sorted.length)-1)];
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;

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
      finalTick:world.tick,checkpointBytes:JSON.stringify(world.checkpoint()).length};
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
 * with no named hardware profile or date can fail but can never qualify.
 */
export function gate(report,budget){
  if(budget===null||typeof budget!=='object')throw new TypeError('gate: budget');
  const limits=['startMs','p95Ms','p99Ms','maxMs','liveWorlds','heapGrowthPerCycle'];
  const unknown=Object.keys(budget).filter(key=>!['profile','fixedAt',...limits].includes(key));
  if(unknown.length)throw new TypeError('gate: unknown budget field '+unknown[0]);
  for(const key of limits)if(budget[key]!==undefined&&!finite(budget[key],0,1e12))throw new RangeError('gate: invalid limit '+key);
  const named=typeof budget.profile==='string'&&budget.profile.trim().length>=8&&
    typeof budget.fixedAt==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(budget.fixedAt);
  const measured={startMs:report.run?.start,p95Ms:report.run?.p95,p99Ms:report.run?.p99,maxMs:report.run?.max,
    liveWorlds:report.residency?.live,heapGrowthPerCycle:report.residency?.heapGrowthPerCycle};
  const checks=limits.filter(key=>budget[key]!==undefined).map(key=>{
    const value=measured[key];
    return {metric:key,limit:budget[key],value:value??null,verdict:value===undefined?'not-measured':value<=budget[key]?'within':'exceeded'};
  });
  const exceeded=checks.some(check=>check.verdict==='exceeded'), gaps=checks.some(check=>check.verdict==='not-measured');
  return {profile:named?budget.profile:null,fixedAt:named?budget.fixedAt:null,checks,
    verdict:exceeded?'fail':!checks.length||gaps||!named?'unqualified':'pass'};
}
