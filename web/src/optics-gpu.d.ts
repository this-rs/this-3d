import type {SceneV2} from './scene-schema.js';
import type {PreparedSceneAssets} from './scene-v2.js';

/**
 * Validate and snapshot what the GPU path of the tracer draws: all that the
 * tracer draws of a document, but for the light that clear bodies gather
 * (`shadow.caustics`), which it refuses, and no plane or quad that lets light
 * through. `assets` are those that its nodes show, decoded before.
 */
export function validateGpuOpticsScene(source:unknown, options?:{assets?:PreparedSceneAssets}): SceneV2;

/** The fields of an admitted scene that this path does not draw, one `path: reason` each, as the tracer names its own. */
export function unrenderedByGpuOptics(scene:SceneV2): string[];

export type GpuOpticsRenderer = {
  /**
   * Dimensions are physical pixels, limited to 4096 per side and 1,048,576 total. `time`, in seconds, is the moment that the
   * picture is of: a `grain` changes with it. A `motionBlur` keeps something of the picture before, unless `reset` is asked for.
   * `assets` are those that its nodes show, decoded before (`prepareSceneAssets`): of one that has a picture and wears no
   * material of the scene, nothing is drawn and it is refused.
   */
  render(scene:SceneV2, width:number, height:number, options?:{samples?:1|4;time?:number;reset?:boolean;assets?:PreparedSceneAssets}):void;
  /** Synchronous, top-left first RGBA8 copy of the last WebGL frame. */
  readPixels():Uint8Array;
  dispose():void;
};

/**
 * Use a dedicated fresh WebGL2 canvas. The law is that of the tracer, in single
 * precision and with no temporal filter: its picture is the tracer's to a byte
 * (docs/same-picture.md).
 */
export function mountGpuOptics(canvas:HTMLCanvasElement):GpuOpticsRenderer;
