import type {Group,Texture,Vector3} from 'three';
import type {Fuel} from '../src/combustion.js';

export interface FireView {
  readonly object: Group;
  /** Suggested local position of a point light, updated in place. */
  readonly lightPosition: Vector3;
  /** Render the current power, with animation time in seconds. Returns the artistic intensity. */
  update(state: {fuel:Fuel; time:number; powerW:number}):number;
  /** Remove from parent and free the volume, material and spark buffers. */
  dispose():void;
}
/**
 * Emitter centred at the local origin, rising along +Y. Use a perspective camera outside the volume.
 * A caller-owned depth texture enables linear offscreen output (RGB emission, A extinction).
 * Use standard WebGL depth, the same full viewport and camera, and a separate transparent target.
 */
export function createFireView(options?:{steps?:number;depthTexture?:Texture}): FireView;
