import type {DirectionalLight, Scene, Texture, WebGLRenderer} from 'three';
import type {ClearMesh} from './clear-bodies.js';

export type Caustics = {
  /** What falls behind the bodies, for each unit the lamp sends, seen along its light. Linear, and above 1 where it is gathered. */
  readonly texture: Texture;
  /** Follows the light again when the lamp, a body or what they light has moved. Before each frame, and before `ClearBodies.update`. */
  update(): void;
  /** Its picture is lost, with the context: the next `update` takes it again. */
  forget(): void;
  /** Gives the lit materials and the shadows of the bodies back. */
  dispose(): void;
};
/**
 * Lets clear meshes bend the light of a lamp on what receives its shadows, in place of the black shadow they cast. The lamp
 * casts shadows. Every material that receives them when this is called is dressed for it.
 */
export function createCaustics(renderer: WebGLRenderer, scene: Scene, lamp: DirectionalLight, meshes: readonly ClearMesh[], options?: {
  /** Texels along the side of the picture of what falls: 64 to 4096. Default 1024. */
  size?: number;
  /** Beams that a body is cut into, each way: 16 to 1024. Default a quarter of `size`, up to 512. */
  grid?: number;
}): Caustics;
