// The picture of the Rust tracer drawn by a graphics processor, in a canvas of its own: one triangle over it, and the law of
// rays (`rays-view.js`) for each pixel. crates/leptos/src/gpu.rs does the same from Rust, with the same shaders. Three draws
// nothing here: it says where the nodes of a document are.
import {Color} from 'three';
import {orthographicFrustum} from './camera.js';
import {evenly} from './clear-light.js';
import {createRays} from './rays-scene.js';
import {RAYS} from './rays-shader.js';
import {AROUND, HEAD, MAPS, VIEW} from './rays-view.js';
import {DEFAULT_CLEAR} from './scene-environment.js';
import {validateSceneV2} from './scene-schema.js';
import {buildSceneV2} from './scene-v2.js';
import {DAY, SLOPE} from './sky-shader.js';
import {skyOf, sunLamp} from './sky.js';

const FACETS = 16, TONES = ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx'];
/** The light of a sky from all around: how wide its map is, and how many degrees of roughness it has past the first. */
const WIDE = 256, LAST = 5;

/** Admits what this path draws, which is what the tracer draws but for the light that clear bodies gather, and detaches it. */
export function validateGpuOpticsScene(source) {
  const scene = validateSceneV2(structuredClone(source)), materials = new Map((scene.materials ?? []).map(m => [m.id, m]));
  if (scene.lights?.some(light => light.shadow?.caustics)) throw new TypeError('GPU optics does not gather the light of clear bodies: shadow.caustics is for the Rust tracer and for Three');
  for (const {id, asset, primitive, mesh, material} of scene.nodes) {
    if (asset !== undefined) throw new TypeError(`GPU optics does not draw catalog assets: node ${id}`);
    if (materials.get(material ?? mesh?.material)?.transmission > 0 && ['plane', 'quad'].includes(primitive?.kind)) throw new TypeError(`Glass requires a closed primitive: node ${id}`);
  }
  return scene;
}

function programOf(gl, fragment, vertex = 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }') {
  const program = gl.createProgram(), problems = [];
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, '#version 300 es\n' + text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) problems.push(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    // It goes with the program that holds it.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) problems.push(gl.getProgramInfoLog(program));
  if (problems.length) { gl.deleteProgram(program); throw new Error('GPU optics shader compilation failed: ' + problems.filter(Boolean).join('\n')); }
  const places = new Map();
  return {program, at: name => { if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name)); return places.get(name); }};
}
/** Hands a program the numbers that its uniforms are told by: a triple or a single one of floats, unless `kind` says otherwise. */
function tell(gl, {at}, values) {
  for (const [name, value, kind] of values) {
    const place = at(name), list = [value].flat();
    if (kind === 'i') gl[`uniform${list.length}iv`](place, list);
    else if (kind === 'u') gl.uniform4uiv(place, value);
    else gl[`uniform${list.length}fv`](place, list);
  }
}
const lawOf = sky => sky ? sky.day ? DAY : SLOPE : '';
const said = sky => !sky ? [] : sky.day ? [['skySun', sky.sun.toArray()], ['skyMolecules', sky.molecules.toArray()], ['skyHaze', sky.haze.toArray()], ['skyBright', sky.bright]]
  : [['skyZenith', sky.zenith.toArray()], ['skyHorizon', sky.horizon.toArray()], ['skyGround', sky.ground.toArray()]];

/** The light of a sky from all around, for each degree of roughness: a cube, drawn once. */
function mapsOf(gl, sky, plain) {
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
  tell(gl, drawn, [...(sky ? said(sky) : [['skyPlain', plain]]), ['mpSource', 0, 'i']]);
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

/**
 * A canvas of its own, that shows what the Rust tracer draws. `render` draws a document; the numbers of a graphics processor are
 * of single precision, and a pixel on the edge of something may be of what is on its other side.
 */
export function mountGpuOptics(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('GPU optics requires a canvas');
  const gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true, alpha: false, antialias: false, depth: false, stencil: false});
  if (!gl) throw new Error('GPU optics needs WebGL 2');
  let disposed = false, rendered = false, program = null, compiled = '', maps = null, lit = '', held = new Map();
  const forget = () => { program = null; compiled = ''; maps = null; lit = ''; held = new Map(); rendered = false; };
  const lost = event => { event.preventDefault(); forget(); };
  canvas.addEventListener('webglcontextlost', lost);
  const alive = () => {
    if (disposed) throw new Error('GPU optics renderer disposed');
    if (gl.isContextLost()) throw new Error('GPU optics WebGL context lost');
  };
  const texture = (unit, name, target, fill) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (!held.has(name)) held.set(name, gl.createTexture());
    gl.bindTexture(target, held.get(name));
    for (const side of ['MIN_FILTER', 'MAG_FILTER']) gl.texParameteri(target, gl['TEXTURE_' + side], gl.NEAREST);
    for (const side of ['WRAP_S', 'WRAP_T']) gl.texParameteri(target, gl['TEXTURE_' + side], gl.CLAMP_TO_EDGE);
    fill();
    tell(gl, program, [[name, unit, 'i']]);
  };
  function render(source, width, height, options = {}) {
    alive();
    if (![width, height].every(x => Number.isInteger(x) && x >= 1 && x <= 4096) || width * height > 1048576) throw new RangeError('Invalid GPU optics dimensions');
    if (!options || Object.getPrototypeOf(options) !== Object.prototype || Object.keys(options).some(k => k !== 'samples')) throw new TypeError('Invalid GPU optics options');
    const {samples = 1} = options;
    if (samples !== 1 && samples !== 4) throw new RangeError('Expected 1 or 4 samples');
    const scene = validateGpuOpticsScene(source), built = buildSceneV2(scene);
    let rays = null;
    try {
      built.scene.updateMatrixWorld(true); built.camera.updateMatrixWorld(true);
      rays = createRays(scene, built.objects, built.scene);
      const environment = scene.environment ?? {}, features = rays.update().split(' ').filter(Boolean), sky = skyOf(environment.sky), {fog, background} = built.scene, around = environment.environmentLighting?.source === 'sky' && environment.sky;
      const defines = ['RA_FACETS ' + FACETS, ...features, ...(sky ? ['RA_SKY'] : []), ...(fog ? ['RA_FOG'] : []), ...(around ? ['RA_AROUND'] : [])].map(name => `#define ${name}\n`).join(''), law = lawOf(sky);
      if (compiled !== defines + law) {
        if (program) gl.deleteProgram(program.program);
        program = null;
        program = programOf(gl, HEAD + defines + law + RAYS + (around ? AROUND : '') + VIEW); compiled = defines + law;
      }
      if (around && lit !== JSON.stringify(environment.sky)) {
        if (maps) gl.deleteTexture(maps);
        maps = null;
        maps = mapsOf(gl, sky, background?.toArray()); lit = JSON.stringify(environment.sky);
      }
      rendered = false;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height});
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw new Error('GPU optics drawing buffer size mismatch');
      gl.disable(gl.DITHER);
      gl.viewport(0, 0, width, height);
      gl.useProgram(program.program);
      const {raData, raMeshes, raPatterns} = rays.set, sheet = ({value: {image}}) => () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, image.width, image.height, 0, gl.RGBA, gl.FLOAT, image.data);
      texture(0, 'raData', gl.TEXTURE_2D, sheet(raData));
      if (features.includes('RA_MESHES')) texture(1, 'raMeshes', gl.TEXTURE_2D, sheet(raMeshes));
      if (features.includes('RA_PATTERNS')) { const {image} = raPatterns.value; texture(2, 'raPatterns', gl.TEXTURE_2D_ARRAY, () => gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, image.width, image.height, image.depth, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.data)); }
      if (around) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_CUBE_MAP, maps); tell(gl, program, [['raSky', 3, 'i'], ['raSkyLast', LAST], ['raLit', built.scene.environmentIntensity]]); }
      const {camera} = built, e = camera.matrixWorld.elements, axis = k => [e[4 * k], e[4 * k + 1], e[4 * k + 2]], [right, up, back] = [0, 1, 2].map(axis), front = back.map(v => -v), eye = [e[12], e[13], e[14]], view = [width / 2, height / 2, height / 2, 0];
      if (camera.isOrthographicCamera) {
        // The middle of the picture is that of the frustum, and the rays are level: a pixel is as wide everywhere.
        const f = orthographicFrustum(scene.camera, width, height), zoom = scene.camera.zoom ?? 1;
        for (const c of [0, 1, 2]) eye[c] += right[c] * (f.left + f.right) / 2 + up[c] * (f.bottom + f.top) / 2;
        view[3] = (f.top - f.bottom) / (zoom * height);
      } else view[2] = height / 2 / Math.tan(camera.fov * Math.PI / 360);
      const tone = environment.toneMapping ?? 'none';
      tell(gl, program, [['raFrom', rays.set.raFrom.value, 'i'], ['raMany', rays.set.raMany.value, 'i'], ...(features.includes('RA_CLEAR') ? [['raClear', rays.set.raClear.value, 'i'], ['raEven', evenly(FACETS), 'u']] : []),
        ['raRight', right], ['raUp', up], ['raFront', front], ['raEye', eye], ['raView', view], ['raClip', [camera.near, camera.far]], ['raEmpty', (background?.isColor ? background : new Color(DEFAULT_CLEAR)).toArray()],
        ['raSamples', samples, 'i'], ['raTone', TONES.indexOf(tone), 'i'], ['raExposure', environment.exposure ?? 1], ...said(sky),
        ...(fog ? [['raFogColour', fog.color.toArray()], ['raFogBy', fog.isFogExp2 ? [fog.density, 0] : [fog.near, fog.far]]] : [])]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      alive();
      rendered = true;
    } finally { rays?.dispose(); built.dispose(); }
  }
  function readPixels() {
    alive();
    if (!rendered) throw new Error('Render a GPU optics frame before reading pixels');
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, stride = 4 * w, data = new Uint8Array(stride * h), row = new Uint8Array(stride);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    for (let y = 0; y < Math.floor(h / 2); y++) {
      const first = y * stride, last = (h - y - 1) * stride;
      row.set(data.subarray(first, first + stride));
      data.copyWithin(first, last, last + stride);
      data.set(row, last);
    }
    return data;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', lost);
    if (program) gl.deleteProgram(program.program);
    if (maps) gl.deleteTexture(maps);
    for (const one of held.values()) gl.deleteTexture(one);
    forget();
  }
  return {render, readPixels, dispose};
}
