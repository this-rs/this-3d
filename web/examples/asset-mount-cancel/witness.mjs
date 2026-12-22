import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=480,height=300;
const canvas=document.querySelector('canvas'),overlay=document.querySelector('#labels');
const status=document.querySelector('[role=status]');
// Three assets, a picture each: placements that share one would decode it once.
const pictures={'witness-second':'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFUlEQVR42mPQiLojt6qCAYg1ou4AACKWBT1qebqOAAAAAElFTkSuQmCC',
  'witness-third':'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR42mOYZnMCCBiAeJrNCQA25gflwOT8swAAAABJRU5ErkJggg=='};
const approved={'witness-banner':'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
  'witness-second':'898702ecf1d59a78d01e2bb27737eb77a6ea345ea447a65424fd127808f1e7d7','witness-third':'076b0f96d711d56ef09396b7dca7f810d9384e278146839bde08cf18ba10596b'};
const source=ids=>({version:'2',
  camera:{kind:'orthographic',position:[.4,1.8,5],target:[0,.75,0],left:-2,right:2,bottom:-1.25,top:1.25},
  lights:[{kind:'ambient',intensity:3}],
  nodes:ids.map((id,i)=>({id,asset:Object.keys(approved)[i],label:id,position:[i*1.1,0,0]})),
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
  const assetCatalog=await createAssetCatalog(Object.entries(approved).map(([id,sha256])=>({
    id,sha256,bytes:makeBanner(pictures[id]?{imageBytes:Uint8Array.from(atob(pictures[id]),c=>c.charCodeAt(0))}:{}),
    license:'CC0-1.0',provenance:'Original synthetic asset for this-3d browser witness',
  })));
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
