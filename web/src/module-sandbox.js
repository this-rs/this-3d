// Modules whose code is not trusted. Each runs in a cell of its own: a process
// under Node, a worker in a frame without an origin in a page. The cell holds
// nothing of the world: what it reads is asked of the host by message and
// judged there, what it answers is text, bounded and checked. A tick that is
// not answered in time is ended with the cell, whatever it is doing, and the
// module starts again in a new one from its last good state.
//
// The contract is that of modules.js, with two differences for who writes a
// module: its code is a text, and its reads are awaited.
import {assertGranted,gatherCommands,int,LIMITS,only,readGrants,readManifest,readOutput,READS,sealState} from './module-contract.js';

export const MAX_CODE=262_144, MAX_READS=256;
// Nothing else waits while a cell thinks: it may take longer than a module in the thread of the host.
export const MAX_MILLIS=10_000;
// What a module has no use for: ways out, clocks, and memory that no limit on the heap would count.
const WITHHELD=['fetch','XMLHttpRequest','WebSocket','WebSocketStream','WebTransport','EventSource','importScripts','Worker','SharedWorker','BroadcastChannel','MessageChannel',
  'indexedDB','caches','cookieStore','crypto','trustedTypes','scheduler','navigator','location','Request','Response','Blob','File','FileReader','URL','setTimeout','setInterval','setImmediate','queueMicrotask','requestAnimationFrame','performance',
  'WebAssembly','SharedArrayBuffer','Atomics','ArrayBuffer','DataView','Int8Array','Uint8Array','Uint8ClampedArray','Int16Array','Uint16Array','Int32Array','Uint32Array','Float16Array','Float32Array','Float64Array',
  'BigInt64Array','BigUint64Array','TextEncoder','TextDecoder','structuredClone','console'];

/** The script of a cell: the module, and the little that speaks for it. Everything crosses as text. */
export const cellScript=code=>`'use strict';
const __out=[],__waiting=new Map();let __last=0,__tell=()=>{};
const __take=()=>__out.splice(0).join('\\n');
const __send=message=>{__out.push(JSON.stringify(message));__tell();};
const __words=error=>{try{return String(error?.message??error).slice(0,300);}catch{return 'an error that cannot be told';}};
for(const name of ${JSON.stringify(WITHHELD)}){
  for(let at=Object.getPrototypeOf(globalThis);at;at=Object.getPrototypeOf(at))try{delete at[name];}catch{}
  try{Object.defineProperty(globalThis,name,{value:undefined,writable:false,configurable:false});}catch{}
}
const __module=(()=>{'use strict';${code}
})();
const __run=async({run,tick,state,requires,from})=>{
  try{
    const read=(name,args)=>new Promise((settle,fail)=>{const call=++__last;__waiting.set(call,[settle,fail]);__send({kind:'read',run,call,name,args});});
    const view={tick};
    for(const need of requires){
      if(need.startsWith('observe:')){const actor=need.slice(8);(view.observe??={})[actor]=()=>read('observe',[actor]);}
      else if(!need.includes(':'))view[need]=(...args)=>read(need,args);
    }
    if(from!==undefined){
      if(typeof __module?.migrate!=='function')throw new Error('no migration from version '+from);
      state=await __module.migrate(state,from);
    }
    if(typeof __module?.tick!=='function')throw new Error('the code returns no tick function');
    __send({kind:'done',run,output:await __module.tick({tick,state,view})??null});
  }catch(error){__send({kind:'threw',run,reason:__words(error)});}
};
const __in=text=>{
  const message=JSON.parse(text);
  if(message.kind!=='answer')return void __run(message);
  const [settle,fail]=__waiting.get(message.call)??[];
  __waiting.delete(message.call);
  if(message.error===undefined)settle?.(message.value);else fail?.(new Error(message.error));
};
`;

function readSandboxed(module){
  only(module,['api','id','version','requires','budget','code'],'definition');
  readManifest(module,MAX_MILLIS);
  if(module.budget.millis===undefined)throw new TypeError('module: a sandboxed module needs a time budget');
  if(typeof module.code!=='string'||!module.code.length||module.code.length>MAX_CODE)throw new TypeError('module: invalid code, a text of 1 to '+MAX_CODE+' characters');
  return module;
}

/**
 * A module host whose modules run elsewhere. `open` starts a cell: see
 * `openBrowserCell` below and `openNodeCell` in module-sandbox-node.js. `step`
 * is asynchronous, and the world must not be stepped by anyone else meanwhile.
 */
export function createSandboxedModuleHost(world,{grants={},maxStrikes=3,open,bootMillis=5000}={}){
  if(!int(maxStrikes,1,LIMITS.strikes)||typeof open!=='function'||!(typeof bootMillis==='number'&&bootMillis>0&&bootMillis<=60_000))throw new TypeError('module: invalid host options');
  readGrants(grants);
  const slots=new Map(), staged=new Map(), counts={started:0,ended:0};
  let runs=0, busy=false, closed=false;
  const admit=module=>{
    assertGranted(readSandboxed(module),grants);
    // Detached: what was checked is what runs.
    return structuredClone(module);
  };

  // --- One cell with one version of one module in it.
  function openCell(module){
    counts.started++;
    let ended=false, ready, broken, current=null;
    const started=new Promise((resolve,reject)=>{ready=resolve;broken=reject;});
    started.catch(()=>{});
    const end=reason=>{
      if(ended)return;
      ended=true;counts.ended++;clearTimeout(boot);cell.close();
      const error=new RangeError(reason);
      broken(error);current?.fail(error);current=null;
    };
    const boot=setTimeout(()=>end('the cell did not start within '+bootMillis+' ms'),bootMillis);
    const most=2*module.budget.stateBytes+65_536;
    const hear=text=>{
      if(ended)return;
      let message;
      // Its size is known before it is read.
      if(typeof text!=='string'||text.length>most)return end('a message out of bounds');
      try{message=JSON.parse(text);}catch{return end('a message that is not JSON');}
      if(message?.kind==='ready'){clearTimeout(boot);return ready();}
      if(message?.kind==='large')return end('a message out of bounds');
      if(message?.kind==='failed')return end('the code of the module could not be run'+(message.reason?': '+String(message.reason).slice(0,200):''));
      if(!current||message?.run!==current.run)return;
      if(message.kind==='read')return answer(message);
      if(message.kind==='done')current.settle(message.output);
      else if(message.kind==='threw')current.fail(new Error(String(message.reason).slice(0,300)));
    };
    const answer=({call,name,args})=>{
      if(!int(call,1,Number.MAX_SAFE_INTEGER)||!Array.isArray(args))return end('a read out of contract');
      if(++current.reads>MAX_READS)return end('more than '+MAX_READS+' reads in a tick');
      let reply;
      try{
        // Only what the module declared, and only what the host granted.
        if(name==='observe'&&module.requires.includes('observe:'+args[0]))reply={value:world.actor(args[0]).observe()};
        else if(READS.includes(name)&&module.requires.includes(name))reply={value:world[name](...args)};
        else return end('a read it was not granted: '+String(name).slice(0,64));
      }catch(error){reply={error:String(error?.message??error).slice(0,300)};}
      cell.send(JSON.stringify({kind:'answer',call,...reply}));
    };
    const cell=open({script:cellScript(module.code),most,text:hear,dead:reason=>end(reason||'the cell ended')});
    return {
      module,
      get ended(){return ended;},
      close:()=>end('closed'),
      /** One tick: the output, or an error with the reason. Past its time the cell is ended. */
      async run(state,from){
        await started;
        if(ended)throw new RangeError('the cell ended');
        const run=++runs;
        return new Promise((resolve,reject)=>{
          const over=()=>end('time budget exceeded: ended after '+module.budget.millis+' ms');
          // An answer that is already here when the time is up is read first.
          let timer=setTimeout(()=>{timer=setTimeout(over,0);},module.budget.millis);
          const finish=how=>value=>{clearTimeout(timer);current=null;how(value);};
          current={run,reads:0,settle:finish(resolve),fail:finish(reject)};
          cell.send(JSON.stringify({kind:'run',run,tick:world.tick,state,requires:module.requires,...(from===undefined?{}:{from})}));
        });
      },
    };
  }
  const trial=async(cell,state,from)=>readOutput(cell.module,await cell.run(state,from));

  // What one module does with the committed state of a tick; nothing is committed here.
  async function attempt(id){
    const slot=slots.get(id), report={id,version:slot.module.version,status:slot.status}, next=staged.get(id);
    let run;
    if(next){
      // The replacement is proven on this very tick, in a cell of its own, before it replaces anything.
      const cell=openCell(next), from=slot.module.version;
      try{
        run={cell,output:await trial(cell,slot.state,next.version===from?undefined:from)};
        report.reload={outcome:'committed',from,to:next.version};
      }catch(error){
        cell.close();
        report.reload={outcome:'rolled-back',from,to:next.version,reason:String(error?.message??error)};
      }
    }
    if(!run&&slot.status==='ok'){
      try{
        if(!slot.cell||slot.cell.ended)slot.cell=openCell(slot.module);
        run={cell:slot.cell,output:await trial(slot.cell,slot.state)};
      }catch(error){
        report.status='fault';report.reason=String(error?.message??error);
        if(slot.strikes+1>=maxStrikes)report.suspended=true;
      }
    }
    return {slot,run,report,next};
  }

  return {
    get tick(){return world.tick;},
    /** Cells started and ended so far. */
    get cells(){return {...counts};},
    register(module,initialState=null){
      const own=admit(module);
      if(slots.has(own.id))throw new TypeError('module: '+own.id+' is already registered');
      if(slots.size>=LIMITS.modules)throw new RangeError('module: host is full');
      slots.set(own.id,{module:own,state:sealState(own,initialState),strikes:0,status:'ok',cell:null});
    },
    /** Queue a replacement for the next tick boundary; it is rolled back if its migration or first tick fails. */
    stage(module){
      const own=admit(module);
      if(!slots.has(own.id))throw new TypeError('module: '+own.id+' is not registered');
      staged.set(own.id,own);
    },
    state(id){
      const slot=slots.get(id);
      return slot&&{id,version:slot.module.version,status:slot.status,strikes:slot.strikes,state:structuredClone(slot.state)};
    },
    resume(id){
      const slot=slots.get(id);
      if(!slot)throw new TypeError('module: '+id+' is not registered');
      slot.status='ok';slot.strikes=0;
    },
    /**
     * One tick. Every module reads the committed state, at the same time as
     * the others; their commands go to the world together, by module ID
     * whoever answered first, and the world is stepped once.
     */
    async step(commands=[],options={}){
      if(closed)throw new Error('module: host closed');
      if(busy)throw new Error('module: a step is already under way');
      busy=true;
      try{
        const tick=world.tick, tried=await Promise.all([...slots.keys()].sort().map(attempt));
        const drop=({slot,run})=>{if(run&&run.cell!==slot.cell)run.cell.close();};
        const accepted=tried.filter(({run})=>run);
        let receipt;
        try{
          if(world.tick!==tick)throw new Error('module: the world moved while its modules were thinking');
          // The world validates the whole batch before changing anything. If it
          // refuses, this throws and nothing of the modules is committed.
          receipt=world.step(...gatherCommands(world,tick,commands,options,accepted.map(({run})=>run.output)));
        }catch(error){tried.forEach(drop);throw error;}
        for(const {slot,run,report,next} of tried){
          if(next&&staged.get(report.id)===next)staged.delete(report.id);
          if(run){
            if(slot.cell!==run.cell)slot.cell?.close();
            slot.cell=run.cell;slot.module=run.cell.module;slot.state=run.output.state;slot.strikes=0;slot.status='ok';
            report.version=slot.module.version;report.status='ok';
          }else if(report.status==='fault'&&++slot.strikes>=maxStrikes){
            slot.status='suspended';slot.cell?.close();slot.cell=null;
          }
        }
        return {receipt,modules:tried.map(({report})=>report)};
      }finally{busy=false;}
    },
    /** Ends every cell. States can still be read. */
    close(){
      closed=true;
      for(const slot of slots.values()){slot.cell?.close();slot.cell=null;}
    },
  };
}

// In a page the cell is a worker started by a hidden frame that has an origin
// of its own: a module has no network, no storage, and nothing of the page.
// The policy of the frame holds for the worker. The frame passes on text, and
// none longer than the host would read.
const FRAME=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:"><script>
addEventListener('message',({data:{script,most},ports:[port]})=>{
  const tell=message=>port.postMessage(JSON.stringify(message));
  const worker=new Worker(URL.createObjectURL(new Blob([script],{type:'text/javascript'})));
  worker.onmessage=({data})=>typeof data==='string'&&data.length<=most?port.postMessage(data):tell({kind:'large'});
  worker.onerror=event=>{event.preventDefault();tell({kind:'failed',reason:String(event.message??'').slice(0,200)});};
  port.onmessage=({data})=>data===null?worker.terminate():worker.postMessage(data);
},{once:true});<\/script>`;
// What the worker says goes through its own `postMessage`, kept before the module could replace it.
const SPOKEN='const __post=globalThis.postMessage.bind(globalThis);', SPEAK='__tell=()=>{for(const text of __out.splice(0))__post(text);};globalThis.onmessage=({data})=>__in(data);\n__send({kind:"ready"});';
/** A cell for `createSandboxedModuleHost` in a web page. Nothing limits the memory of a worker there: only its time is bounded. */
export function openBrowserCell({script,most,text},{document:page=globalThis.document}={}){
  const frame=page.createElement('iframe'), {port1:near,port2:far}=new MessageChannel();
  let open=true, sent=false;
  frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('aria-hidden','true');frame.style.display='none';
  frame.srcdoc=FRAME;
  near.onmessage=({data})=>{if(open)text(data);};
  // Messages wait in the port until the frame has it.
  frame.addEventListener('load',()=>{
    if(!open||sent)return;
    sent=true;
    frame.contentWindow.postMessage({script:SPOKEN+script+SPEAK,most},'*',[far]);
  });
  page.body.append(frame);
  return {
    send(message){if(open)near.postMessage(message);},
    close(){if(!open)return;open=false;near.postMessage(null);frame.remove();near.close();},
  };
}
