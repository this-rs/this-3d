// The picture of the Rust tracer drawn by a graphics processor, in a canvas of its own: one triangle over it, and the law of
// rays (`rays-view.js`) for each pixel. crates/leptos/src/gpu.rs does the same from Rust, with the same shaders. Three draws
// nothing here: it says where the nodes of a document are.
import {programOf, tell} from './gl-draw.js';
import {createRays} from './rays-scene.js';
import {RAYS} from './rays-shader.js';
import {AROUND, HEAD, VIEW, toldOf} from './rays-view.js';
import {validateSceneV2} from './scene-schema.js';
import {buildSceneV2} from './scene-v2.js';
import {lawOf, mapsOf} from './sky-maps.js';
import {skyOf} from './sky.js';

const FACETS = 16;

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

/** The fields of an admitted document that this path does not draw, as the tracer names its own (`renderer.unrendered()`). */
export function unrenderedByGpuOptics(scene) {
  const skipped = 'accepted by the format, not rendered by this path', kinds = (scene.effects ?? []).filter(effect => effect.enabled !== false).map(effect => effect.kind), out = [];
  for (const name of Object.keys(scene.post ?? {})) out.push(`post.${name}: ${skipped}`);
  if (kinds.length) out.push(`effects (${kinds.length}: ${[...new Set(kinds)].sort().join(', ')}): ${skipped}`);
  for (const [k, light] of (scene.lights ?? []).entries()) if (light.shadow?.softness > 0) out.push(`lights[${k}].shadow.softness: ${skipped}`);
  for (const node of scene.nodes) if (node.label !== undefined) out.push(`nodes.${node.id}.label: ${skipped}`);
  return out;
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
      if (around) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_CUBE_MAP, maps); tell(gl, program, [['raSky', 3, 'i']]); }
      tell(gl, program, toldOf(scene, built, rays, {width, height, samples, facets: FACETS}));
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
