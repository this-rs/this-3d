import {LoadingManager} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {inspectLocalGlb,isAssetCatalog} from './asset-catalog.js';
import {disposeAssetRoots} from './asset-scene-resources.js';

/**
 * Decode a fresh Three instance from catalog-owned GLB bytes.
 * Approved GLBs contain no URI fields. Three may use local blob: URLs to
 * decode embedded PNGs; the loading manager rejects every other URL.
 */
export async function loadAssetGlb(catalog,id){
  const metadata=catalog.metadata(id);
  if(!metadata)throw new TypeError('Unknown asset ID');
  const bytes=catalog.read(id);
  // A native immutable catalog already inspected these exact bytes under
  // equal or tighter limits. Structural suppliers can change between calls.
  if(!isAssetCatalog(catalog))inspectLocalGlb(bytes);
  const manager=new LoadingManager();
  manager.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw new TypeError('Only local embedded resources are allowed');
    return url;
  });
  // GLTFLoader can report a failed image to the loading manager and still
  // resolve with a material missing its map. Treat that as a failed asset.
  let embeddedDecodeFailed=false;
  manager.onError=url=>{
    if(url.startsWith('blob:')){
      embeddedDecodeFailed=true;
      URL.revokeObjectURL(url);
    }
  };
  const decodeError=()=>new TypeError('GLB: failed to decode embedded texture for asset '+id);
  let result;
  try{
    result=await new GLTFLoader(manager).parseAsync(bytes,'');
  }catch(error){
    if(embeddedDecodeFailed)throw decodeError();
    throw error;
  }
  // A resolved parse hands us ownership even when an embedded texture failed
  // and Three filled its map with null. Dispose successful sibling resources
  // before rejecting. If parsing itself rejects, no result graph is available.
  try{
    if(embeddedDecodeFailed)throw decodeError();
    if(result.animations.length!==metadata.clips.length||
       result.animations.some((clip,i)=>clip.name!==metadata.clips[i]))
      throw new TypeError('Decoded animation names do not match approved catalog');
    return result;
  }catch(error){
    disposeAssetRoots(result.scenes);
    throw error;
  }
}
