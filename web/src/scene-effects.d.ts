import type {Camera,Group,Object3D,Scene} from 'three';
import type {SceneEffect} from './scene-effects-schema.js';
export type SceneEffects={
  object:Group;objects:ReadonlyMap<string,Object3D>;
  /** Advances every enabled effect to `time` seconds; pure in (document, time) for particles, water and volumes. */
  update(time:number,camera:Camera,options?:{viewportHeight?:number}):void;
  dispose():void;
};
export function createSceneEffects(effects:readonly SceneEffect[],objects:ReadonlyMap<string,Object3D>,scene:Scene):SceneEffects;
