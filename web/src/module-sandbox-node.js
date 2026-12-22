// The cell of module-sandbox.js under Node: a worker thread with a bounded
// heap, no environment, and the module in a context where only the language
// exists: no `require`, no `process`, no clock. Text alone goes in and out of
// that context. Node does not promise that a context holds against code made
// to escape it: hostile code also needs a process of its own, with permissions.
import {Worker} from 'node:worker_threads';

const SHELL=`
const {parentPort,workerData:{script}}=require('node:worker_threads'),vm=require('node:vm');
const context=vm.createContext(vm.constants.DONT_CONTEXTIFY??Object.create(null),{codeGeneration:{strings:false,wasm:false},microtaskMode:'afterEvaluate'});
const evaluate=source=>vm.runInContext(source,context);
const pass=()=>{const said=evaluate('__take()');if(typeof said==='string'&&said)for(const text of said.split('\\n'))parentPort.postMessage(text);};
evaluate(script);
parentPort.on('message',text=>{evaluate('__in('+JSON.stringify(text)+')');pass();});
parentPort.postMessage('{"kind":"ready"}');`;

/** A cell with at most `heapMb` megabytes of heap (default 64). */
export const openNodeCell=({script,text,dead},{heapMb=64}={})=>{
  if(!Number.isInteger(heapMb)||heapMb<8||heapMb>4096)throw new RangeError('module: a heap of 8 to 4096 megabytes');
  let open=true, reason;
  const worker=new Worker(SHELL,{eval:true,workerData:{script},env:{},argv:[],execArgv:[],stdin:false,stdout:true,stderr:true,
    resourceLimits:{maxOldGenerationSizeMb:heapMb,maxYoungGenerationSizeMb:Math.max(2,heapMb>>3),stackSizeMb:2}});
  worker.on('message',said=>{if(open)text(said);});
  worker.on('error',error=>{reason=error?.code==='ERR_WORKER_OUT_OF_MEMORY'?'memory budget exceeded: more than '+heapMb+' MB of heap':'the code of the module could not be run: '+String(error?.message??error).slice(0,200);});
  worker.on('exit',()=>{if(open)dead(reason);});
  worker.unref();
  return {
    send(message){if(open)worker.postMessage(message);},
    close(){if(!open)return;open=false;worker.terminate();},
  };
};
