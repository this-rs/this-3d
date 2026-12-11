import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=480,height=300;
const canvas=document.querySelector('canvas'),overlay=document.querySelector('#labels');
const status=document.querySelector('[role=status]');
const source=ids=>({version:'2',
  camera:{kind:'orthographic',position:[.4,1.8,5],target:[0,.75,0],left:-2,right:2,bottom:-1.25,top:1.25},
  lights:[{kind:'ambient',intensity:3}],
  nodes:ids.map((id,i)=>({id,asset:'witness-banner',label:id,position:[i*1.1,0,0]})),
});
const labels=()=>[...overlay.querySelectorAll('[data-scene-label]')].map(e=>e.dataset.sceneLabel);
async function pixels(view,gl){
  view.render();
  const data=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,data);
  let red=0,amber=0;
  for(let i=0;i<data.length;i+=4)if(data[i]>160&&data[i+2]<125&&data[i]>data[i+1]+15){
    if(data[i+1]<110)red++;
    else amber++;
  }
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  return {red,amber,sha256:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')};
}
async function run(audit){
  const assetCatalog=await createAssetCatalog([{
    id:'witness-banner',bytes:makeBanner(),
    sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
    license:'CC0-1.0',provenance:'Original synthetic asset for this-3d browser witness',
  }]);
  const controller=new AbortController(),reason=new Error('Requester chose a newer view');
  const pending=mountSceneV2WithAssets(canvas,source(['stale-a','stale-b','stale-c']),
    {assetCatalog,overlay,signal:controller.signal}).then(
    view=>({view,outcome:'mounted'}),
    error=>({outcome:'rejected',sameReason:error===reason,message:String(error.message)}),
  );
  let successor,older;
  try{
    await Promise.race([audit.paused,pending.then(()=>{throw new Error('Older mount completed before decode gate');})]);
    const staged={labels:labels(),audit:audit.read()};
    controller.abort(reason);
    const aborted={labels:labels(),audit:audit.read()};
    // The newer request is allowed to mount while the canceled producer
    // is still holding its bitmap result.
    successor=await mountSceneV2WithAssets(canvas,source(['successor']),{assetCatalog,overlay});
    successor.resize(width,height);
    const gl=canvas.getContext('webgl2');
    const before={labels:labels(),audit:audit.read(),pixels:await pixels(successor,gl)};
    audit.release();
    older=await pending;
    const after={labels:labels(),audit:audit.read(),pixels:await pixels(successor,gl)};
    const {view,...oldResult}=older;
    view?.dispose();
    successor.dispose();successor=null;
    const disposed={labels:labels(),audit:audit.read()};
    const result={staged,aborted,before,after,oldResult,disposed};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    audit.release();
    const completion=older??await pending;
    completion.view?.dispose();
    successor?.dispose();
  }
}

window.assetMountCancel={prepareModules:()=>import('../../src/asset-three.js'),run};
