import type {BuiltSceneV2} from './scene-v2.js';
import type {SceneV2} from './scene-schema.js';
import type {OpticsOptions,OpticsRenderer} from './optics.js';
export {captureOpticsScene} from './optics-three-scene.js';

export type OpticsDisplay = {
  /** Accept a top-to-bottom RGBA8 frame with sRGB-encoded colour channels. */
  present(bytes:Uint8Array|Uint8ClampedArray,width:number,height:number):void;
  /** Read the actual WebGL framebuffer, top row first. */
  readPixels():Uint8Array;
  dispose():void;
};
export function mountOpticsDisplay(canvas:HTMLCanvasElement):OpticsDisplay;
/** The host retains ownership of built and renderer. Use one renderer per camera. */
export function mountThreeOptics(canvas:HTMLCanvasElement,built:BuiltSceneV2,source:SceneV2,
  renderer:OpticsRenderer):Pick<OpticsDisplay,'readPixels'|'dispose'>&{
    render(width:number,height:number,options?:OpticsOptions):void;
  };
