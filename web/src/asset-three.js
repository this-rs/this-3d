import {LoadingManager,Texture} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {inspectLocalGlb,isAssetCatalog} from './asset-catalog.js';
import {disposeAssetRoots,holdPictures,pictureOpen} from './asset-scene-resources.js';
import {boundFigures} from './figure-bounds.js';

// What identifies each picture embedded in an approved GLB: a digest of its own bytes, by image index. An approved
// catalog never changes, so its assets are digested once whatever the number of their placements.
const digests=new WeakMap();
async function digest(bytes){
  const view=new DataView(bytes), jsonLength=view.getUint32(12,true);
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,jsonLength)));
  return Promise.all((doc.images??[]).map(async({bufferView})=>{
    const {byteOffset=0,byteLength}=doc.bufferViews[bufferView];
    const digest=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes,28+jsonLength+byteOffset,byteLength));
    return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  }));
}
function pictureKeys(catalog,id,bytes){
  if(!isAssetCatalog(catalog))return digest(bytes);
  if(!digests.has(catalog))digests.set(catalog,new Map());
  const known=digests.get(catalog);
  if(!known.has(id))known.set(id,digest(bytes));
  return known.get(id);
}
// Two assets that embed the same picture show one: its bytes are decoded once, and Three uploads a Source once for
// each way of reading it (colour or data, wrap, filter), whatever the number of textures over it. It is closed with
// the last asset that shows it, and decoded again if one comes after that.
const sharedPictures=(held,decoded,keys)=>parser=>({name:'this.shared-pictures',
  loadTexture(index){
    const image=parser.json.textures[index].source, key=keys[image], kept=held.get(key);
    const known=kept&&pictureOpen(kept)?kept:decoded.get(key);
    if(!known){
      const first=parser.loadTextureImage(index,image,parser.textureLoader);
      decoded.set(key,first.then(texture=>texture?.source));
      return first;
    }
    return Promise.resolve(known).then(source=>{
      if(!source)return null;
      // The loader copies the texture it holds for an image. Given one over the shared source it decodes nothing, and
      // the copies, which each announce a change of the source, must not have it uploaded again.
      const {version}=source, shown=new Texture();
      shown.source=source;
      parser.sourceCache[image]=Promise.resolve(shown);
      return parser.loadTextureImage(index,image,parser.textureLoader).then(texture=>{source.version=version;return texture;});
    });
  }});

/**
 * Decode a fresh Three instance from catalog-owned GLB bytes.
 * Approved GLBs contain no URI fields. Three may use local blob: URLs to
 * decode embedded PNGs; the loading manager rejects every other URL.
 * Assets loaded with the same `pictures`, a Map of the caller's, share the
 * pictures they have in common. Each is still disposed of on its own.
 */
export async function loadAssetGlb(catalog,id,{pictures:held}={}){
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
  const loader=new GLTFLoader(manager), decoded=new Map();
  if(held&&metadata.texturePixels)loader.register(sharedPictures(held,decoded,await pictureKeys(catalog,id,bytes)));
  try{
    result=await loader.parseAsync(bytes,'');
  }catch(error){
    if(embeddedDecodeFailed)throw decodeError();
    throw error;
  }
  // A resolved parse hands us ownership even when an embedded texture failed
  // and Three filled its map with null. Dispose successful sibling resources
  // before rejecting. If parsing itself rejects, no result graph is available.
  for(const root of result.scenes)holdPictures(boundFigures(root));
  try{
    if(embeddedDecodeFailed)throw decodeError();
    if(result.animations.length!==metadata.clips.length||
       result.animations.some((clip,i)=>clip.name!==metadata.clips[i]))
      throw new TypeError('Decoded animation names do not match approved catalog');
    // Kept only once the whole asset is good: a refused one closes the pictures it decoded.
    for(const [key,source] of decoded)held.set(key,await source);
    return result;
  }catch(error){
    disposeAssetRoots(result.scenes);
    throw error;
  }
}
