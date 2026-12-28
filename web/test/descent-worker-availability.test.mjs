import {test} from 'node:test';
import {deepEqual,equal,rejects} from 'node:assert/strict';
import {prepareSite} from '../examples/descent/site-jobs.js';
import {terrainJob} from '../examples/descent/geography.js';

const prepare=signal=>prepareSite({lat:0,lon:0},{x:0,y:1,z:0},signal);
function fixture(t,Worker){
  const globals={Worker,__NADIR_WORKER__:'',navigator:{hardwareConcurrency:4},document:new EventTarget()};
  for(const [key,value] of Object.entries(globals)){
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>before?Object.defineProperty(globalThis,key,before):delete globalThis[key]);
  }
}

function report(fields={}){
  document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'),{
    effectiveDirective:'worker-src',disposition:'enforce',blockedURI:'blob',...fields,
  }));
}

test('paired CSP and load events select local assembly in either order',async t=>{
  let first=true,stopped=0;
  fixture(t,class {
    constructor(url){this.url=url;}
    postMessage(){
      queueMicrotask(()=>{
        if(first)report({blockedURI:this.url});
        this.onerror(new Event('error'));
        if(!first)queueMicrotask(()=>report());
      });
    }
    terminate(){stopped++;}
  });
  equal(await prepare(),undefined);
  first=false;
  equal(await prepare(),undefined);
  equal(stopped,6);
});

test('anonymous load failures require an enforced policy for this worker',async t=>{
  let policy;
  fixture(t,class {
    postMessage(){
      queueMicrotask(()=>{
        if(policy)report(policy);
        this.onerror(new Event('error'));
      });
    }
    terminate(){}
  });
  for(policy of [null,{blockedURI:'blob:another'},{effectiveDirective:'img-src'},{disposition:'report'}])
    await rejects(prepare(),/Terrain worker unavailable/);
});

test('a report alone never replaces successfully prepared terrain',async t=>{
  fixture(t,class {
    postMessage({job}){
      queueMicrotask(()=>{
        report();
        this.onmessage({data:{payload:{[job]:true}}});
      });
    }
    terminate(){}
  });
  deepEqual(await prepare(),{mesh:true,relief:true,materials:true,light:true});
});

test('worker transfer preserves every local culling bound, class and index view',async t=>{
  const site={height:(x,z)=>9*Math.sin(x*.006+z*.003)};
  const {tiles}=terrainJob('mesh',site,{},undefined,{transfer:true});
  const transfer=[tiles.ordered.buffer,tiles.rows.buffer,tiles.cores[0].indices.buffer];
  fixture(t,class {
    postMessage({job}){
      const payload=job==='mesh'?structuredClone({tiles},{transfer}):{};
      queueMicrotask(()=>this.onmessage({data:{payload}}));
    }
    terminate(){}
  });
  const {tiles:result}=await prepare();
  const local=terrainJob('mesh',site,{}).tiles;
  deepEqual(result,local);
  const buffer=result.blocks[0].indices.buffer;
  for(const [i,{indices}] of result.blocks.entries()){
    equal(indices.buffer,buffer);
    equal(indices.byteOffset,local.blocks[i].indices.byteOffset);
  }
});

test('every mesh and material worker receives the landing generation',async t=>{
  const requests=[];
  fixture(t,class {
    postMessage({job,generation}){
      requests.push([job,generation]);
      queueMicrotask(()=>this.onmessage({data:{payload:{}}}));
    }
    terminate(){}
  });
  await prepareSite({lat:4,lon:122,generation:7},{x:0,y:1,z:0});
  deepEqual(requests.sort(),[['light',7],['materials',7],['mesh',7],['relief',7]]);
});

test('a policy report cannot mask a script error, a running worker failure or cancellation',async t=>{
  const trip=new AbortController();
  let mode;
  fixture(t,class {
    postMessage(){
      queueMicrotask(()=>{
        report();
        if(mode==='started')this.onmessage({data:{payload:{}}});
        this.onerror(mode==='script'?{message:'Uncaught ReferenceError'}:new Event('error'));
        if(mode==='cancel')trip.abort();
      });
    }
    terminate(){}
  });
  mode='script';
  await rejects(prepare(),/Uncaught ReferenceError/);
  mode='started';
  await rejects(prepare(),/Terrain worker unavailable/);
  mode='cancel';
  await rejects(prepare(trip.signal),{name:'AbortError'});
});

test('no workers selects local assembly unless already cancelled',async t=>{
  fixture(t,undefined);
  equal(await prepare(),undefined);
  await rejects(prepare(AbortSignal.abort()),{name:'AbortError'});
});

test('blocked worker construction releases the partial pool before local assembly',async t=>{
  let created=0,stopped=0;
  fixture(t,class {
    constructor(){
      if(++created===2)throw new DOMException('Denied','SecurityError');
      if(created===3)throw new Error('Blocked by Content Security Policy');
    }
    terminate(){stopped++;}
  });
  equal(await prepare(),undefined);
  equal(stopped,1);
  equal(await prepare(),undefined);
  equal(created,3);
});

test('unexpected constructor exceptions and terrain errors propagate',async t=>{
  let first=true;
  fixture(t,class {
    constructor(){if(first){first=false;throw new TypeError('Invalid script');}}
    postMessage(){queueMicrotask(()=>{report();this.onmessage({data:{error:'CSP in terrain job'}});});}
    terminate(){}
  });
  await rejects(prepare(),/Invalid script/);
  await rejects(prepare(),/CSP in terrain job/);
});

test('cancelling an active flight stops the entire pool',async t=>{
  const trip=new AbortController();
  let stopped=0;
  fixture(t,class {
    postMessage(){}
    terminate(){stopped++;}
  });
  const preparing=prepare(trip.signal);
  trip.abort();
  await rejects(preparing,{name:'AbortError'});
  equal(stopped,3);
});
