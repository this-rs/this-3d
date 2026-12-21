// node [--expose-gc] examples/load-budget/run.mjs [budget.json]
// Prints one JSON report for the 1×/2×/4× corpus. Exit code 1 on a failed gate.
import {readFileSync} from 'node:fs';
import {createWorld} from '@this-rs/3d/world';
import {SCALES,corpusCounts,loadCorpus} from './corpus.mjs';
import {gate,ledger,measureResidency,measureRun} from './measure.mjs';

const budget=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')):{};
const collect=globalThis.gc, heap=collect?()=>{collect();return process.memoryUsage().heapUsed;}:undefined;
const rows=[];
for(const scale of SCALES){
  const source=loadCorpus(scale), book=ledger(createWorld);
  const walkers=source.simulation.actors.map(actor=>actor.id);
  const run=await measureRun({create:(...args)=>book.create(...args),source,ticks:600,warmup:60,
    drive:(world,tick)=>walkers.map((id,n)=>world.actor(id).intent([Math.cos(tick/40+n),Math.sin(tick/40+n)].map(v=>v*.99),world.tick))});
  const residency=await measureResidency({book,source,cycles:8,ticks:30,heap});
  rows.push({scale,counts:corpusCounts(source),run,residency,gate:gate({run,residency},budget[scale]??budget)});
}
const report={node:process.version,platform:process.platform+' '+process.arch,gc:Boolean(collect),rows};
console.log(JSON.stringify(report,null,1));
if(rows.some(row=>row.gate.verdict==='fail'))process.exitCode=1;
