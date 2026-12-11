import type {Object3D} from 'three';
export type AssetLodLevel = {id:string;node:Object3D;from:number};
export function createAssetLod(visualRoot:Object3D,levels:AssetLodLevel[],options?:{hysteresis?:number}):{
  sample(distance:number):{id:string;previous?:string;changed:boolean};
  dispose():void;
};
