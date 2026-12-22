// What is done with a request for a tile, off the main thread or on it: read
// the file, again if the network failed, decode it, build what a view draws,
// and hand the arrays over without copying them.
import {decodeTile,tileMesh} from './cell-tiles.js';

const said=error=>String(error?.message??error);
/** `read(url, {signal, priority, reload})` answers bytes; an error it throws with `again` true is worth another try. */
export function serveCells({read,post}){
  const running=new Map(), cache=new Map();
  let cached=0;
  const keep=(url,bytes,most)=>{
    if(bytes.length>most)return;
    cache.delete(url);cache.set(url,bytes);cached+=bytes.length;
    for(const [old,held] of cache){if(cached<=most)break;cache.delete(old);cached-=held.length;}
  };
  const recall=url=>{const bytes=cache.get(url);if(bytes){cache.delete(url);cache.set(url,bytes);}return bytes;};
  return async function serve({cancel,id,url,heights,mesh,priority,retries,backoff,maxCached}){
    if(cancel!==undefined){running.get(cancel)?.abort();return;}
    const controller=new AbortController(), {signal}=controller, took={read:0,decode:0,mesh:0};
    running.set(id,controller);
    let tries=0, network=0;
    const pause=ms=>new Promise(done=>{const over=()=>{clearTimeout(timer);done();}, timer=setTimeout(over,ms);signal.addEventListener('abort',over,{once:true});});
    try{
      for(;;){
        try{
          let bytes=recall(url), since=performance.now();
          if(!bytes){bytes=await read(url,{signal,priority,reload:tries>0});network+=bytes.length;}
          signal.throwIfAborted();
          took.read+=performance.now()-since;since=performance.now();
          let tile;
          // What the way has damaged may come whole the next time.
          try{tile=decodeTile(bytes);}catch(error){throw Object.assign(error,{again:true});}
          if(!cache.has(url))keep(url,bytes,maxCached);
          took.decode=performance.now()-since;since=performance.now();
          const drawn=mesh?tileMesh(tile):undefined, {heights:grid,...rest}=tile;
          took.mesh=performance.now()-since;
          const answer={id,tile:heights?tile:rest,...(drawn?{mesh:drawn}:{}),took,network,tries,size:bytes.length};
          post(answer,[...(heights?[grid.buffer]:[]),...(drawn?[drawn.positions.buffer,drawn.normals.buffer]:[])]);
          return;
        }catch(error){
          if(signal.aborted||!error?.again||tries>=retries)throw error;
          await pause(backoff*2**tries++);
          signal.throwIfAborted();
        }
      }
    }catch(error){post({id,error:said(error),aborted:signal.aborted,network,tries},[]);}
    finally{running.delete(id);}
  };
}
