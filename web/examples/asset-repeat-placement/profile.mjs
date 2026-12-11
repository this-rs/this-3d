import {ASSET_LIMITS,createAssetCatalog} from '../../src/asset-catalog.js';
import {loadAssetGlb} from '../../src/asset-three.js';
import {disposeAssetRoots} from '../../src/asset-scene-resources.js';
import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {makeProfileRig,rigProfile} from '../loaded-glb-profile/rig.mjs';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=720,height=400;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const repeat=6;
const record={id:rigProfile.id,bytes:makeProfileRig(),
  sha256:'0a53c33a03b845f325b05e84e63ac31bc858d47001d3bed793820f2c842a74ea',
  license:'CC0-1.0',provenance:'Original synthetic checker cloth profile geometry'};
const corrupt={id:'broken-banner',bytes:makeBanner({brokenImage:true}),
  sha256:'d228563036ec90a93e2979a45068d3c299fb8f032f76e94cf752dc632b9b35ee',
  license:'CC0-1.0',provenance:'Original synthetic PNG with invalid compressed contents'};
async function failure(fn){
  try{await fn();return null;}catch(error){return {name:error.name,message:error.message};}
}

async function run(audit=()=>null){
  const tooWide=await failure(()=>createAssetCatalog([],{bytes:ASSET_LIMITS.bytes+1}));
  const catalog=await createAssetCatalog([record,corrupt],{assets:2,imageSide:128});
  const readCopy=catalog.read(record.id);
  new Uint8Array(readCopy).fill(0);
  const scene={version:'2',camera:{kind:'orthographic',position:[0,0,10],target:[0,0,0],
    left:-11,right:11,bottom:-4,top:4},lights:[{kind:'ambient',intensity:3}],nodes:
    Array.from({length:repeat},(_,i)=>({id:'cloth-'+i,asset:record.id,position:[(i%3)*5-5,i<3?1:-2,0]}))};
  const view=await mountSceneV2WithAssets(canvas,scene,{assetCatalog:catalog});
  let badRead=false;
  const structural=Object.freeze({
    metadata:id=>catalog.metadata(id),
    read:id=>badRead?catalog.read(id).slice(0,20):catalog.read(id),
  });
  try{
    view.resize(width,height);view.render();
    const gl=canvas.getContext('webgl2'),pixels=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let warm=0;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i]>160&&pixels[i+2]<125)warm++;
    const rigs=[...view.assets.values()].map(({root})=>root.getObjectByName('Cloth'));
    const unique=read=>new Set(rigs.map(read)).size;
    const ownership={geometry:unique(mesh=>mesh.geometry),
      skeleton:unique(mesh=>mesh.skeleton),material:unique(mesh=>mesh.material),
      bitmap:unique(mesh=>mesh.material.map.image)};
    const active=audit(),footprint=view.footprint;
    view.dispose();const released=audit();

    const opened=await loadAssetGlb(structural,record.id);
    disposeAssetRoots(opened.scenes);
    badRead=true;
    const changedSupplier=await failure(()=>loadAssetGlb(structural,record.id));
    const broken=[];
    for(let i=0;i<2;i++)broken.push(await failure(()=>loadAssetGlb(catalog,corrupt.id)));
    const finished=audit();
    const result={repeat,warm,ownership,footprint,active,released,finished,tooWide,changedSupplier,broken};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{view.dispose();}
}
window.assetRepeatPlacement={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
