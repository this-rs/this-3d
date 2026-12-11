import type {GLTF} from 'three/addons/loaders/GLTFLoader.js';
import type {AssetCatalog} from './asset-catalog.js';
export function loadAssetGlb(catalog:AssetCatalog,id:string):Promise<GLTF>;
