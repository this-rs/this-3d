import type {DataTexture,Matrix3,Vector4} from 'three';
import type {planets} from './celestial.js';
/** GLSL ES 3.0. Add nightRadiance to linear sky radiance before cloud compositing. */
export const nightGLSL:string;
export function createNightSky():{
  uniforms:{nightMap:{value:DataTexture},nightToEq:{value:Matrix3},
    nightPositions:{value:Vector4[]},nightColours:{value:Vector4[]}};
  /** Last computed planet positions in the observer frame, before optional chart rotation. */
  readonly bodies:ReturnType<typeof planets>;
  update(day:number,hour:number,basis?:readonly number[],solar?:readonly number[]):void;
  rotate(rotation?:Matrix3):void;
  dispose():void;
};
