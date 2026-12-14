import type {Camera, Light, Object3D, Scene, Vector3} from 'three';
import type {Cinematic, CinematicSample, CinematicTargets} from './cinematic.js';

/** Exact Three values of what a cinematic writes. Plain data; drop a part to keep it as played. */
export type CinematicThreeState = {
  camera: {position: number[]; quaternion: number[]; fov: number | null; target: number[] | null} | null;
  nodes: Array<{node: string; position?: number[]; quaternion?: number[]; scale?: number[]; visible?: boolean}>;
  lights: Array<{light: number; intensity?: number; color?: number[]}>;
};
/** The subset of an asset animator the binding drives. */
export type CinematicClipAnimator = {
  play(name: string, options: {atTick: number; speed?: number; loop?: boolean}): void;
  sample(tick: number): unknown;
  stop(): boolean;
};
export type CinematicBinding = {
  readonly targets: CinematicTargets;
  /** Nodes, lights and clips first, then the camera. Does not render. */
  apply(sample: CinematicSample): void;
  capture(): CinematicThreeState;
  restore(state: CinematicThreeState): void;
};
/**
 * Bind a cinematic to the objects built by buildSceneV2. Fails at once when a
 * targeted node or light is not in the built scene.
 */
export function createCinematicBinding(source: Cinematic,
  built: {scene: Scene; camera?: Camera; target?: Vector3; objects: Map<string, Object3D>},
  options?: {
    camera?: Camera; target?: Vector3;
    /** Lights in SceneV2 order. Defaults to the lights buildSceneV2 created. */
    lights?: readonly Light[];
    /** One animator per asset node id, from createAssetAnimator with the same ticksPerSecond. */
    animators?: ReadonlyMap<string, CinematicClipAnimator>;
    ticksPerSecond?: number;
  }): CinematicBinding;
