// The cell of module-sandbox.js under Node: a process of its own, with a
// bounded heap, no environment and none of Node's permissions (files, other
// processes, threads), and in it a context where only the language exists: no
// `require`, no `process`, no clock. Text alone goes in and out of that
// context. A thread would not do: one allocation larger than what is left of
// its heap ends the whole process it is in, and a heap flag given to that
// process takes the place of the limit of its threads.
import {spawn} from 'node:child_process';

const SHELL=`
const vm=process.getBuiltinModule('node:vm');
const context=vm.createContext(vm.constants.DONT_CONTEXTIFY??Object.create(null),{codeGeneration:{strings:false,wasm:false},microtaskMode:'afterEvaluate'});
const evaluate=source=>vm.runInContext(source,context), tell=message=>process.send(JSON.stringify(message));
let most=0;
const pass=()=>{
  const said=evaluate('__take()');
  if(typeof said!=='string'||!said)return;
  if(said.length>most)return tell({kind:'large'});
  for(const text of said.split('\\n'))process.send(text);
};
process.on('message',text=>{
  if(!most){
    let script;
    ({script,most}=JSON.parse(text));
    try{evaluate(script);}catch(error){let words='';try{words=String(error?.message??error).slice(0,200);}catch{}return tell({kind:'failed',reason:words});}
    return tell({kind:'ready'});
  }
  evaluate('__in('+JSON.stringify(text)+')');pass();
});`;
// What an escape from the context would find: a process that may do nothing with the machine but compute, and speak on the network.
export const CELL_FLAGS=['--permission','--disallow-code-generation-from-strings'];

/** A cell of at most `heapMb` megabytes of heap (default 64). Needs a Node that knows `--permission`: 22.13 or later. */
export const openNodeCell=({script,most,text,dead},{heapMb=64}={})=>{
  if(!Number.isInteger(heapMb)||heapMb<16||heapMb>4096)throw new RangeError('module: a heap of 16 to 4096 megabytes');
  let open=true;
  const child=spawn(process.execPath,[...CELL_FLAGS,'--max-old-space-size='+heapMb,'--max-semi-space-size=4','-e',SHELL],{env:{},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  const over=reason=>{if(open){open=false;dead(reason);}};
  child.on('message',said=>{if(open)text(said);});
  child.on('error',error=>over('the process of the module could not be started: '+error.message));
  // V8 aborts a process whose heap is full.
  child.on('exit',(code,signal)=>over(signal==='SIGABRT'||code===134?'memory budget exceeded: more than '+heapMb+' MB of heap':'the process of the module ended'));
  // A host that has nothing else to do may leave: its cells end with it.
  child.unref();child.channel?.unref();
  const send=message=>{if(open&&child.connected)child.send(message,()=>{});};
  send(JSON.stringify({script,most}));
  return {send,close(){if(!open)return;open=false;child.kill('SIGKILL');}};
};
