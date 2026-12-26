// The picture of the Rust tracer drawn by a graphics processor, in a canvas of its own: one triangle over it, and the law of
// rays (`rays-view.js`) for each pixel. crates/leptos/src/gpu.rs does the same from Rust, with the same shaders. Three draws
// nothing here: it says where the nodes of a document are.
import {holdsLight, programOf, tell} from './gl-draw.js';
import {orthographicFrustum} from './camera.js';
import {EFFECTS} from './effects-shader.js';
import {createRays} from './rays-scene.js';
import {RAYS} from './rays-shader.js';
import {AROUND, HEAD, VIEW, finishesOf, toldOf} from './rays-view.js';
import {FINISH_PROGRAMS, postPlan} from './finish.js';
import {SCREEN} from './finish-shader.js';
import {catalogOf, meshesOf} from './scene-assets.js';
import {validateSceneV2} from './scene-schema.js';
import {buildSceneV2} from './scene-v2.js';
import {lawOf, mapsOf} from './sky-maps.js';
import {skyOf} from './sky.js';
import {detached} from './detached.js';

const FACETS = 16;

/** Admits what this path draws, which is what the tracer draws but for the light that clear bodies gather, and detaches it. `assets` are those that its nodes show, if they do (`prepareSceneAssets`). */
export function validateGpuOpticsScene(source, {assets} = {}) {
  const scene = validateSceneV2(detached(source, 'scene'), {assetCatalog: catalogOf(assets)}), materials = new Map((scene.materials ?? []).map(m => [m.id, m]));
  if (scene.lights?.some(light => light.shadow?.caustics)) throw new TypeError('GPU optics does not gather the light of clear bodies: shadow.caustics is for the Rust tracer and for Three');
  for (const {id, primitive, mesh, material} of scene.nodes) {
    if (materials.get(material ?? mesh?.material)?.transmission > 0 && ['plane', 'quad'].includes(primitive?.kind)) throw new TypeError(`Glass requires a closed primitive: node ${id}`);
  }
  return scene;
}

/** The fields of an admitted document that this path does not draw, as the tracer names its own (`renderer.unrendered()`). */
export function unrenderedByGpuOptics(scene) {
  const skipped = 'accepted by the format, not rendered by this path', out = [];
  // It has no letters: a page draws them with those of its browser.
  for (const [k, effect] of (scene.effects ?? []).entries()) if (effect.enabled !== false && effect.text !== undefined) out.push(`effects[${k}].text: ${skipped}`);
  for (const node of scene.nodes) if (node.label !== undefined) out.push(`nodes.${node.id}.label: ${skipped}`);
  return out;
}

/** The picture before its finishes, and what each pass of these leaves to the next. */
function finisher(gl) {
  const frame = gl.createFramebuffer(), programs = new Map(), held = new Map();
  holdsLight(gl);
  /** A texture of that size, new if there is none yet. */
  const texture = (name, [width, height], format = gl.RGBA16F, filter = gl.LINEAR) => {
    let one = held.get(name);
    if (one?.width !== width || one.height !== height) {
      if (one) gl.deleteTexture(one.texture);
      one = {texture: gl.createTexture(), width, height}; held.set(name, one);
      gl.bindTexture(gl.TEXTURE_2D, one.texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
      for (const [side, value] of [['MIN_FILTER', filter], ['MAG_FILTER', filter], ['WRAP_S', gl.CLAMP_TO_EDGE], ['WRAP_T', gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + side], value);
    }
    return one.texture;
  };
  const onto = (light, deep = null) => {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, light, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, deep, 0);
  };
  return {
    /** What is drawn next is the picture. */
    begin(size) {
      gl.activeTexture(gl.TEXTURE0);
      const light = texture('light', size), deep = texture('deep', size, gl.DEPTH_COMPONENT32F, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame); onto(light, deep);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS); gl.depthMask(true);
    },
    run(steps) {
      gl.disable(gl.DEPTH_TEST);
      for (const {program: name, reads, told, writes, size} of steps) {
        if (!programs.has(name)) programs.set(name, programOf(gl, FINISH_PROGRAMS[name]));
        const program = programs.get(name);
        gl.activeTexture(gl.TEXTURE0);
        const sources = Object.entries(reads).map(([sampler, from]) => [sampler, from === 'was' ? texture(from, size) : held.get(from).texture]), into = writes && texture(writes, size);
        gl.useProgram(program.program);
        sources.forEach(([sampler, from], unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, from); tell(gl, program, [[sampler, unit, 'i']]); });
        tell(gl, program, told);
        gl.bindFramebuffer(gl.FRAMEBUFFER, into ? frame : null);
        if (into) onto(into);
        gl.viewport(0, 0, ...size);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      const trail = held.get('trail');
      // What there is now is what there was, for the next picture.
      if (trail) { const was = held.get('was'); held.set('was', trail); held.set('trail', was); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /** What a picture left to the next one is not there any more. */
    forget() { for (const name of ['trail', 'was']) { if (held.has(name)) gl.deleteTexture(held.get(name).texture); held.delete(name); } },
    dispose() { for (const {program} of programs.values()) gl.deleteProgram(program); for (const {texture} of held.values()) gl.deleteTexture(texture); gl.deleteFramebuffer(frame); },
  };
}

/**
 * A canvas of its own, that shows what the Rust tracer draws. `render` draws a document; the numbers of a graphics processor are
 * of single precision, and a pixel on the edge of something may be of what is on its other side.
 */
export function mountGpuOptics(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('GPU optics requires a canvas');
  const gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true, alpha: false, antialias: false, depth: false, stencil: false});
  if (!gl) throw new Error('GPU optics needs WebGL 2');
  let disposed = false, rendered = false, program = null, compiled = '', maps = null, lit = '', held = new Map(), after = null;
  // Where the nodes that leave a trail have been, from a picture to the next.
  const places = new Map();
  const forget = () => { program = null; compiled = ''; maps = null; lit = ''; held = new Map(); after = null; rendered = false; };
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
    if (!options || Object.getPrototypeOf(options) !== Object.prototype || Object.keys(options).some(k => !['samples', 'time', 'reset', 'assets'].includes(k))) throw new TypeError('Invalid GPU optics options');
    const {samples = 1, time = 0, reset = false, assets} = options;
    if (samples !== 1 && samples !== 4) throw new RangeError('Expected 1 or 4 samples');
    if (!Number.isFinite(time) || typeof reset !== 'boolean') throw new TypeError('Invalid GPU optics options');
    const scene = validateGpuOpticsScene(source, {assets}), built = buildSceneV2(scene, {assets});
    let rays = null;
    try {
      // Its camera has the shape of the picture: where an effect is in that is told by it.
      const {camera} = built;
      if (camera.isPerspectiveCamera) camera.aspect = width / height; else Object.assign(camera, orthographicFrustum(scene.camera, width, height));
      camera.updateProjectionMatrix();
      built.scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
      if (reset || !built.effects) places.clear();
      built.effects?.remember(places); built.effects?.update(time, built.camera);
      built.scene.updateMatrixWorld(true);
      rays = createRays(scene, built.objects, built.scene, {effects: built.effects});
      const seen = new Set(rays.visuals), {id} = scene.nodes.find(({id}) => meshesOf(built.objects.get(id)).some(mesh => !seen.has(mesh))) ?? {};
      if (id !== undefined) throw new TypeError(`GPU optics does not draw the pictures of an asset: node ${id}`);
      const environment = scene.environment ?? {}, features = rays.update().split(' ').filter(Boolean), sky = skyOf(environment.sky), {fog, background} = built.scene, around = environment.environmentLighting?.source === 'sky' && environment.sky, finished = postPlan(scene.post).length > 0;
      const defines = ['RA_FACETS ' + FACETS, ...features, ...(sky ? ['RA_SKY'] : []), ...(fog ? ['RA_FOG'] : []), ...(around ? ['RA_AROUND'] : []), ...(finished ? ['RA_LIGHT'] : [])].map(name => `#define ${name}\n`).join(''), law = lawOf(sky);
      if (compiled !== defines + law) {
        if (program) gl.deleteProgram(program.program);
        program = null;
        program = programOf(gl, HEAD + defines + law + (features.includes('RA_LAYERS') ? EFFECTS : '') + RAYS + (around ? AROUND : '') + (finished ? '' : SCREEN) + VIEW); compiled = defines + law;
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
      const told = toldOf(scene, built, rays, {width, height, samples, facets: FACETS});
      tell(gl, program, told);
      if (finished) {
        after ??= finisher(gl);
        if (reset || !scene.post.motionBlur) after.forget();
        after.begin([width, height]);
        // The textures of the scene are on the first units, and `begin` may have made its own on one.
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, held.get('raData'));
        gl.useProgram(program.program);
      } else if (after) { after.dispose(); after = null; }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (finished) after.run(finishesOf(scene, told, {width, height, seconds: time}));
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
    after?.dispose();
    forget();
  }
  return {render, readPixels, dispose};
}
