import {LoadingManager} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {inspectLocalGlb} from './asset-catalog.js';

/**
 * Decode a fresh Three instance from catalog-owned GLB bytes.
 * Approved GLBs contain no URI fields. Three may use local blob: URLs to
 * decode embedded PNGs; the loading manager rejects every other URL.
 */
export async function loadAssetGlb(catalog,id){
  const metadata=catalog.metadata(id);
  if(!metadata)throw new TypeError('Unknown asset ID');
  const bytes=catalog.read(id);
  inspectLocalGlb(bytes);
  const manager=new LoadingManager();
  manager.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw new TypeError('Only local embedded resources are allowed');
    return url;
  });
  const result=await new GLTFLoader(manager).parseAsync(bytes,'');
  if(result.animations.length!==metadata.clips.length||
     result.animations.some((clip,i)=>clip.name!==metadata.clips[i]))
    throw new TypeError('Decoded animation names do not match approved catalog');
  return result;
}
