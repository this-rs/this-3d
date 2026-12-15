import type {AssetCatalog} from './asset-catalog.js';
import type {SceneEffect} from './scene-effects-schema.js';

/** Local dimensions in metres. Capsule halfHeight excludes the hemispheres. */
export type ScenePrimitive =
  | {kind:'box';width?:number;height?:number;depth?:number}
  | {kind:'sphere';radius?:number}
  | {kind:'cylinder';radius?:number;height?:number}
  | {kind:'capsule';radius?:number;halfHeight?:number}
  | {kind:'plane';width?:number;depth?:number}
  | {kind:'quad';width?:number;height?:number}
  | {kind:'arrow';length?:number;radius?:number};

type NodeTransform={id:string;parent?:string;position?:[number,number,number];
  rotation?:[number,number,number];quaternion?:[number,number,number,number];
  scale?:number|[number,number,number];label?:string;visible?:boolean;castsShadow?:boolean;receivesShadow?:boolean};
export type SceneAssetNode=NodeTransform&{asset:string;primitive?:never;mesh?:never;material?:never};
export type SceneColor = string | readonly [number,number,number];
export type SceneMaterial = {
  id:string; baseColor?:SceneColor; baseColorTexture?:string;
  metallic?:number; roughness?:number; opacity?:number; alphaCutoff?:number;
  emissive?:SceneColor; emissiveIntensity?:number; doubleSided?:boolean;
  /** Index of refraction, 1..2.333. Defaults to 1.5. */
  ior?:number;
  /** 0..1. Positive transmission requires opacity 1, metallic 0 and alphaCutoff 0. */
  transmission?:number;
  /** Local thickness in metres for Three.js transmission. Zero is a thin sheet. */
  thickness?:number;
} & (
  {attenuationColor?:never; attenuationDistance?:never} |
  /** Fraction of light transmitted after travelling attenuationDistance world metres. */
  {attenuationColor:SceneColor; attenuationDistance:number; thickness:number; transmission:number}
);
export type SceneV2 = {version:'2';title?:string;caption?:string;nodes:unknown[];
  camera?:object;lights?:object[];materials?:SceneMaterial[];textures?:object[];
  /** Optional visual effects, at most 64. See scene-effects-schema.d.ts. */
  effects?:SceneEffect[]};
export type SceneAssetOptions={assetCatalog?:AssetCatalog};
export function validateSceneV2(source:unknown,options?:SceneAssetOptions):SceneV2;
