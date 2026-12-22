import {createAssetCatalog} from '../../src/asset-catalog.js';
import {loadAssetGlb} from '../../src/asset-three.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {makeBanner} from '../asset-witness/banner.mjs';

function unpack(bytes){
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),n=dv.getUint32(12,true);
  return {doc:JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+n))),
    bin:bytes.subarray(28+n)};
}
// Another picture than the first: the same bytes twice would be decoded once.
const secondPicture='iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFUlEQVR42mPQiLojt6qCAYg1ou4AACKWBT1qebqOAAAAAElFTkSuQmCC';
function fixture(broken){
  const {doc,bin}=unpack(makeBanner());
  const other=unpack(makeBanner(broken?{brokenImage:true}:{imageBytes:Uint8Array.from(atob(secondPicture),c=>c.charCodeAt(0))}));
  const imageView=other.doc.bufferViews[other.doc.images[0].bufferView];
  const image=other.bin.subarray(imageView.byteOffset,imageView.byteOffset+imageView.byteLength);
  const padded=(image.length+3)&~3;
  doc.images.push({mimeType:'image/png',bufferView:doc.bufferViews.length});
  doc.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:image.length});
  doc.textures.push({sampler:0,source:1});
  doc.materials[0].normalTexture={index:1};
  doc.buffers[0].byteLength=bin.length+padded;
  const json=new TextEncoder().encode(JSON.stringify(doc));
  const n=(json.length+3)&~3,offset=28+n;
  const bytes=new Uint8Array(offset+bin.length+padded),dv=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,n,0x4e4f534a].forEach((value,i)=>dv.setUint32(i*4,value,true));
  bytes.fill(32,20,20+n);bytes.set(json,20);
  dv.setUint32(offset-8,bin.length+padded,true);dv.setUint32(offset-4,0x004e4942,true);
  bytes.set(bin,offset);bytes.set(image,offset+bin.length);
  return bytes;
}
const approvals={
  valid:'9bc0f492bdc0225f03788aa82fa8f0b50ec2c3aed1d5d894b9831681f07389e0',
  broken:'df296174fce5daf2b60d0748b396c9fd59ee9715dfd544d4f3f5416d7f9a4988',
};
async function run({broken,throughScene}){
  const bytes=fixture(broken),sha256=approvals[broken?'broken':'valid'];
  const id='synthetic-two-image';
  const catalog=await createAssetCatalog([{id,sha256,bytes,license:'CC0-1.0',provenance:'Original synthetic GLB fixture'}]);
  const images=[],urls=new Set();
  // Observe actual browser objects, not a decoder mock. These wrappers
  // are test-only; the library does not intercept browser globals.
  const native={create:URL.createObjectURL,revoke:URL.revokeObjectURL,decode:window.createImageBitmap};
  let creations=0,revocations=0,failures=0,failure=null;
  URL.createObjectURL=function(value){
    const url=native.create.call(URL,value);urls.add(url);creations++;return url;
  };
  URL.revokeObjectURL=function(url){
    native.revoke.call(URL,url);if(urls.delete(url))revocations++;
  };
  window.createImageBitmap=async function(...args){
    try{
      const image=await native.decode.apply(window,args);
      images.push(image);return image;
    }catch(error){failures++;throw error;}
  };
  try{
    if(throughScene){
      const built=await buildSceneV2WithAssets({version:'2',nodes:[{id:'one',asset:id}]},{assetCatalog:catalog});
      built.dispose();
    }else{
      const value=await loadAssetGlb(catalog,id);
      if(!broken)throw new Error('Use scene API for the success control');
      value.scene.clear();
    }
  }catch(error){failure=String(error.message);}
  finally{
    URL.createObjectURL=native.create;URL.revokeObjectURL=native.revoke;window.createImageBitmap=native.decode;
  }
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));

  const result={broken,throughScene,metadata:catalog.metadata(id),failure,
    bitmap:{decoded:images.length,failed:failures,sizes:images.map(i=>[i.width,i.height]),
      closed:images.filter(i=>i.width===0&&i.height===0).length},
    blob:{creations,revocations,remaining:urls.size}};
  for(const image of images)image.close();
  for(const url of urls)native.revoke.call(URL,url);
  document.querySelector('[role=status]').textContent=JSON.stringify(result,null,2);
  return result;
}
window.partialAssetCleanup={run};
