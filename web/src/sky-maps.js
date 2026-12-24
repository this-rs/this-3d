// The light of a sky from all around, for each degree of roughness, as the Rust tracer gathers it: a cube that WebGL draws once,
// by the law that `rays-view.js` holds. For a canvas without Three (`optics-gpu.js`), and for one whose Three lays that light out
// on a sheet, coarser than the tracer's, as it did before its version 187.
import {CubeTexture} from 'three';
import {programOf, tell} from './gl-draw.js';
import {HEAD, LAST, MAPS, toldOfSky} from './rays-view.js';
import {DAY, SLOPE} from './sky-shader.js';

/** How wide the map is where nothing is rough. */
const WIDE = 256;
/** The law of a sky, for a shader. */
export const lawOf = sky => sky ? sky.day ? DAY : SLOPE : '';

/** The texture of that light. `sky` is read by `skyOf`, and `plain` is the colour of one that has no other. */
export function mapsOf(gl, sky, plain) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('GPU optics cannot draw the light of a sky here: no target holds light');
  const law = sky ? lawOf(sky) : 'uniform vec3 skyPlain;\nvec3 skyLight(vec3 way, float disc) { return skyPlain; }\n', drawn = programOf(gl, HEAD + law + MAPS), frame = gl.createFramebuffer();
  const cube = levels => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, WIDE, WIDE);
    for (const [name, value] of [['MIN', gl.LINEAR_MIPMAP_LINEAR], ['MAG', gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl[`TEXTURE_${name}_FILTER`], value);
    return texture;
  };
  const source = cube(9), maps = cube(LAST + 1), draw = (texture, level, on) => {
    tell(gl, drawn, [['mpLevel', level, 'i'], ['mpSide', WIDE >> on]]);
    gl.viewport(0, 0, WIDE >> on, WIDE >> on);
    for (let face = 0; face < 6; face++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, texture, on);
      tell(gl, drawn, [['mpFace', face, 'i']]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };
  gl.disable(gl.SCISSOR_TEST);
  gl.useProgram(drawn.program);
  tell(gl, drawn, [...(sky ? toldOfSky(sky) : [['skyPlain', plain]]), ['mpSource', 0, 'i']]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
  draw(source, -1, 0);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, source);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  for (let level = 0; level <= LAST; level++) draw(maps, level, level);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(frame); gl.deleteTexture(source); gl.deleteProgram(drawn.program);
  return maps;
}

/** The same in a texture that the materials of a renderer of Three read. To be made between two pictures, and not within one. */
export function skyMapsOf(renderer, sky, plain) {
  const gl = renderer.getContext(), texture = new CubeTexture();
  renderer.resetState();
  const maps = mapsOf(gl, sky, plain);
  renderer.resetState();
  // Its viewport is as it was.
  renderer.setRenderTarget(null);
  Object.assign(renderer.properties.get(texture), {__webglTexture: maps, __webglInit: true});
  return {texture, dispose() { gl.deleteTexture(maps); renderer.properties.remove(texture); }};
}
