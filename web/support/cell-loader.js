// Tiles of ground read from real files and decoded off the main thread: what
// comes back are arrays, handed over and not copied, ready for the world and
// for the graphics processor.
import {serveCells} from './cell-work.js';
import {fetchTile} from './cell-fetch.js';

const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const fail=message=>{throw new TypeError('cell loader: '+message);};
const page=()=>{
  const worker=new Worker(new URL('./cell-worker.js',import.meta.url),{type:'module'});
  return {post:message=>worker.postMessage(message),listen(answer,crash){worker.onmessage=({data})=>answer(data);worker.onerror=event=>crash(new Error(event.message??'the worker did not start'));},stop:()=>worker.terminate(),busy(){}};
};
const here=read=>()=>{
  let answer;
  const serve=serveCells({read,post:message=>queueMicrotask(()=>answer(message))});
  return {post:serve,listen(listener){answer=listener;},stop(){},busy(){}};
};

/**
 * `urlOf(cell, {level, revision})` names the file of a cell. `workers` read and
 * decode, each cell always in the same one; none, and all is done where the
 * loader is. A request that fails is tried again `retries` times, `backoff`
 * milliseconds later and twice as long each time, when it is worth it.
 */
export function createCellLoader({urlOf,workers=1,retries=2,backoff=250,maxCached=4e6,worker=page,read=fetchTile}={}){
  if(typeof urlOf!=='function'||!int(workers,0,8)||!int(retries,0,8)||!(backoff>=0&&backoff<=6e4)||!(maxCached>=0&&maxCached<=1e9)||typeof worker!=='function')fail('invalid options');
  const pending=new Map(), pool=Array.from({length:Math.max(1,workers)},()=>null);
  const stats={asked:0,loaded:0,failed:0,cancelled:0,retried:0,bytes:0,cached:0,ms:{read:0,decode:0,mesh:0}};
  let next=0, closed=false;
  const finish=(id,worker)=>{const row=pending.get(id);pending.delete(id);row?.detach();if(worker&&--worker.load===0)worker.busy(false);return row;};
  const open=slot=>{
    const made=(workers?worker:here(read))();
    made.load=0;
    made.listen(({id,error,aborted,network,tries,took,...answer})=>{
      const row=finish(id,made);
      stats.bytes+=network;stats.retried+=tries;
      if(!row)return;
      if(error!==undefined){stats[aborted?'cancelled':'failed']++;row.reject(new Error(error));return;}
      stats.loaded++;if(!network)stats.cached++;
      for(const phase in took)stats.ms[phase]+=took[phase];
      row.resolve({...answer,took,network,tries});
    },error=>{
      // A worker that died takes what it was doing with it; the next request starts another.
      if(pool[slot]===made)pool[slot]=null;
      made.stop();
      for(const [id,row] of [...pending])if(row.worker===made){finish(id,made);stats.failed++;row.reject(new Error('cell loader: '+String(error?.message??error)));}
    });
    return pool[slot]=made;
  };
  return {
    /**
     * `heights` for the world, `mesh` for a view, or both. Rejects with the
     * signal's reason as soon as it is aborted; whatever arrives later is dropped.
     */
    load(cell,{level=0,revision=0,signal,heights=false,mesh=false,priority}={}){
      if(closed)return Promise.reject(new Error('cell loader is closed'));
      if(!Array.isArray(cell)||cell.length!==2||!cell.every(Number.isInteger))fail('invalid cell');
      if(signal?.aborted)return Promise.reject(signal.reason);
      const url=String(urlOf([...cell],{level,revision})), slot=Math.abs(cell[0]*73+cell[1]*151)%pool.length, worker=pool[slot]??open(slot), id=next++;
      stats.asked++;
      return new Promise((resolve,reject)=>{
        const abort=()=>{pending.delete(id);stats.cancelled++;worker.post({cancel:id});reject(signal.reason);};
        signal?.addEventListener('abort',abort,{once:true});
        pending.set(id,{resolve,reject,worker,detach:()=>signal?.removeEventListener('abort',abort)});
        if(worker.load++===0)worker.busy(true);
        worker.post({id,url,heights,mesh,priority,retries,backoff,maxCached:Math.floor(maxCached/pool.length)});
      });
    },
    stats:()=>({...stats,ms:{...stats.ms},pending:pending.size}),
    close(){
      if(closed)return;
      closed=true;
      for(const each of pool)each?.stop();
      for(const [id,row] of [...pending]){finish(id);row.reject(new Error('cell loader is closed'));}
    },
  };
}
