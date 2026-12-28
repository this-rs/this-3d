// The map owns per-viewer offscreen pages. Only an idle renderer can be
// recycled. The next frame carries the viewer's last confirmed position.
export function createSessions(open,{limit=3,idleMs=180000,timeoutMs=60000,prepare}={}){
  const slots=new Map();
  let spare;
  function dispose(slot){
    slot.closed=true;
    clearTimeout(slot.expiry);
    slot.cancel?.();
    slot.page?.close().catch(()=>{});
  }
  async function acquire(slot){
    const page=await open();
    // The viewer may have left while Playwright was creating the page.
    if(slot.closed){await page.close();return;}
    slot.page=page;
    // Take ownership before injecting the bundle, which can itself hang.
    if(prepare)await prepare(page);
    return page;
  }
  function drop(id,slot){
    if(!slot||slots.get(id)!==slot)return;
    slots.delete(id);
    dispose(slot);
  }
  function discard(slot){
    if(spare!==slot)return;
    spare=undefined;
    dispose(slot);
  }
  // The spare has the same lifetime bounds as a viewer's page. A first
  // visitor can take ownership even while its shaders are compiling.
  function prime(initialise){
    if(spare||slots.size>=limit)return;
    const slot=spare={};
    slot.expiry=setTimeout(()=>discard(slot),timeoutMs).unref();
    slot.ready=acquire(slot).then(async page=>{
      if(!page||slot.closed)return;
      await initialise(page);
      if(spare===slot){
        clearTimeout(slot.expiry);
        slot.expiry=setTimeout(()=>discard(slot),idleMs).unref();
      }
    }).catch(error=>{
      if(slot.closed)return;
      if(spare===slot)discard(slot);
      else{
        // A claimed warm-up failed. Let the viewer open a fresh page.
        slot.page?.close().catch(()=>{});
        slot.page=undefined;
      }
      throw error;
    });
    return slot.ready;
  }
  function close(){
    if(spare)discard(spare);
    for(const [id,slot] of slots)drop(id,slot);
  }
  async function render(state){
    const {id}=state;
    let slot=slots.get(id);
    if(slot?.busy)return {status:429};
    if(!slot){
      if(slots.size>=limit){
        // Completed frames move to the end of the map. A heartbeat or
        // a rejected duplicate must not keep an idle page at the front
        // of the priority queue.
        const idle=Array.from(slots).find(([,candidate])=>!candidate.busy);
        if(!idle)return {status:503};
        drop(...idle);
      }
      slot=spare??{};
      spare=undefined;
      slots.set(id,slot);
    }
    slot.busy=true;
    clearTimeout(slot.expiry);
    // Closing a page need not settle an outstanding open or evaluate.
    // Bound the caller's wait independently of the browser teardown.
    const cancelled=new Promise(resolve=>{slot.cancel=()=>resolve({status:504});});
    const timeout=setTimeout(()=>drop(id,slot),timeoutMs);
    async function draw(){
      if(slot.ready){
        await slot.ready.catch(()=>{});
        slot.ready=undefined;
      }
      if(!slot.closed&&!slot.page)await acquire(slot);
      if(slot.closed)return {status:504};
      const {meta,png}=await slot.page.evaluate(s=>globalThis.renderNadir(s),state);
      if(slots.get(id)!==slot)return {status:504};
      slots.delete(id);
      slots.set(id,slot);
      slot.expiry=setTimeout(()=>drop(id,slot),idleMs).unref();
      return {status:200,meta,png};
    }
    try{
      return await Promise.race([draw(),cancelled]);
    }catch(error){
      if(slots.get(id)!==slot)return {status:504};
      drop(id,slot);
      throw error;
    }finally{
      clearTimeout(timeout);
      slot.cancel=undefined;
      slot.busy=false;
    }
  }
  return {render,prime,close,release:id=>drop(id,slots.get(id))};
}
