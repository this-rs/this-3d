import type {Camera,Group,Object3D,Scene} from 'three';
import type {EffectLimits,SceneEffect} from './scene-effects-schema.js';
export type SceneEffects={
  object:Group;objects:ReadonlyMap<string,Object3D>;
  /** Particles each enabled emitter asked for and was given; absent when the scene declares no limit. */
  quota?:readonly {id:string;requested:number;granted:number}[];
  /** Advances every enabled effect to `time` seconds; pure in (document, time) for particles, water and volumes. */
  update(time:number,camera:Camera,options?:{viewportHeight?:number}):void;
  dispose():void;
};
export function createSceneEffects(effects:readonly SceneEffect[],objects:ReadonlyMap<string,Object3D>,scene:Scene,limits?:Partial<EffectLimits>):SceneEffects;
