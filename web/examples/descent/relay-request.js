// Only explicit refusals are safe to replay. A lost response might already
// have advanced the walker on the server.
export async function fetchFrame(state,signal,waiting,request=fetch){
  const frame=new AbortController();
  const abort=()=>frame.abort(signal.reason);
  const timeout=setTimeout(()=>frame.abort(new DOMException('Relay timeout','TimeoutError')),70000);
  signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();
  try{
    return await send(JSON.stringify(state),frame.signal,waiting,request);
  }finally{
    clearTimeout(timeout);
    signal.removeEventListener('abort',abort);
  }
}

async function send(body,signal,waiting,request){
  const init={method:'POST',headers:{'Content-Type':'application/json'},body,signal};
  for(let attempt=0;;attempt++){
    const response=await request('/nadir-frame',init);
    if(response.status===429||response.status===503){
      if(attempt===4)throw Error('Tous les moteurs de rendu sont occupés.');
      waiting(attempt+1);
      await new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(signal.reason);};
        const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},1000);
        signal.addEventListener('abort',abort,{once:true});
        if(signal.aborted)abort();
      });
      continue;
    }
    if(!response.ok)throw Error('Le serveur de rendu a répondu HTTP '+response.status+'.');
    if(!response.headers.get('Content-Type')?.startsWith('image/png')||!response.headers.has('X-Nadir'))
      throw Error('Le relais n’a pas envoyé une image de la scène.');
    const meta=JSON.parse(response.headers.get('X-Nadir'));
    return {meta,blob:await response.blob()};
  }
}
