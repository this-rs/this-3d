import type {AnimationClip, Camera, DirectionalLightShadow, Mesh, Object3D, Scene, Vector3} from 'three';
import type {AssetCatalog} from './asset-catalog.js';
import type {SceneAssetOptions} from './scene-schema.js';
import type {SceneEffects} from './scene-effects.js';
import type {createWorld,WorldBoxGeometry} from './world.js';
export type {ScenePrimitive, SceneV2, SceneAssetNode, ScenePrimitiveNode, SceneMeshNode, SceneMesh, SceneInstance,
  SceneMaterial, SceneTexture, SceneProceduralTexture, SceneProceduralType, SceneAssetOptions, SceneEnvironment, ScenePost, SceneLight, SceneShadow, SceneSky, SceneFog} from './scene-schema.js';
export {validateSceneV2, alphaMode} from './scene-schema.js';
/**
 * The frustum an orthographic `camera` gets in a width × height viewport: the
 * authored rectangle grown about its centre along one axis to the viewport's
 * shape. Zoom is not applied here (Three applies it). Same rule as this-3d-optics.
 */
export function orthographicFrustum(camera:{left?:number;right?:number;bottom?:number;top?:number}|undefined,
  width:number,height:number):{left:number;right:number;bottom:number;top:number};

/** A node with `instances` is an InstancedMesh (a Mesh) under the node transform. */
export type BuiltSceneV2<T extends Object3D=Mesh> = {
  scene: Scene;camera: Camera;target: Vector3;objects: Map<string,T>;
  /** Select geometry from the current camera and drawing buffer size in pixels. Returns true if any batch changed. Mounts call this before drawing. */
  updateInstanceLod(width:number,height:number,observer?:import('./three.js').ObserverLod):boolean;
  /** Host-owned curved primitive detail for an external camera. Dispose before the scene to restore its original geometry. */
  createPrimitiveLod():{update(camera:Camera,width:number,height:number,shadow?:DirectionalLightShadow):boolean;dispose():void};
  /** Update one opt-in root box from the exact authored world's committed collider sample. */
  syncCommittedBox(world: Awaited<ReturnType<typeof createWorld>>,id:string,expectedTick?:number):WorldBoxGeometry;
  /** Atmosphere applied to the scene. skyMesh draws a sky that is not of one colour, behind everything and from wherever the camera is. */
  environment: {skyMesh:Object3D|null;dispose():void};
  /** Present only when the document declares `effects`. */
  effects?: SceneEffects;dispose():void;
};
/** CPU backing buffers and Three objects owned at assembly; not GPU memory. */
export type AssembledSceneFootprint=Readonly<{
  geometryBufferBytes:number;materials:number;textures:number;sourceTexels:number;
}>;
export type BuiltAssetSceneV2=BuiltSceneV2<Object3D>&{
  footprint:AssembledSceneFootprint;
  assets:ReadonlyMap<string,{root:Object3D;clips:AnimationClip[]}>;
};
/** Host-owned capacity for GLB decode jobs; this does not count already built views or bytes. */
export type AssetDecodePool={stats():{active:number;queued:number}};
/** Maximum active GLBs (1–8, default 2) and waiting GLBs (0–64, default 16). */
export function createAssetDecodePool(options?:{maxInFlight?:number;maxQueued?:number}):AssetDecodePool;
/** Assembly-time ownership totals across live builds/mounts; not transient allocations. */
export type AssembledSceneResidency={
  stats():Readonly<AssembledSceneFootprint&{views:number}>;
};
export function createAssembledSceneResidency(limits?:Partial<AssembledSceneFootprint>):AssembledSceneResidency;
/** Assets of a catalogue decoded once, for scenes that are then built, mounted or drawn without waiting: their `{assets}`. */
export type PreparedSceneAssets=Readonly<{assetCatalog:AssetCatalog;ids:readonly string[];
  /** Frees their geometries and their pictures, that what was built of them shares: to be called after that is disposed of. */
  dispose():void}>;
/** Decodes all of a catalogue, or the assets of `ids`: only what never moves by itself, which its metadata says is `still`. */
export function prepareSceneAssets(assetCatalog:AssetCatalog,options?:{ids?:readonly string[];signal?:AbortSignal;decodePool?:AssetDecodePool}):Promise<PreparedSceneAssets>;
/** High quality increases curved primitive detail, filters textures and doubles directional shadow resolution. */
export type SceneQualityOptions={
  quality?:'standard'|'high';
  /** Adapt instanced sphere, cylinder and capsule detail to screen size, up to the selected quality. Default false. */
  instanceLod?:boolean;
};
/** Cancellation applies to the pending build/mount, not to an already returned view. */
export type AssetSceneBuildOptions=SceneAssetOptions&SceneQualityOptions&{signal?:AbortSignal;decodePool?:AssetDecodePool;limits?:Partial<AssembledSceneFootprint>;residency?:AssembledSceneResidency};
export type MountedSceneOptions=SceneQualityOptions&{overlay?:HTMLElement;orbit?:boolean;autoFrame?:boolean;
  /** Reuse the directional shadow map between invalidations for static lighting and casters. Default 'auto' redraws every frame. */
  shadowUpdates?:'auto'|'manual';
  /**
   * How far light is followed. `screen`, the default, is Three's own: a clear node has one thickness for the whole of it, and
   * shows nothing of the scene in its faces; a metal shows a sky and lamps only. `followed` leads the light through each clear
   * node, over pictures of the whole scene. `traced` follows it through the document itself, from every surface, as the Rust
   * tracer does: what metals show, what stands behind a clear body, the edge of a shadow and effects are the tracer's, to a
   * byte. What a host adds to the scene, letters, and an asset that moves by itself or has a picture and wears no material of
   * the document, are drawn by Three over that, and no ray sees them.
   */
  light?:'screen'|'followed'|'traced';
  /** With `followed` and `traced`, how many facets of a rough body a pixel looks through: a power of two up to 256. Default 16. */
  facets?:number;
  /** How many places of a pixel are looked at: 4, the default, for smooth edges, or 1, whatever the canvas has served with before. The Rust tracer is asked for the same. */
  samples?:1|4};
type Mounted={
  /** High quality defaults to the device pixel ratio clamped to 1–2. Pass 1 for exact physical dimensions. */
  resize(width:number,height:number,pixelRatio?:number):void;
  /** Draws one frame, as it is at `time`, in seconds: its effects and its grain. Without one, as long after the mount as it is. What a trail or a motion blur keeps of the frames before is not rewound. */
  render(time?:number):void;
  /** In manual mode, request a new shadow map on the next render after changing the light or a caster. */
  invalidateShadows():void;
  fit():boolean;
};
export function buildSceneV2(source:unknown,options?:SceneQualityOptions&{assets?:undefined}):BuiltSceneV2;
export function buildSceneV2(source:unknown,options:SceneQualityOptions&{assets:PreparedSceneAssets}):Omit<BuiltAssetSceneV2,'footprint'>;
export function mountSceneV2(canvas:HTMLCanvasElement,source:unknown,options?:MountedSceneOptions&{assets?:undefined}):BuiltSceneV2&Mounted;
export function mountSceneV2(canvas:HTMLCanvasElement,source:unknown,options:MountedSceneOptions&{assets:PreparedSceneAssets}):Omit<BuiltAssetSceneV2,'footprint'>&Mounted;
export function buildSceneV2WithAssets(source:unknown,options?:AssetSceneBuildOptions):Promise<BuiltAssetSceneV2>;
export function mountSceneV2WithAssets(canvas:HTMLCanvasElement,source:unknown,
  options?:MountedSceneOptions&AssetSceneBuildOptions):Promise<BuiltAssetSceneV2&Mounted>;
