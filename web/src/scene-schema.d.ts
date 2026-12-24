import type {AssetCatalog} from './asset-catalog.js';
import type {EffectLimits,SceneEffect} from './scene-effects-schema.js';

/** Local dimensions in metres. Capsule halfHeight excludes the hemispheres. */
export type ScenePrimitive =
  | {kind:'box';width?:number;height?:number;depth?:number}
  | {kind:'sphere';radius?:number}
  | {kind:'cylinder';radius?:number;height?:number}
  | {kind:'capsule';radius?:number;halfHeight?:number}
  | {kind:'plane';width?:number;depth?:number}
  | {kind:'quad';width?:number;height?:number}
  | {kind:'arrow';length?:number;radius?:number};

/** One declarative instance, relative to its node: world = node transform x instance. Position ±1000, rotation Euler XYZ degrees ±360, scale 0.0001..100. */
export type SceneInstance={position?:[number,number,number];rotation?:[number,number,number];scale?:number|[number,number,number]};
type NodeTransform={id:string;parent?:string;position?:[number,number,number];
  rotation?:[number,number,number];quaternion?:[number,number,number,number];
  scale?:number|[number,number,number];label?:string;visible?:boolean;castsShadow?:boolean;receivesShadow?:boolean;
  /** At most 1024 per node and 4096 per scene; builds one InstancedMesh. Not allowed on catalog assets. */
  instances?:SceneInstance[]};
/** `material` is worn by all of the asset, in the place of its own. */
export type SceneAssetNode=NodeTransform&{asset:string;material?:string;primitive?:never;mesh?:never;instances?:never};
export type ScenePrimitiveNode=NodeTransform&{primitive:ScenePrimitive;material?:string;mesh?:never;asset?:never};
/** Inline triangle mesh. `colors` (RGB 0..1 per vertex) and a `vertexColors` material go together. */
export type SceneMesh={positions:number[];indices:number[];normals?:number[];uvs?:number[];colors?:number[];winding?:'cw'|'ccw';material?:string};
export type SceneMeshNode=NodeTransform&{mesh:SceneMesh;material?:string;primitive?:never;asset?:never};
export type SceneColor = string | readonly [number,number,number];

/** Procedural texture types. Each is a scalar field mixed from colorA (0) to colorB (1); `solid` is colorA. */
export type SceneProceduralType='solid'|'checker'|'gradient'|'noise'|'voronoi'|'bricks'|'stripes'|'dots'|'wood'|'marble';
export type SceneProceduralTexture={
  type:SceneProceduralType;color?:SceneColor;colorA?:SceneColor;colorB?:SceneColor;
  /** Integer 1..64: tiles or lattice cells per texture. Default 8. */
  scale?:number;
  /** Integer 0..4294967295 (noise, voronoi, dots, wood, marble). Default 1. */
  seed?:number;
  /** Integer 1..6 (noise, wood, marble). Default 4. */
  octaves?:number;
  /** 0..1 (voronoi, dots). */
  jitter?:number;
  /** 0.01..0.45, fraction of brick height (bricks). Default 0.08. */
  mortar?:number;
  /** 0.05..0.5 of a cell (dots). Default 0.3. */
  radius?:number;
  /** Degrees -360..360 (stripes). Seamless only at multiples of 90. */
  angle?:number;
  /** 0..8 (wood, marble). */
  turbulence?:number;
  /** Alpha 0 where the field is at least 0.5, for alphaMode mask or blend. */
  cutout?:boolean;
};
/** At most 32 per scene. */
export type SceneTexture={id:string;kind:'procedural';procedural:SceneProceduralTexture};

export type SceneMaterial = {
  id:string; baseColor?:SceneColor;
  metallic?:number; roughness?:number; emissive?:SceneColor; emissiveIntensity?:number; doubleSided?:boolean;
  /** 'opaque' | 'blend' (uses opacity) | 'mask' (uses alphaCutoff, opacity 1). Derived from opacity/alphaCutoff when omitted; setting both below 1 and above 0 requires an explicit mode. */
  alphaMode?:'opaque'|'blend'|'mask'; opacity?:number; alphaCutoff?:number;
  /** Clear lacquer layer, 0..1. clearcoatRoughness needs clearcoat > 0. */
  clearcoat?:number; clearcoatRoughness?:number;
  /** Fabric sheen, 0..1. sheenColor and sheenRoughness need sheen > 0. */
  sheen?:number; sheenColor?:SceneColor; sheenRoughness?:number;
  /** Texture IDs. Colour textures are sRGB; roughness reads G and metallic reads B, both multiplying the scalar. */
  baseColorTexture?:string; normalTexture?:string; roughnessTexture?:string; metallicTexture?:string; emissiveTexture?:string;
  /** 0..8, requires normalTexture. */
  normalScale?:number;
  /** 'uv' needs mesh uvs. 'triplanar' projects in object space, needs no uvs; mappingScale (0.01..64, default 1) is tiles per object-space metre. */
  mapping?:'uv'|'triplanar'; mappingScale?:number;
  /** Multiplies the mesh `colors`; only valid on inline meshes that supply them. */
  vertexColors?:boolean;
  /** Index of refraction, 1..2.333. Defaults to 1.5. */
  ior?:number;
  /** 0..1. Positive transmission requires opaque alpha and metallic 0. */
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
export type SceneShadow={mapSize?:number;
  /** Over how many parts of a map of `mapSize` a side, or of 1,024, the edge is mixed each way: as wide at any quality. */
  softness?:number;
  bias?:number;cascades?:1|2|3|4;
  /** Clear nodes that cast bend this light and gather it behind them, instead of casting a shadow. */
  caustics?:boolean};
export type SceneLight=
  | {kind:'ambient';color?:SceneColor;intensity?:number}
  /** It casts shadows `shadowExtent` metres each way across its light from the origin (8), and four times that and 10 along it. */
  | {kind:'directional';direction:SceneVec3;color?:SceneColor;intensity?:number;castsShadow?:boolean;shadowExtent?:number;shadow?:SceneShadow}
  | {kind:'point';position?:SceneVec3;color?:SceneColor;intensity?:number;distance?:number;decay?:number}
  /** angle is the cone half-angle in degrees (1..90). */
  | {kind:'spot';direction:SceneVec3;position?:SceneVec3;color?:SceneColor;intensity?:number;angle?:number;penumbra?:number;distance?:number;decay?:number}
  | {kind:'hemisphere';skyColor?:SceneColor;groundColor?:SceneColor;intensity?:number};
type SceneCameraPose={
  /** Default [4,3,6]. */ position?:SceneVec3;
  /** Default [0,0,0]. */ target?:SceneVec3;
  /** Default [0,1,0]; must not be parallel to the view direction. */ up?:SceneVec3;
  /** 0.001..10000, default 0.1. */ near?:number;
  /** 0.002..100000, default 100; must exceed near. */ far?:number;
};
/**
 * Perspective (default): vertical field of view in degrees, 1..120, default 45.
 * Orthographic: parallel projection. left/right/bottom/top are metres in the
 * camera plane (-1000..1000, defaults ±3, left < right, bottom < top); zoom
 * (0.01..1000, default 1) magnifies about the centre of that rectangle. In a
 * viewport of another shape the rectangle is grown along one axis, never
 * cropped. A perspective camera refuses these fields; an orthographic one
 * refuses fov.
 */
export type SceneCamera=
  | SceneCameraPose&{kind?:'perspective';fov?:number}
  | SceneCameraPose&{kind:'orthographic';left?:number;right?:number;bottom?:number;top?:number;zoom?:number};
export type SceneV2 = {version:'2';title?:string;caption?:string;nodes:unknown[];
  camera?:SceneCamera;lights?:SceneLight[];materials?:SceneMaterial[];textures?:SceneTexture[];
  environment?:SceneEnvironment;post?:ScenePost;
  /** Optional visual effects, at most 64. See scene-effects-schema.d.ts. */
  effects?:SceneEffect[];
  /** What all of them together may use. */
  effectLimits?:EffectLimits};
/** Effective alpha mode of a material: explicit, else derived from opacity and alphaCutoff. */
export function alphaMode(material:Pick<SceneMaterial,'alphaMode'|'opacity'|'alphaCutoff'>):'opaque'|'blend'|'mask';
/** Texture slots a material uses, in table order. */
export function textureSlots(material:SceneMaterial):string[];
export type SceneAssetOptions={assetCatalog?:AssetCatalog};
export function validateSceneV2(source:unknown,options?:SceneAssetOptions):SceneV2;
