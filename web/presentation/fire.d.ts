import type {Group} from 'three';
import type {Fuel} from '../src/combustion.js';

export interface FireView {
  readonly object: Group;
  /** Render the current power, with animation time in seconds. Returns the artistic intensity. */
  update(state: {fuel:Fuel; time:number; powerW:number}):number;
  /** Remove from parent and free the volume, material and spark buffers. */
  dispose():void;
}
/** Emitter centred at the local origin, rising along +Y. Use a perspective camera outside the volume. */
export function createFireView(options?:{steps?:number}): FireView;
