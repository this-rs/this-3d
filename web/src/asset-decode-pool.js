// Pools are opt-in and owned by the caller. This registry only brands
// handles and holds their private scheduler, not shared scheduling state.
const pools=new WeakMap();

export function createAssetDecodePool({maxInFlight=2,maxQueued=16}={}){
  if(!Number.isInteger(maxInFlight)||maxInFlight<1||maxInFlight>8||
     !Number.isInteger(maxQueued)||maxQueued<0||maxQueued>64)
    throw new RangeError('Invalid asset decode pool capacity');
  let active=0;
  const waiting=[];
  const pool=Object.freeze({stats:()=>({active,queued:waiting.length})});
  function start(entry){
    if(entry.cancel)entry.signal?.removeEventListener('abort',entry.cancel);
    active++;
    void (async()=>{
      try{
        entry.signal?.throwIfAborted();
        entry.resolve(await entry.task());
      }catch(error){entry.reject(error);}
      finally{
        active--;
        // A running decode owns its slot until the task settles, even if its
        // signal aborted. Still-waiting aborts are handled in the queue.
        if(waiting.length)start(waiting.shift());
      }
    })();
  }
  pools.set(pool,(task,signal)=>new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const entry={task,signal,resolve,reject,cancel:undefined};
    if(active<maxInFlight){start(entry);return;}
    if(waiting.length>=maxQueued){reject(new RangeError('Asset decode queue is full'));return;}
    entry.cancel=()=>{
      const index=waiting.indexOf(entry);
      if(index===-1)return;
      waiting.splice(index,1);
      reject(signal.reason);
    };
    waiting.push(entry);
    signal?.addEventListener('abort',entry.cancel,{once:true});
  }));
  return pool;
}

export function assetDecodeScheduler(pool){
  if(pool===undefined)return task=>task();
  const schedule=pools.get(pool);
  if(!schedule)throw new TypeError('Expected a host asset decode pool');
  return schedule;
}
