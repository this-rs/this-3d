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
export type SceneVec3=readonly [number,number,number];
export type SceneSky={mode?:'gradient'|'procedural'|'color';zenith?:SceneColor;horizon?:SceneColor;ground?:SceneColor;
  sunDirection?:SceneVec3;sunIntensity?:number;/** 1..20, procedural mode only. */turbidity?:number};
export type SceneFog={mode?:'none'|'linear'|'exp'|'exp2'|'height';color?:SceneColor;near?:number;far?:number;
  density?:number;heightFalloff?:number};
/** Atmosphere and renderer-level look. Every field is optional. */
export type SceneEnvironment={sky?:SceneSky;fog?:SceneFog;/** 0.1..4 */exposure?:number;
  toneMapping?:'none'|'linear'|'reinhard'|'aces'|'neutral'|'agx';
  environmentLighting?:{intensity?:number;source?:'sky'|'none'}};
/** Screen-space effects. A present block enables the effect. */
export type ScenePost={
  bloom?:{strength?:number;radius?:number;threshold?:number};
  ssao?:{radius?:number;intensity?:number;samples?:number};
  vignette?:{strength?:number};
  grading?:{saturation?:number;contrast?:number;brightness?:number;temperature?:number;tint?:number};
  grain?:{strength?:number};
  outline?:{color?:SceneColor;width?:number};
  dof?:{focus?:number;aperture?:number;maxBlur?:number};
  motionBlur?:{strength?:number}};
export type SceneShadow={mapSize?:number;softness?:number;bias?:number;cascades?:1|2|3|4};
export type SceneLight=
  | {kind:'ambient';color?:SceneColor;intensity?:number}
  | {kind:'directional';direction:SceneVec3;color?:SceneColor;intensity?:number;castsShadow?:boolean;shadowExtent?:number;shadow?:SceneShadow}
  | {kind:'point';position?:SceneVec3;color?:SceneColor;intensity?:number;distance?:number;decay?:number}
  /** angle is the cone half-angle in degrees (1..90). */
  | {kind:'spot';direction:SceneVec3;position?:SceneVec3;color?:SceneColor;intensity?:number;angle?:number;penumbra?:number;distance?:number;decay?:number}
  | {kind:'hemisphere';skyColor?:SceneColor;groundColor?:SceneColor;intensity?:number};
export type SceneV2 = {version:'2';title?:string;caption?:string;nodes:unknown[];
  camera?:object;lights?:SceneLight[];materials?:SceneMaterial[];textures?:object[];
  environment?:SceneEnvironment;post?:ScenePost;
  /** Optional visual effects, at most 64. See scene-effects-schema.d.ts. */
  effects?:SceneEffect[]};
export type SceneAssetOptions={assetCatalog?:AssetCatalog};
export function validateSceneV2(source:unknown,options?:SceneAssetOptions):SceneV2;
