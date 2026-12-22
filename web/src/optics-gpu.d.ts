import type {SceneV2} from './scene-schema.js';

/**
 * Validate and snapshot the GPU subset of SceneV2. A perspective or
 * orthographic camera, up to 24 root primitives of any kind, 8 lights and one
 * visible glass volume, closed and convex: not a plane, a quad or an arrow.
 * No textures, alpha, meshes or scene graph.
 */
export function validateGpuOpticsScene(source:unknown): SceneV2;

export type GpuOpticsRenderer = {
  /** Dimensions are physical pixels, limited to 4096 per side and 1,048,576 total. */
  render(scene:SceneV2, width:number, height:number, options?:{samples?:1|4}):void;
  /** Synchronous, top-left first RGBA8 copy of the last WebGL frame. */
  readPixels():Uint8Array;
  dispose():void;
};

/**
 * Use a dedicated fresh WebGL2 canvas. This independent highp floating-point
 * tracer has no temporal filter. Edge pixels can differ from the CPU tracer.
 */
export function mountGpuOptics(canvas:HTMLCanvasElement):GpuOpticsRenderer;
