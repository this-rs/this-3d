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
async function run(audit,phase){
  const assetCatalog=await createAssetCatalog([
    {id:'checker',bytes:makeBanner(),sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
      license:'CC0-1.0',provenance:'Original synthetic checker'},
  ]);
  if(phase==='resident')return runResidency(audit,assetCatalog);
  const overlay=document.createElement('div');
  document.body.append(overlay);
  const old=await scenes.mountSceneV2WithAssets(canvasA,source('checker'),{overlay,assetCatalog});
  const rich=source('checker');
  rich.textures=[{id:'floor-tex',kind:'procedural',procedural:{type:'checker',colorA:'303030',colorB:'505050'}}];
  rich.materials=[{id:'floor-mat',baseColorTexture:'floor-tex'}];
  rich.nodes.push({id:'floor',primitive:{kind:'plane',width:4,depth:4},material:'floor-mat',label:'Candidate'});
  let probe,admitted,unexpected;
  try{
    const before=checker(old,canvasA);
    probe=await scenes.buildSceneV2WithAssets(rich,{assetCatalog});
    const exact=probe.footprint,oldFootprint=old.footprint;
    probe.dispose();
    const rejection={};
    for(const key of Object.keys(exact??{})){
      try{
        unexpected=await scenes.mountSceneV2WithAssets(canvasA,rich,
          {overlay,assetCatalog,limits:{...exact,[key]:exact[key]-1}});
        rejection[key]={name:'Accepted'};
        unexpected.dispose();unexpected=undefined;
      }catch(error){rejection[key]={name:error.name,message:error.message};}
    }
    const after=checker(old,canvasA),afterReject=audit.read(),labels=overlay.childElementCount;
    admitted=await scenes.mountSceneV2WithAssets(canvasB,rich,{assetCatalog,limits:exact});
    const equal=admitted.footprint,pixels=checker(admitted,canvasB);
    const frozen=Object.isFrozen(equal);
    admitted.dispose();old.dispose();
    const result={before,after,oldFootprint,exact,equal,frozen,rejection,afterReject,labels,pixels,disposed:audit.read()};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{unexpected?.dispose();probe?.dispose();admitted?.dispose();old.dispose();overlay.remove();}
}
async function runResidency(audit,assetCatalog){
  if(typeof scenes.createAssembledSceneResidency!=='function')return {available:false};
  const doc=source('checker');
  doc.nodes[0].label='Banner';
  doc.nodes.push({id:'indicator',position:[-1,-1,0],label:'Indicator',primitive:{kind:'sphere',radius:.1}});
  const options={assetCatalog,limits:{sourceTexels:4}};
  const controlA=await scenes.buildSceneV2WithAssets(doc,options);
  const controlB=await scenes.buildSceneV2WithAssets(doc,options);
  const individual=[controlA.footprint,controlB.footprint];
  controlA.dispose();controlB.dispose();

  const residency=scenes.createAssembledSceneResidency({sourceTexels:4});
  const old=await scenes.mountSceneV2WithAssets(canvasA,doc,{...options,residency});
  let replacement;
  const overlay=document.createElement('div');
  try{
    const before=checker(old,canvasA),retained=residency.stats();
    const reject=await scenes.mountSceneV2WithAssets(canvasA,doc,{...options,residency,overlay}).then(
      accepted=>{accepted.dispose();return 'accepted';},error=>error.message);
    const after=checker(old,canvasA),blocked=residency.stats(),deniedBitmaps=audit.read().sizes;
    const afterRejectLabels=overlay.childElementCount;
    old.dispose();
    const empty=residency.stats();

    // Throw on a second real DOM append after the renderer, restore listener and
    // first label exist. Track precisely the restore listeners on this canvas.
    const add=canvasB.addEventListener,remove=canvasB.removeEventListener;
    const restores=new Set();
    canvasB.addEventListener=function(type,listener,...args){
      if(type==='webglcontextrestored')restores.add(listener);
      return add.call(this,type,listener,...args);
    };
    canvasB.removeEventListener=function(type,listener,...args){
      if(type==='webglcontextrestored')restores.delete(listener);
      return remove.call(this,type,listener,...args);
    };
    const fault=new Error('Synthetic host overlay failure');
    const failing=document.createElement('div'),append=failing.append;
    failing.append=function(...args){
      append.apply(this,args);
      if(this.childElementCount===2)throw fault;
    };
    const sameError=await scenes.mountSceneV2WithAssets(canvasB,doc,{...options,residency,overlay:failing}).then(
      accepted=>{accepted.dispose();return false;},error=>error===fault);
    const rollback={sameError,labels:failing.childElementCount,restoreListeners:restores.size,
      stats:residency.stats(),bitmaps:audit.read().sizes};
    replacement=await scenes.mountSceneV2WithAssets(canvasB,doc,{...options,residency,overlay});
    const recovered={stats:residency.stats(),pixels:checker(replacement,canvasB),labels:overlay.childElementCount};
    replacement.dispose();replacement.dispose();
    return {available:true,individual,before,after,retained,blocked,reject,afterRejectLabels,
      deniedBitmaps,empty,rollback,recovered,final:residency.stats(),disposed:audit.read()};
  }finally{old.dispose();replacement?.dispose();}
}
window.assetAssembledWitness={prepareModules:()=>import('../../src/asset-three.js'),run};
