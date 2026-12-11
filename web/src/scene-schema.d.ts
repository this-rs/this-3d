import type {AssetCatalog} from './asset-catalog.js';

type NodeTransform={id:string;parent?:string;position?:[number,number,number];
  rotation?:[number,number,number];quaternion?:[number,number,number,number];
  scale?:number|[number,number,number];label?:string;visible?:boolean;castsShadow?:boolean;receivesShadow?:boolean};
export type SceneAssetNode=NodeTransform&{asset:string;primitive?:never;mesh?:never;material?:never};
export type SceneV2 = {version:'2';title?:string;caption?:string;nodes:unknown[];
  camera?:object;lights?:object[];materials?:object[];textures?:object[]};
export type SceneAssetOptions={assetCatalog?:AssetCatalog};
export function validateSceneV2(source:unknown,options?:SceneAssetOptions):SceneV2;
