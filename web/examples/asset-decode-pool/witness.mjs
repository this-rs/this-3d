import * as scenes from '../../src/scene-v2.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=320,height=200;
const canvasA=document.querySelector('#a'),canvasB=document.querySelector('#b');
const status=document.querySelector('[role=status]');
const source=asset=>({version:'2',
  camera:{kind:'orthographic',position:[.4,1.8,5],target:[0,.75,0],left:-2,right:2,bottom:-1.25,top:1.25},
  lights:[{kind:'ambient',intensity:3}],nodes:[{id:'banner',asset}],
});
function checker(view,canvas){
  view.resize(width,height);view.render();
  const gl=canvas.getContext('webgl2'),data=new Uint8Array(width*height*4);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,data);
  let red=0,amber=0;
  for(let i=0;i<data.length;i+=4)if(data[i]>160&&data[i+2]<125&&data[i]>data[i+1]+15){
    if(data[i+1]<110)red++;
    else amber++;
  }
  return {red,amber};
}
async function waitFor(predicate){
  const limit=performance.now()+8000;
  while(!predicate()){
    if(performance.now()>limit)throw new Error('Pool queue did not reach expected state');
    await new Promise(resolve=>requestAnimationFrame(resolve));
  }
}
async function run(phase,audit){
  if(phase==='pool'&&typeof scenes.createAssetDecodePool!=='function')return {available:false};
  const assetCatalog=await createAssetCatalog([
    {id:'checker',bytes:makeBanner(),sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
      license:'CC0-1.0',provenance:'Original synthetic checker'},
    {id:'broken',bytes:makeBanner({brokenImage:true}),sha256:'d228563036ec90a93e2979a45068d3c299fb8f032f76e94cf752dc632b9b35ee',
      license:'CC0-1.0',provenance:'Original synthetic checker with broken PNG'},
  ]);
  const decodePool=phase==='pool'?scenes.createAssetDecodePool({maxInFlight:1,maxQueued:1}):undefined;
  const stats=()=>decodePool?.stats()??null;
  const owners=[],requests=[];
  function mount(canvas,asset='checker',signal){
    const promise=scenes.mountSceneV2WithAssets(canvas,source(asset),{assetCatalog,decodePool,signal}).then(
      view=>{owners.push(view);return {view,outcome:'mounted'};},
      error=>({outcome:'rejected',name:error.name,message:String(error.message),reason:error}),
    );
    requests.push(promise);return promise;
  }
  const compact=({view,reason,...result},expected)=>expected?{...result,sameReason:reason===expected}:result;
  const first=new AbortController(),firstReason=new Error('Leave active request');
  const pending=mount(canvasA,'checker',first.signal);
  try{
    await Promise.race([audit.paused,pending.then(()=>{throw new Error('First mount completed before decode gate');})]);
    let result;
    if(!decodePool){
      const other=await mount(canvasB);
      result={available:true,phase,pixels:checker(other.view,canvasB),during:audit.read()};
      audit.release();
      if((await pending).outcome!=='mounted')throw new Error('Unpooled control first mount failed');
    }else{
      const queued=new AbortController(),queuedReason=new Error('Leave queue');
      const waiting=mount(canvasB,'checker',queued.signal);
      await waitFor(()=>stats().queued===1);
      const full={pool:stats(),audit:audit.read()};
      const overflow=compact(await mount(canvasB));
      queued.abort(queuedReason);
      const canceledQueued=compact(await waiting,queuedReason);
      const afterQueued={pool:stats(),audit:audit.read()};
      const fault=mount(canvasB,'broken');
      await waitFor(()=>stats().queued===1);
      first.abort(firstReason);
      const afterActiveAbort={pool:stats(),audit:audit.read()};
      audit.release();
      const canceledActive=compact(await pending,firstReason),rejectedDecode=compact(await fault);
      const afterError={pool:stats(),audit:audit.read()};
      const restored=await mount(canvasB);
      const pixels=checker(restored.view,canvasB);
      result={available:true,phase,full,overflow,canceledQueued,afterQueued,afterActiveAbort,canceledActive,
        rejectedDecode,afterError,pixels,finished:{pool:stats(),audit:audit.read()}};
    }
    for(const view of owners.splice(0))view.dispose();
    result.disposed=audit.read();
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    audit.release();
    await Promise.all(requests);
    for(const view of owners) view.dispose();
  }
}
window.assetPoolWitness={prepareModules:()=>import('../../src/asset-three.js'),run};
