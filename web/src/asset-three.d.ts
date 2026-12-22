import type {Source} from 'three';
import type {GLTF} from 'three/addons/loaders/GLTFLoader.js';
import type {AssetCatalog} from './asset-catalog.js';
/**
 * Assets loaded with the same `pictures`, a Map of the caller's, share the ones they embed in common: decoded once, and
 * uploaded once for each way of reading them. Each asset is still disposed of on its own.
 */
export function loadAssetGlb(catalog:AssetCatalog,id:string,options?:{pictures?:Map<string,Source>}):Promise<GLTF>;
