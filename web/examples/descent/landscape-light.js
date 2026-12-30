import {Vector2} from 'three';
import {daylightFieldGLSL} from '../../src/daylight.js';

import {landscapeAirGLSL,landscapeTransportGLSL} from '../../src/air-transport.js';
export {landscapeAirGLSL,landscapeTransportGLSL};

// The two forest representations share the terrain field. Standalone
// vegetation without a chart sees the open sky.
export function treeAirUniforms(sun,light={}){
  return {
    ...light.lunar,
    sun:{value:sun},lightMap:{value:light.map??null},axis:{value:light.axis??new Vector2()},
    dayObscuration:light.dayObscuration??{value:0},dayCenter:light.dayCenter??{value:new Vector2()},dayExposure:light.dayExposure??{value:1},
    clearance:light.clearance??{value:0},showers:light.showers??{value:new Float32Array(9)},
    showerBase:light.showerBase??{value:5300},showerStrength:light.showerStrength??{value:0},
  };
}

export const treeAirGLSL=daylightFieldGLSL+landscapeAirGLSL+landscapeTransportGLSL;

export const landscapeLightGLSL=/* glsl */`
// The brighter patch of sky around the sun favours slopes facing it.
// Redistribute its share of sky light around a level, open receiver.
// The baked B channel already integrates incident sun over visible
// terrain. Scale the mean return from rock to snow above the snowline;
// this term survives even on a face in cast shadow.
vec3 reliefLight(vec3 vis,float facing,float elevation,float snow){
  float sky=1.+.42*(max(0.,facing)*vis.r-elevation);
  return vis*vec3(1.,sky,1.+2.45*snow);
}
// A projected branch blocks the solar disc much more efficiently than
// the whole sky. Keep light returned by visible slopes in those shadows.
vec3 groundVisibility(vec3 vis,float beam,float sky){
  return vis*vec3(beam,sky,sky);
}
`;
