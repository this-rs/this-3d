import type {AnimationClip, Camera, Mesh, Object3D, Scene, Vector3} from 'three';
import type {SceneAssetOptions} from './scene-schema.js';
export type {SceneV2, SceneAssetNode, SceneAssetOptions} from './scene-schema.js';
export {validateSceneV2} from './scene-schema.js';

export type BuiltSceneV2<T extends Object3D=Mesh> = {
  scene: Scene;camera: Camera;target: Vector3;objects: Map<string,T>;dispose():void;
};
export type BuiltAssetSceneV2=BuiltSceneV2<Object3D>&{
  assets:ReadonlyMap<string,{root:Object3D;clips:AnimationClip[]}>;
};
/** Cancellation applies to the pending build/mount, not to an already returned view. */
export type AssetSceneBuildOptions=SceneAssetOptions&{signal?:AbortSignal};
export type MountedSceneOptions={overlay?:HTMLElement;orbit?:boolean;autoFrame?:boolean};
type Mounted={
  resize(width:number,height:number,pixelRatio?:number):void;
  render():void;
  fit():boolean;
};
export function buildSceneV2(source:unknown):BuiltSceneV2;
export function mountSceneV2(canvas:HTMLCanvasElement,source:unknown,options?:MountedSceneOptions):BuiltSceneV2&Mounted;
export function buildSceneV2WithAssets(source:unknown,options?:AssetSceneBuildOptions):Promise<BuiltAssetSceneV2>;
export function mountSceneV2WithAssets(canvas:HTMLCanvasElement,source:unknown,
  options?:MountedSceneOptions&AssetSceneBuildOptions):Promise<BuiltAssetSceneV2&Mounted>;
