import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, DepthTexture, DoubleSide, DynamicDrawUsage, FloatType, Group, HalfFloatType, InstancedBufferGeometry, InstancedInterleavedBuffer,
  Frustum, InterleavedBufferAttribute, LinearFilter, Matrix4, Mesh, Object3D, PlaneGeometry, Quaternion, RedFormat, RepeatWrapping, Scene, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, Vector4, WebGLRenderTarget,
} from 'three';
import {breakerLags,driftRatio,packetCurve} from './ocean.js';
import {surfGLSL} from './surf.js';
import {breakerMesh} from './breaker-mesh.js';
import {gameGlintGLSL} from './water-optics.js';
import {EFFECTS, FAINT, MARKS, lattice} from './effects-shader.js';
import {meshesOf, wholeOf} from './scene-assets.js';
import {sorter} from './rays-sheet.js';
import {TrailHistory, allocateParticleQuota, fillParticles, normalizeParticles, parseColor} from './scene-effects-sim.js';
import {wavesOf, frequencyOf, sampleWater, seaCurveGLSL} from './scene-water.js';
import {skyLight, skyOf} from './sky.js';
import {toColor as sceneColor} from './scene-color.js';
export {wavesOf, turnsOf} from './scene-water.js';

// Draws the root `effects` list of a scene v2 document with Three, by the law of `effects-shader.js`. Everything is procedural (no
// texture to fetch, no new dependency). What is drawn is a pure function of the document and of a time, so `update(t)` is
// deterministic; a trail also is of what its node did before. Each also says what it is at that moment, for the rays that go
// through it (`rays-layers.js`).
//
// A rasteriser mixes what it draws in the order it is drawn in. Mist and water come first, over the surfaces, and all the rest
// after them, from the furthest on: each thing knows how much of the mist and of the water is before it, and is seen through that.
const toColor = v => new Color().setRGB(...parseColor(v), SRGBColorSpace);
const lightOf = v => { const {r, g, b} = toColor(v); return new Vector3(r, g, b); };
/** A number of a colour of the screen, as light. */
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const shown = object => { for (let o = object; o; o = o.parent) if (!o.visible) return false; return true; };

/** What is before a pixel of the picture, to who looks through it: `fxFront(z)` is the light of the mist and of the water nearer than that depth, and the share of what is behind them that is seen. */
const FRONT = `uniform vec4 uPort; uniform vec2 uClip; uniform mat4 projectionMatrix;
struct FxEye { vec3 from, along; float slant; };
FxEye fxEye() {
  mat3 axes = transpose(mat3(viewMatrix));
  vec2 p = (gl_FragCoord.xy - uPort.xy) / uPort.zw * 2. - 1., scale = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vec2 q = isOrthographic ? (p - projectionMatrix[3].xy) / scale : (p + projectionMatrix[2].xy) / scale;
  vec3 aside = axes[0] * q.x + axes[1] * q.y, along = isOrthographic ? -axes[2] : normalize(aside - axes[2]);
  return FxEye(isOrthographic ? cameraPosition + aside : cameraPosition, along, dot(along, -axes[2]));
}
// How far along that ray a depth is.
float fxAway(float depth, FxEye eye) { return (isOrthographic ? mix(uClip.x, uClip.y, depth) : uClip.x * uClip.y / (uClip.y - depth * (uClip.y - uClip.x))) / eye.slant; }
#if MISTS > 0
  uniform mat4 uInto[MISTS]; uniform vec4 uHalf[MISTS], uFalls[MISTS], uTint[MISTS]; uniform vec2 uWhen[MISTS]; uniform bool uTold; uniform highp sampler2D uDeep;
  float fxEnd(FxEye eye) { float d = uTold ? texelFetch(uDeep, ivec2(gl_FragCoord.xy), 0).r : 1.; return d < 1. ? fxAway(d, eye) : 1e9; }
  // The light of a mist, and the share that it hides, on a piece of the ray of an eye.
  vec4 fxVeil(int k, FxEye eye, float end, vec2 piece) {
    vec3 from = (uInto[k] * vec4(eye.from, 1.)).xyz, along = mat3(uInto[k]) * eye.along;
    float unit = length(along);
    fxEnter(FxMist(uHalf[k].xyz, uFalls[k].xyz, uHalf[k].w, uFalls[k].w, uTint[k].w, uWhen[k].x, uWhen[k].y), from, along / unit, vec2(uClip.x / eye.slant, end) * unit, piece.y * unit);
    return vec4(uTint[k].rgb, fxHides(piece * unit));
  }
#endif
#ifdef WATER
  uniform bool uWet; uniform highp sampler2D uWater, uWaterDeep;
#endif
// How many of the mists, the furthest first, and whether the water, were drawn before this.
uniform ivec2 uOver;
vec4 fxFront(float z) {
  vec4 front = vec4(0., 0., 0., 1.);
  #if MISTS > 0 || defined(WATER)
    FxEye eye = fxEye();
    float here = fxAway(z, eye), wet = 1e9;
    #ifdef WATER
      float deep = uWet && uOver.y > 0 ? texelFetch(uWaterDeep, ivec2(gl_FragCoord.xy), 0).r : 1.;
      if (deep < 1. && deep < z) wet = fxAway(deep, eye);
    #endif
    #if MISTS > 0
      float end = fxEnd(eye);
    #endif
    for (int part = 0; part < 2; part++) {
      vec2 piece = part == 0 ? vec2(0., min(here, wet)) : vec2(wet, here);
      if (piece.y <= piece.x) continue;
      #if MISTS > 0
        for (int k = MISTS - 1; k >= 0; k--) if (k < uOver.x) { vec4 veil = fxVeil(k, eye, end, piece); front.rgb += front.a * veil.rgb * veil.a; front.a *= 1. - veil.a; }
      #endif
      #ifdef WATER
        if (part == 0 && wet < here) { vec4 water = texelFetch(uWater, ivec2(gl_FragCoord.xy), 0); front.rgb += front.a * water.rgb; front.a *= 1. - water.a; }
      #endif
    }
  #endif
  return front;
}
`;
/** `body` sets `sent`, light and the share of it that is seen, and `adds` where that hides nothing. `veiled` is whether what is before it is over it. */
const material = (shared, vertexShader, body, {veiled = true, faint = true, uniforms, ...rest}) => new ShaderMaterial({transparent: true, depthWrite: false, premultipliedAlpha: true, vertexShader, ...rest, defines: {FX_LATTICE: 1, MISTS: shared.mists, ...(shared.wet ? {WATER: 1} : {}), ...rest.defines}, uniforms: {...shared.uniforms, uOver: {value: [0, 0]}, ...uniforms},
  fragmentShader: (rest.defines?.FX_WATER_LIGHT ? gameGlintGLSL : '') + EFFECTS + FRONT + body.replace('void main() {', 'void main() {\n  vec4 sent; bool adds = false;').replace(/\}\s*$/, `${faint ? `  if (sent.a < ${FAINT}) discard;` : ''}
  ${veiled ? 'vec4 front = fxFront(gl_FragCoord.z);' : 'const vec4 front = vec4(0., 0., 0., 1.);'}
  gl_FragColor = vec4(front.a * sent.rgb + (adds ? vec3(0.) : front.rgb), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * sent.a, adds ? 0. : sent.a);
}`)});

/** The numbers of a square: where it is, half its sides, its light and the share of it that is seen, its mark and what that is told, and whether it adds. */
const SQUARE = 12;
/**
 * The squares that face the picture, whatever sends them, up to `most`: one buffer, from the furthest on, drawn in as many parts as
 * other things are between them. A square that faces the picture is one there too: a pixel tells by itself where it is on it,
 * whatever a rasteriser makes of its corners, some of which put them a sixteenth of a pixel away.
 */
function createSquares(shared, most) {
  const data = new Float32Array(SQUARE * most), taken = new Float32Array(SQUARE * most), buffer = new InstancedInterleavedBuffer(data, SQUARE, 1).setUsage(DynamicDrawUsage), {keys, sort} = sorter(most), object = new Group(), parts = [];
  const m = material(shared, `uniform vec4 uPort; attribute vec3 aAt; attribute vec2 aHalf; attribute vec4 aLight; attribute vec3 aMark; flat varying vec4 vSpot, vLight; flat varying vec3 vMark;
    void main() {
      vec4 at = viewMatrix * vec4(aAt, 1.), middle = projectionMatrix * at;
      vSpot = vec4(uPort.xy + (.5 * middle.xy / middle.w + .5) * uPort.zw, .5 * aHalf * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) / middle.w * uPort.zw);
      vLight = aLight; vMark = aMark;
      gl_Position = projectionMatrix * vec4(at.xy + aHalf * (2. * vec2(gl_VertexID & 1, gl_VertexID >> 1) - 1.), at.zw);
    }`, `flat varying vec4 vSpot, vLight; flat varying vec3 vMark;
    void main() { sent = vec4(vLight.rgb, vLight.a * fxMark(int(vMark.x), (gl_FragCoord.xy - vSpot.xy) / vSpot.zw, vMark.y)); adds = vMark.z > 0.; }`, {uniforms: {}});
  let count = 0, mixes = false;
  /** Those from one place of the buffer on, that many. */
  const draw = (index, start, many) => {
    let part = parts[index];
    if (!part) { const g = new InstancedBufferGeometry(); g.setIndex([0, 1, 2, 2, 1, 3]); part = parts[index] = {start: -1, mesh: new Mesh(g, m)}; part.mesh.frustumCulled = false; object.add(part.mesh); shared.told(part.mesh); }
    const {geometry, position} = part.mesh;
    if (part.start !== start) { part.start = start; [['aAt', 3, 0], ['aHalf', 2, 3], ['aLight', 4, 5], ['aMark', 3, 9]].forEach(([name, items, offset]) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, items, SQUARE * start + offset))); }
    geometry.instanceCount = many; part.mesh.visible = true; position.set(0, 0, 0);
    // It stands where they are, for what is drawn before and after it.
    for (let k = SQUARE * start; k < SQUARE * (start + many); k += SQUARE) { position.x += data[k] / many; position.y += data[k + 1] / many; position.z += data[k + 2] / many; }
    return part.mesh;
  };
  return {object, material: m,
    begin() { count = 0; mixes = false; },
    add(x, y, z, w, h, r, g, b, share, mark, seed, adds) {
      const k = SQUARE * count++;
      taken[k] = x; taken[k + 1] = y; taken[k + 2] = z; taken[k + 3] = w; taken[k + 4] = h; taken[k + 5] = r; taken[k + 6] = g; taken[k + 7] = b; taken[k + 8] = share; taken[k + 9] = mark; taken[k + 10] = seed; taken[k + 11] = adds ? 1 : 0;
      if (!adds) mixes = true;
    },
    /** `cuts` is how far from the eye, along its axis, the other things are. Returns the meshes that draw them. */
    end(depth, cuts) {
      const drawn = [];
      for (const {mesh} of parts) mesh.visible = false;
      if (!count) return drawn;
      // Light that only adds up is the same in any order.
      if (mixes || cuts.length) {
        for (let k = 0; k < count; k++) keys[k] = -depth(taken[SQUARE * k], taken[SQUARE * k + 1], taken[SQUARE * k + 2]);
        const order = sort(count);
        for (let k = 0; k < count; k++) { const from = SQUARE * order[k], to = SQUARE * k; for (let c = 0; c < SQUARE; c++) data[to + c] = taken[from + c]; }
        let start = 0;
        for (const cut of [...cuts].sort((a, b) => b - a).concat(-Infinity)) {
          let end = start;
          while (end < count && depth(data[SQUARE * end], data[SQUARE * end + 1], data[SQUARE * end + 2]) >= cut) end++;
          if (end > start) drawn.push(draw(drawn.length, start, end - start));
          start = end;
        }
      } else { data.set(count < most ? taken.subarray(0, SQUARE * count) : taken); drawn.push(draw(0, 0, count)); }
      // No draw reads the rest of it.
      buffer.clearUpdateRanges(); buffer.addUpdateRange(0, SQUARE * count); buffer.needsUpdate = true;
      return drawn;
    },
    dispose() { for (const {mesh} of parts) mesh.geometry.dispose(); m.dispose(); },
  };
}

/** What sends squares: where each is in the frame of its node, as the simulator writes it. */
function particles(spec, {sim = normalizeParticles(spec)}) {
  const {count} = sim, pos = new Float32Array(3 * count), col = new Float32Array(4 * count), size = new Float32Array(count), handle = new Object3D(), mark = MARKS[sim.sprite], seed = sim.seed % 1024 / 1024, adds = sim.blend === 'additive', at = new Vector3();
  let live = 0;
  const each = put => {
    for (let k = 0; k < live; k++) {
      const c = 4 * k, half = size[k] / 2;
      at.fromArray(pos, 3 * k).applyMatrix4(handle.matrixWorld);
      put(at.x, at.y, at.z, half, half, linear(col[c]), linear(col[c + 1]), linear(col[c + 2]), col[c + 3], mark, seed + col[c], adds);
    }
  };
  return {handle, most: count, squares: each, layers(put) { each((x, y, z, w, h, r, g, b, share, mark, seed, adds) => put.square([x, y, z], [w, h], {mark, seed, light: [r, g, b], share, adds})); },
    update(t) { live = fillParticles(sim, t, pos, col, size); handle.userData.alive = live; }};
}

/** A mark laid on a surface, seen from both sides. */
function decal(spec, {shared, target}) {
  const [w, h] = spec.size, n = new Vector3(...(spec.normal ?? [0, 1, 0])).normalize(), g = new PlaneGeometry(w, h), handle = new Object3D();
  // It is drawn a little before the surface that it is on, whose depth is not told finely enough from its own when it is far: an
  // eighth of a pixel, or what stands on that surface would be marked as well.
  const m = material(shared, 'varying vec2 vPlace; void main() { vPlace = 2. * uv - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    'uniform vec3 uColor; uniform float uOpacity, uSeed; uniform int uKind; uniform bool uAdds; varying vec2 vPlace; void main() { sent = vec4(uColor, fxMark(uKind, vPlace, uSeed) * uOpacity); adds = uAdds; }',
    {side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -.125, polygonOffsetUnits: -4, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uOpacity: {value: spec.opacity ?? 1}, uKind: {value: MARKS[spec.pattern ?? 'soft']}, uSeed: {value: (spec.seed ?? 0) % 1024 / 1024}, uAdds: {value: spec.blend === 'additive'}}});
  handle.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), n).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (spec.rotation ?? 0) * Math.PI / 180));
  handle.position.fromArray(spec.position ?? [0, 0, 0]).addScaledVector(n, .003);
  // On what hides what is behind it there is nothing further than it; on what does not, it is where that is.
  return {handle, mesh: new Mesh(g, m), on: () => target?.material?.transparent || target?.material?.transmission > 0, geometries: [g], materials: [m],
    layers(put) { const {uKind, uSeed, uColor, uOpacity, uAdds} = m.uniforms; put.laid(handle.matrixWorld, [w / 2, h / 2], {mark: uKind.value, seed: uSeed.value, light: uColor.value.toArray(), share: uOpacity.value, adds: uAdds.value}); }};
}

function textTexture(text, color) {
  if (typeof document === 'undefined') return null;
  const c = Object.assign(document.createElement('canvas'), {width: 512, height: 128}), x = c.getContext('2d');
  if (!x) return null;
  Object.assign(x, {font: 'bold 64px sans-serif', textAlign: 'center', textBaseline: 'middle', fillStyle: '#' + color.getHexString(SRGBColorSpace)}).fillText(text, 256, 64, 500);
  return Object.assign(new CanvasTexture(c), {colorSpace: SRGBColorSpace});
}
/** A sign that faces the camera: a square like those of particles, or letters. */
function billboard(spec, {shared}) {
  const textual = spec.text !== undefined, color = lightOf(spec.color ?? '#ffffff'), adds = spec.blend === 'additive', {size = 1, opacity: share = 1} = spec, handle = new Object3D(), at = new Vector3(), long = new Vector3();
  handle.position.fromArray(spec.position ?? [0, 0, 0]);
  if (textual) {
    // What it says is a picture that only a page has.
    const map = textTexture(spec.text, toColor(spec.color ?? '#ffffff')), g = new PlaneGeometry(4, 1);
    const m = material(shared, `uniform float uSize; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 at = modelViewMatrix * vec4(0., 0., 0., 1.);
        at.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)) * uSize;
        gl_Position = projectionMatrix * at;
      }`, `uniform vec3 uColor; uniform float uOpacity; uniform bool uAdds; uniform sampler2D uMap; varying vec2 vUv;
      void main() { sent = vec4(uColor, ${map ? 'texture2D(uMap, vUv).a' : '0.'} * uOpacity); adds = uAdds; }`, {uniforms: {uColor: {value: color}, uOpacity: {value: share}, uMap: {value: map}, uSize: {value: size}, uAdds: {value: adds}}});
    return {handle, mesh: new Mesh(g, m), lettered: true, geometries: [g], materials: [m], textures: map ? [map] : []};
  }
  const mark = MARKS[spec.icon], each = put => {
    at.setFromMatrixPosition(handle.matrixWorld);
    const [w, h] = [0, 1].map(k => long.setFromMatrixColumn(handle.matrixWorld, k).length() * size / 2);
    put(at.x, at.y, at.z, w, h, ...color.toArray(), share, mark, 0, adds);
  };
  return {handle, most: 1, squares: each, layers(put) { each((x, y, z, w, h, r, g, b, share, mark, seed, adds) => put.square([x, y, z], [w, h], {mark, seed, light: [r, g, b], share, adds})); }};
}

/** A ribbon along where a node has been, turned to the eye, thinner and fainter towards its end. */
function trail(spec, {shared}) {
  const n = spec.segments ?? 32, pos = new Float32Array(6 * n), alpha = new Float32Array(2 * n), index = [], handle = new Object3D();
  for (let i = 0; i < n - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage)); g.setAttribute('aAlpha', new BufferAttribute(alpha, 1).setUsage(DynamicDrawUsage));
  g.setIndex(index); g.setDrawRange(0, 0);
  const m = material(shared, 'attribute float aAlpha; varying float vAlpha; void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    'uniform vec3 uColor; uniform float uOpacity; uniform bool uAdds; varying float vAlpha; void main() { sent = vec4(uColor, vAlpha * uOpacity); adds = uAdds; }',
    {side: DoubleSide, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uOpacity: {value: spec.opacity ?? 1}, uAdds: {value: spec.blend !== 'normal'}}});
  const mesh = new Mesh(g, m), at = new Vector3(), forward = new Vector3();
  let ribbon = [];
  return {handle, mesh, world: true, geometries: [g], materials: [m], history: new TrailHistory(n, spec.duration ?? 1),
    layers(put) {
      const {uColor: {value: color}, uOpacity: {value: share}, uAdds: {value: adds}} = m.uniforms, says = {light: color.toArray(), adds};
      for (let i = 1; i < ribbon.length; i++) {
        const [a, b] = [ribbon[i - 1], ribbon[i]], [left, right, next, over] = [[a, -1], [a, 1], [b, -1], [b, 1]].map(([{at, side}, way]) => at.map((v, c) => v + way * side[c])), [f, g] = [a.fades * share, b.fades * share];
        put.piece([left, right, next], [f, f, g], says); put.piece([right, over, next], [f, g, g], says);
      }
    },
    update(t, {target, camera}) {
      const {history} = this;
      target.getWorldPosition(at); history.push(t, at.x, at.y, at.z);
      ribbon = ribbonOf(history, t, spec.width ?? .1, camera.getWorldPosition(new Vector3()).toArray(), camera.isOrthographicCamera ? camera.getWorldDirection(forward).toArray() : null);
      g.setDrawRange(0, ribbon.length < 2 ? 0 : 6 * (ribbon.length - 1));
      if (ribbon.length < 2) return;
      // It stands in the middle of where it goes.
      handle.position.set(0, 0, 0);
      for (const {at} of ribbon) handle.position.add(new Vector3(...at).divideScalar(ribbon.length));
      handle.updateMatrixWorld();
      const {x, y, z} = handle.position;
      ribbon.forEach(({at: [a, b, c], side: [u, v, w], fades}, i) => { pos.set([a - u - x, b - v - y, c - w - z, a + u - x, b + v - y, c + w - z], 6 * i); alpha.fill(fades, 2 * i, 2 * i + 2); });
      g.attributes.position.needsUpdate = g.attributes.aAlpha.needsUpdate = true;
    }};
}
/** The middle of a ribbon at each place that a trail remembers, half its width across the view, and what is left of it there. `front` is the way that level rays go. */
export function ribbonOf({points, duration}, t, width, eye, front = null) {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], way = [b.x - a.x, b.y - a.y, b.z - a.z], view = front ? front.map(v => -v) : [eye[0] - p.x, eye[1] - p.y, eye[2] - p.z];
    const side = [way[1] * view[2] - way[2] * view[1], way[2] * view[0] - way[0] * view[2], way[0] * view[1] - way[1] * view[0]], long = Math.hypot(...side), fades = Math.max(0, Math.min(1, 1 - (t - p.t) / duration));
    return {at: [p.x, p.y, p.z], side: (long > 1e-9 ? side.map(v => v / long) : [0, 1, 0]).map(v => v * width / 2 * fades), fades};
  });
}

// Sample linear sky light once, leaving the solar disc out of the broad
// reflection and averaging the horizon over four cardinal directions.
function reflectedSky(source) {
  const sky = skyOf(source);
  if (!sky) {
    const color = new Vector3().fromArray(sceneColor(source.zenith ?? '#101827').toArray());
    return {zenith: color, horizon: color.clone()};
  }
  if (!sky.day) return {zenith: new Vector3().fromArray(sky.zenith.toArray()), horizon: new Vector3().fromArray(sky.horizon.toArray())};
  const zenith = new Vector3().fromArray(skyLight(sky, [0, 1, 0], 0)), horizon = new Vector3();
  for (const dir of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
    horizon.add(new Vector3().fromArray(skyLight(sky, dir, 0)));
  }
  return {zenith, horizon: horizon.multiplyScalar(.25)};
}

// A large grid can straddle the camera. Clip whole cells from the two
// water passes without resampling the waves or changing any triangle
// seen by contacts, the renderer or reflections. PlaneGeometry stores
// consecutive cells in rows along local X, with Z increasing by row.
function waterRows(geometry, waves, envelope = 0) {
  const {width, height, widthSegments: n} = geometry.parameters;
  const crest = Math.max(envelope, waves.reduce((sum, q) => sum + Math.abs(q[2]), 0));
  const index = geometry.index.setUsage(DynamicDrawUsage), source = index.array.slice();
  const cuts = new Int32Array(n * 2).fill(-1), clip = new Matrix4(), frustum = new Frustum();
  return (camera, frame) => {
    if (!camera) {
      if (geometry.drawRange.count !== Infinity) {
        index.array.set(source);
        index.clearUpdateRanges();
        index.needsUpdate = true;
        geometry.setDrawRange(0, Infinity);
        cuts.fill(-1);
      }
      return;
    }
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(frame);
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
    let changed = false;
    for (let j = 0; j < n; ++j) {
      let left = 0, right = n;
      for (const {normal: {x, y, z}, constant} of frustum.planes) {
        // Maximum signed distance over this strip's Z and vertical
        // displacement. Round outwards and allow for vertex precision.
        const edge = height * ((j + (z > 0 ? 1 : 0)) / n - .5);
        const limit = constant + z * edge + Math.abs(y) * crest + (width + height + crest) * 1e-6;
        if (x > 0) left = Math.max(left, Math.floor(n * (.5 - limit / (width * x))));
        else if (x < 0) right = Math.min(right, Math.ceil(n * (.5 - limit / (width * x))));
        else if (limit < 0) right = 0;
        if (left >= right) { left = right = 0; break; }
      }
      if (cuts[2 * j] !== left || cuts[2 * j + 1] !== right) changed = true;
      cuts[2 * j] = left; cuts[2 * j + 1] = right;
    }
    if (!changed) return;
    let count = 0;
    for (let j = 0; j < n; ++j) {
      const first = 6 * (j * n + cuts[2 * j]), last = 6 * (j * n + cuts[2 * j + 1]);
      if (first === last) continue;
      index.array.set(source.subarray(first, last), count);
      count += last - first;
    }
    geometry.setDrawRange(0, count);
    index.clearUpdateRanges();
    if (count) index.addUpdateRange(0, count);
    index.needsUpdate = true;
  };
}

function water(spec, {shared}) {
  const [w, d] = spec.size ?? [20, 20], segments = spec.segments ?? 64, g = new PlaneGeometry(w, d, segments, segments).rotateX(-Math.PI / 2), time = {value: 0}, waves = wavesOf(spec), handle = new Object3D();
  const sky = spec.skyColor === undefined ? shared.sky.zenith : lightOf(spec.skyColor);
  const horizon = spec.horizonColor === undefined ? shared.sky.horizon : lightOf(spec.horizonColor);
  const wind = (spec.windDirection ?? 0) * Math.PI / 180;
  const uniforms = {uTime: time, uWaves: {value: waves.map(wave => new Vector4(...wave))}, uColor: {value: lightOf(spec.color ?? '#1e6f8f')}, uAbyss: {value: lightOf(spec.absorptionColor ?? '#0a3a4a')}, uSky: {value: sky}, uHorizon: {value: horizon},
    uDepth: {value: spec.depth ?? 2}, uOpacity: {value: spec.opacity ?? .85}, uFoam: {value: spec.foam ?? .4}, uTall: {value: spec.waveHeight ?? .2},
    uWaterWind: {value: new Vector4(Math.cos(wind), Math.sin(wind), 2 * Math.PI / (spec.waveLength ?? 4), spec.waveSpeed ?? 1)},
    uWaterFlow: {value: new Vector4()},
    uWaterWake: {value: null}, uWaterPatch: {value: new Vector3()},
    uBedOverrides: {value: new Vector2(Number(spec.color !== undefined), Number(spec.absorptionColor !== undefined))},
    uWaterOverrides: {value: new Vector2(Number(spec.skyColor !== undefined), Number(spec.horizonColor !== undefined))},
    ...shared.waterLight};
  // Authored waves use +omega*t, so travel towards the negative
  // wind axis. The speed factor is shared by phase and drift clocks.
  const windChart = uniforms.uWaterWind.value;
  const drift = -driftRatio * Math.sqrt(9.81 / windChart.z) * windChart.w;
  uniforms.uSeaParcel = {value: new Vector4()};
  uniforms.uSeaPackets = {value: false};
  uniforms.uSeaCurve = {value: waves.map(([x, z, , phase]) => new Vector4(...packetCurve(x, z, phase)))};
  const rotations = waves.map(([x, z]) => {
    const frequency = Math.sqrt(Math.hypot(x, z) / windChart.z);
    const drift = driftRatio * (x * windChart.x + z * windChart.y) / windChart.z;
    return breakerLags.map(lag => lag * (frequency - drift));
  });
  uniforms.uBreakCos = {value: rotations.map(turn => new Vector3(...turn.map(Math.cos)))};
  uniforms.uBreakSin = {value: rotations.map(turn => new Vector3(...turn.map(Math.sin)))};
  const rates = waves.map(w => frequencyOf(w, spec.waveSpeed));
  // Physics may take several steps per frame, with many contacts at each
  // step. Keep a single set of scratch phases separate from the uniforms.
  let scratch, sampledAt, clipRows, flow, displayed, predicted, surf, rollers;
  const eye = new Vector3();
  function advance(target, t) {
    const state = flow?.(t);
    if (surf && target !== uniforms.uWaves.value) return {...state, surf, time: t};
    for (let k = 0; k < waves.length; k++) {
      const q = target[k], shift = state ? q.x * state.offsetX + q.y * state.offsetZ : 0;
      q.w = (waves[k][3] + t * rates[k] - shift) % (2 * Math.PI);
    }
    if (surf) return {...state, surf, time: t};
    if (!uniforms.uSeaPackets.value) return state;
    const dx = drift * windChart.x, dz = drift * windChart.y;
    const parcel = new Vector4(state.offsetX + t * dx, state.offsetZ + t * dz,
      state.currentX + dx, state.currentZ + dz);
    return {...state, curves: uniforms.uSeaCurve.value, parcel};
  }
  function display(t) {
    displayed = advance(uniforms.uWaves.value, t);
    if (surf) uniforms.oceanChart.value.set(...surf.axis, displayed.offsetX, displayed.offsetZ);
    if (displayed?.parcel) uniforms.uSeaParcel.value.copy(displayed.parcel);
    uniforms.uWaterFlow.value.set(displayed?.offsetX ?? 0, displayed?.offsetZ ?? 0,
      displayed?.currentX ?? 0, displayed?.currentZ ?? 0);
  }
  const vertex = `${seaCurveGLSL}
    #ifdef NADIR_SEA
      ${surfGLSL}
    #endif
    uniform vec4 uSeaCurve[${waves.length}];
    uniform vec4 uWaves[${waves.length}]; varying vec3 vUp, vWorld; varying float vHigh; invariant gl_Position;
    #ifdef FX_WATER_LIGHT
      uniform vec4 uWaterWind, uWaterFlow;
      uniform vec3 uBreakCos[${waves.length}], uBreakSin[${waves.length}];
      varying vec3 vWaterField, vWaterWind, vPastSea;
      varying vec2 vSeaOrbit;
    #endif
    void main() {
      vHigh = 0.; vec2 slope = vec2(0.);
      #ifdef FX_WATER_LIGHT
        // Keep short crests attached to the local water chart. The
        // compression is the first-order convergence of orbital motion.
        vec2 parcel = position.xz - uWaterFlow.xy;
        vWaterField = vec3(dot(parcel, uWaterWind.xy), dot(parcel, vec2(-uWaterWind.y, uWaterWind.x)), 0.);
        vPastSea = vec3(0.);
        vSeaOrbit = vec2(0.);
        vWaterWind = mat3(modelMatrix) * vec3(uWaterWind.x, 0., uWaterWind.y);
      #endif
      #ifdef NADIR_SEA
        vec3 history; vec2 orbit; vec4 bed; float loss;
        vec4 wave = surfWave(position.xz, surfChart.z, history, orbit, bed, loss);
        vHigh = wave.z;
        slope = -wave.xy;
        #ifdef FX_WATER_LIGHT
          vWaterField.xy = position.xz;
        #endif
      #else
      for (int k = 0; k < ${waves.length}; k++) {
        vec4 q = uWaves[k]; float turn = dot(q.xy, position.xz) + q.w;
        vec2 gradient = q.xy;
        if (uSeaPackets) turn += curvePhase(uSeaCurve[k], position.xz - uSeaParcel.xy, gradient);
        vHigh += q.z * sin(turn); slope += q.z * cos(turn) * gradient;
        #ifdef FX_WATER_LIGHT
          float freq = length(q.xy), h = q.z * sin(turn), tangent = q.z * cos(turn);
          vWaterField.z += freq * h;
          vPastSea += freq * (h * uBreakCos[k] - tangent * uBreakSin[k]);
          vSeaOrbit += (tangent / freq) * vec2(dot(gradient, uWaterWind.xy), dot(gradient, vec2(-uWaterWind.y, uWaterWind.x)));
        #endif
      }
      #endif
      vUp = normalize(mat3(modelMatrix) * vec3(-slope.x, 1., -slope.y));
      vWorld = (modelMatrix * vec4(position.x, position.y + vHigh, position.z, 1.)).xyz;
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
    }`;
  const drawn = veiled => material(shared, vertex, `uniform vec3 uColor, uAbyss, uSky, uHorizon; uniform float uDepth, uOpacity, uFoam, uTall, uTime; varying vec3 vUp, vWorld; varying float vHigh;
    void main() {
      // Short-wave filtering needs derivatives across adjacent fragments before any discard.
      sent = fxSea(FxSea(uColor, uAbyss, uSky, uHorizon, uDepth, uOpacity, uFoam, uTall, uTime), normalize(vUp),
        isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vWorld), vWorld, vHigh);
      ${veiled ? 'if (uWet && gl_FragCoord.z > texelFetch(uWaterDeep, ivec2(gl_FragCoord.xy), 0).r + 1e-6) discard;' : ''}
    }`, {uniforms, veiled, defines: {FX_WATER_LIGHT: 1}});
  // One sees the nearest side of it and no wave behind that: what is nearest is told before anything is drawn, here or, where
  // something may be behind it, apart.
  const first = new ShaderMaterial({transparent: true, colorWrite: false, vertexShader: vertex, fragmentShader: 'void main() { gl_FragColor = vec4(0.); }', uniforms}), over = drawn(true), alone = drawn(false);
  handle.position.fromArray(spec.position ?? [0, 0, 0]);
  return {handle, first: new Mesh(g, first), mesh: new Mesh(g, over), alone: [new Mesh(g, first), new Mesh(g, alone)], geometries: [g], materials: [first, over, alone],
    update(t, {camera, cullWater}) {
      time.value = t;
      display(t);
      if (rollers) {
        handle.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld));
        rollers.update(t, eye.x, eye.y, eye.z);
      }
      if (cullWater && segments >= 32) clipRows ??= waterRows(g, waves, surf ? 2 * surf.height : 0);
      clipRows?.(cullWater ? camera : null, handle.matrixWorld);
    },
    setWake(texture, x, z, span) {
      uniforms.uWaterWake.value = texture;
      uniforms.uWaterPatch.value.set(x, z, texture ? 1 / span : 0);
    },
    setFlow(field, packets, sea) {
      flow = field;
      if (surf !== sea) {
        rollers?.dispose();
        rollers = null;
        surf = sea;
        clipRows?.(null);
        clipRows = null;
        for (const mat of [first, over, alone]) {
          if (surf) mat.defines.NADIR_SEA = 1;
          else delete mat.defines.NADIR_SEA;
          mat.needsUpdate = true;
        }
        // All passes share the exact same chart, phase and solver field.
        if (surf) {
          const coast = surf.coast;
          Object.assign(uniforms, {
            seconds: time, oceanParams: {value: new Vector4(...surf.params)},
            oceanChart: {value: new Vector4()}, surfWind: {value: surf.field},
            surfChart: {value: new Vector4(coast ? 1/coast.width : 0, coast ? 1/coast.length : 0, surf.span, surf.height)},
            surfBed: {value: surf.bed ?? null}, surfResponse: {value: surf.response ?? null},
          });
          for (const mat of [over, alone]) Object.assign(mat.uniforms, uniforms);
          rollers = breakerMesh(surf.breakers, uniforms);
          if (rollers) handle.add(rollers.mesh);
        }
      }
      uniforms.uSeaPackets.value = !!field && packets;
      sampledAt = undefined;
      display(time.value);
    },
    release() { rollers?.dispose(); rollers = null; },
    sample(x, z, t) {
      if (t === time.value) return sampleWater(uniforms.uWaves.value, rates, w, d, segments, x, z, displayed);
      if (t !== sampledAt) {
        scratch ??= waves.map(wave => new Vector4(...wave));
        predicted = advance(scratch, t);
        sampledAt = t;
      }
      return sampleWater(scratch, rates, w, d, segments, x, z, predicted);
    },
    layers(put) {
      const {uWaves, uColor, uAbyss, uSky, uHorizon, uDepth, uOpacity, uFoam, uTall} = uniforms, [color, deep, sky, horizon] = [uColor, uAbyss, uSky, uHorizon].map(({value}) => value.toArray());
      put.sea(handle.matrixWorld, {size: [w, d], segments, waves: uWaves.value.map(wave => wave.toArray()), color, deep, sky, horizon, depth: uDepth.value, opacity: uOpacity.value, foam: uFoam.value, tall: uTall.value});
    }};
}

/** A box of mist. It ends at the surfaces that are drawn before it: `glance` says how far they are. */
function volume(spec, {shared, glance}) {
  const [x, y, z] = spec.size ?? [4, 4, 4], g = new BoxGeometry(x, y, z), handle = new Object3D(), says = {half: [x / 2, y / 2, z / 2], light: new Vector3(...(spec.lightDirection ?? [0, -1, 0])).normalize().toArray(), color: lightOf(spec.color ?? '#ffffff').toArray(), dense: spec.density ?? .5, noise: spec.noise ?? .5, shafts: spec.shafts ?? 0, seed: (spec.seed ?? 0) % 1024};
  const m = material(shared, 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', `uniform int uWhich;
    void main() {
      FxEye eye = fxEye();
      float end = fxEnd(eye);
      sent = fxVeil(uWhich, eye, end, vec2(0., end));
    }`, {side: BackSide, veiled: false, faint: false, uniforms: {uWhich: {value: 0}}}), mesh = new Mesh(g, m);
  handle.position.fromArray(spec.position ?? [0, 0, 0]);
  shared.told(mesh, renderer => {
    const deep = glance.look(renderer), {uTold, uDeep} = shared.uniforms;
    // Where nothing says how far things are, what stands in the mist hides all of it.
    m.depthTest = !deep; uTold.value = deep !== null; uDeep.value = deep;
  });
  return {handle, mesh, says, geometries: [g], materials: [m], layers(put) { put.mist(handle.matrixWorld, says); }};
}
/** How far what is drawn already is, for what is drawn next into the same target: a copy of its depth, which must be of floats. */
function createGlance() {
  let copy = null;
  const fits = target => target?.depthTexture?.type === FloatType;
  return {
    /** Before a picture into a target of that size: nothing can be made within one. */
    ready(renderer, target) {
      if (!fits(target)) return;
      if (copy && (copy.width !== target.width || copy.height !== target.height)) { copy.depthTexture.dispose(); copy.dispose(); copy = null; }
      if (!copy) { copy = new WebGLRenderTarget(target.width, target.height, {depthTexture: new DepthTexture(target.width, target.height, FloatType)}); renderer.initRenderTarget(copy); }
    },
    look(renderer) {
      const target = renderer.getRenderTarget(), into = copy && renderer.properties.get(copy).__webglFramebuffer;
      if (!into || !fits(target) || copy.width !== target.width || copy.height !== target.height) return null;
      const gl = renderer.getContext(), from = gl.getParameter(gl.FRAMEBUFFER_BINDING), {width, height} = copy;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, into);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, from);
      return copy.depthTexture;
    },
    dispose() { copy?.depthTexture.dispose(); copy?.dispose(); copy = null; },
  };
}

/** The waters by themselves, as those that are behind them see them: their light, the share that it hides, and how far they are. */
function createWaters(shared, waters) {
  const pool = new Scene(), was = new Color();
  let target = null;
  for (const {alone} of waters) for (const mesh of alone) { mesh.frustumCulled = mesh.matrixAutoUpdate = false; pool.add(mesh); shared.told(mesh); }
  return {
    draw(renderer, {width, height}, camera) {
      if (target && (target.width !== width || target.height !== height)) this.dispose();
      target ??= new WebGLRenderTarget(width, height, {type: HalfFloatType, depthTexture: new DepthTexture(width, height, FloatType)});
      const into = renderer.getRenderTarget(), {autoClear} = renderer, alpha = renderer.getClearAlpha();
      renderer.getClearColor(was);
      waters.forEach(({alone, handle, mesh}) => alone.forEach((one, k) => { one.matrix.copy(handle.matrixWorld); one.visible = mesh.visible; one.renderOrder = k; }));
      renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.autoClear = true;
      renderer.render(pool, camera);
      renderer.setRenderTarget(into); renderer.setClearColor(was, alpha); renderer.autoClear = autoClear;
      Object.assign(shared.uniforms.uWater, {value: target.texture}); shared.uniforms.uWaterDeep.value = target.depthTexture;
    },
    dispose() { target?.depthTexture.dispose(); target?.dispose(); target = null; },
  };
}

/** A shell around what a node is drawn by, that shows where it turns away from the eye. */
function glow(spec, {shared, target}) {
  if (!meshesOf(target).length) return null;
  // The shell of something flat is where that is: it is drawn a hair before it, a part of how far it is that no depth is too
  // coarse for, on the same place of the picture.
  const m = material(shared, `varying vec3 vNormal, vAway;
    void main() {
      vec4 at = modelViewMatrix * vec4(position, 1.);
      vNormal = normalMatrix * normal; vAway = isOrthographic ? vec3(0., 0., 1.) : -at.xyz;
      if (isOrthographic) at.z += 2e-4 * abs(at.z); else at.xyz *= 1. - 2e-4;
      gl_Position = projectionMatrix * at;
    }`,
    'uniform vec3 uColor; uniform float uStrength, uPower; varying vec3 vNormal, vAway; void main() { sent = fxRim(uColor, uStrength, uPower, dot(normalize(vNormal), normalize(vAway))); adds = true; }',
    {polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4, uniforms: {uColor: {value: lightOf(spec.color ?? '#66ccff')}, uStrength: {value: spec.intensity ?? 1}, uPower: {value: spec.power ?? 2}}});
  const handle = new Object3D(); handle.scale.setScalar(spec.scale ?? 1.08);
  return {handle, mesh: new Mesh(undefined, m), geometries: [], materials: [m], around() {
    for (const one of this.geometries.splice(0)) one.dispose();
    Object.assign(this, wholeOf(target)); this.host.add(handle);
    if (this.own) this.geometries.push(this.geometry);
    this.mesh.geometry = this.geometry;
  }, layers(put) { const {uColor, uStrength, uPower} = m.uniforms; put.rim(handle, {color: uColor.value.toArray(), strength: uStrength.value, power: uPower.value}); }};
}

const BUILD = {particles, decals: decal, billboards: billboard, trails: trail, water, volume, glow};

/**
 * Builds every effect of `effects` under `scene`/`objects` (node visuals by ID). Each has an object of its own, that says where it
 * is and whether it shows; what draws them is apart from the nodes.
 * `update(time, camera)` advances to an explicit time in seconds; before a picture that goes into a target, `ready(renderer,
 * target)` lets mist end at the surfaces that stand in it, and what is under water be seen through it. `layers(put)` says what
 * each that shows is there and then, in the order of the document, for the rays that go through it; `traced` are the objects that
 * draw those here, `shells` where the rims are, each in what it is around (`host`) and of that shape, and `remember(places)` has the trails keep
 * where their nodes were in a map, for as long as that one is.
 * With `maxParticles`, the enabled emitters share that many: by priority, then
 * by ID; one that gets less emits more slowly, one that gets nothing is empty.
 */
export function createSceneEffects(effects, objects, scene, {maxParticles} = {}, sky) {
  const emitters = effects.filter(e => e.kind === 'particles' && e.enabled !== false).map(e => ({id: e.id, sim: normalizeParticles(e), priority: e.priority}));
  const shares = maxParticles === undefined ? undefined : new Map(allocateParticleQuota(emitters, {maxParticles}).map(row => [row.id, row]));
  const count = kind => effects.filter(e => e.kind === kind).length, mists = count('volume'), root = new Group(), drawn = new Group(), glance = createGlance(), list = of => Array.from({length: mists}, of);
  // Only what is uneven asks for the noise.
  const noise = mists > 0 || effects.some(e => e.kind === 'water' || [e.sprite, e.pattern].some(mark => mark === 'smoke' || mark === 'splat')) ? Object.assign(new DataTexture(lattice(), 256, 256, RedFormat), {wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearFilter, needsUpdate: true}) : null;
  const shared = {mists, wet: count('water') > 0, uniforms: {fxLattice: {value: noise}, uPort: {value: new Vector4()}, uClip: {value: new Vector2(0, 1)}, uInto: {value: list(() => new Matrix4())}, uHalf: {value: list(() => new Vector4())}, uFalls: {value: list(() => new Vector4())}, uTint: {value: list(() => new Vector4())}, uWhen: {value: list(() => new Vector2())},
    uTold: {value: false}, uDeep: {value: null}, uWet: {value: false}, uWater: {value: null}, uWaterDeep: {value: null}},
  /** Has a mesh told of the picture that it is drawn in, and of what was drawn before it. */
  told(mesh, before) {
    mesh.userData.over = [0, 0];
    mesh.onBeforeRender = (renderer, _scene, camera, _geometry, drawn) => {
      before?.(renderer);
      renderer.getCurrentViewport(shared.uniforms.uPort.value); shared.uniforms.uClip.value.set(camera.near, camera.far);
      if (drawn.uniforms?.uOver) drawn.uniforms.uOver.value = mesh.userData.over;
      drawn.uniformsNeedUpdate = true;
    };
  }};
  if (shared.wet) shared.sky = sky ? reflectedSky(sky) : {zenith: lightOf('#8fb8e8'), horizon: lightOf('#dbe9f5')};
  if (shared.wet) shared.waterLight = {uWaterDirection: {value: new Vector3()}, uWaterLight: {value: new Vector4(0, 0, 0, -1)},
    uWaterEnvironment: {value: null}, uWaterHasEnvironment: {value: false}};
  root.name = 'effects'; root.add(drawn); scene.add(root);
  const items = [], byId = new Map(); let disposed = false, moment = 0, seen = null;
  for (const spec of effects) {
    const target = spec.attach ? objects.get(spec.attach) : undefined, item = BUILD[spec.kind](spec, {shared, target, glance, sim: shares?.get(spec.id)?.sim});
    if (!item) continue;
    Object.assign(item, {spec, target}); Object.assign(item.handle, {name: spec.id, visible: spec.enabled !== false});
    if (item.around) item.around(); else (!item.world && target ? target : root).add(item.handle);
    for (const mesh of [item.first, item.mesh]) if (mesh) {
      Object.assign(mesh, {name: spec.id, frustumCulled: false, matrixAutoUpdate: false});
      if (spec.kind !== 'volume') shared.told(mesh);
      // Where rays draw it, how far water is is told all the same, and letters are drawn.
      (item.lettered || mesh === item.first ? root : drawn).add(mesh);
    }
    items.push(item); byId.set(spec.id, item.handle);
  }
  const most = items.reduce((sum, {most = 0}) => sum + most, 0), squares = most ? createSquares(shared, most) : null, waters = items.filter(item => item.alone), pool = waters.length ? createWaters(shared, waters) : null, misty = mists > 0, kinds = new Set(), place = new Vector3();
  if (squares) drawn.add(squares.object);
  // What a host turns on later is one of them from then on.
  const known = () => { for (const {layers, handle, spec} of items) if (layers && handle.visible) kinds.add(spec.kind); };
  known();
  /** The order in which all of them are drawn, for an eye. */
  const arrange = camera => {
    const e = camera.matrixWorldInverse.elements, depth = (x, y, z) => -(e[2] * x + e[6] * y + e[10] * z + e[14]), far = object => { place.setFromMatrixPosition(object.matrixWorld); return depth(place.x, place.y, place.z); };
    const here = items.filter(item => item.shows), fogs = here.filter(item => item.says).sort((a, b) => far(b.handle) - far(a.handle)), seas = here.filter(item => item.alone), others = here.filter(item => item.mesh && !item.says && !item.alone);
    // What else lets through is drawn by Three in its turn, the furthest first, and all of this has to be in that order then.
    const veils = [...objects.values()].flatMap(meshesOf).filter(object => [object.material].flat().some(m => m?.transparent) && shown(object)).map(object => { object.updateWorldMatrix(true, false); return far(object); }), {uniforms} = shared;
    for (const [k, {handle, says, mesh}] of fogs.entries()) {
      uniforms.uInto.value[k].copy(handle.matrixWorld).invert(); uniforms.uHalf.value[k].set(...says.half, says.dense); uniforms.uFalls.value[k].set(...says.light, says.noise); uniforms.uTint.value[k].set(...says.color, says.shafts); uniforms.uWhen.value[k].set(says.seed, moment);
      mesh.material.uniforms.uWhich.value = k;
    }
    const first = !veils.length, away = fogs.map(item => far(item.handle)), wet = seas.map(item => far(item.handle));
    /** What has been drawn already when something that far is, which is not a mark on what hides what is behind it. */
    const over = (at, laid = false) => first ? [fogs.length, seas.length ? 1 : 0] : laid ? [0, 0] : [away.filter(k => k > at).length, wet.some(k => k > at) ? 1 : 0];
    const put = (mesh, order, at, laid) => { mesh.renderOrder = first ? order : laid ? -1 : 0; mesh.userData.over = over(at, laid); };
    fogs.forEach(({mesh}) => put(mesh, -4, 0));
    for (const {first: told, mesh, handle} of seas) { const at = far(handle); put(told, -3, at); put(mesh, -2, at); }
    for (const item of others) put(item.mesh, item.on && !item.on() ? -1 : 0, far(item.handle), !!item.on && !item.on());
    if (squares) {
      squares.begin();
      for (const item of here) item.squares?.(squares.add);
      for (const mesh of squares.end(depth, [...veils, ...others.filter(item => !item.on || item.on()).map(item => far(item.handle)), ...(first ? [] : [...away, ...wet])])) { const {x, y, z} = mesh.position; put(mesh, 0, depth(x, y, z)); }
    }
    // Whether anything may be under the water.
    uniforms.uWet.value = false;
    return seas.length > 0 && here.some(item => !item.alone);
  };
  const waterById = new Map(waters.map(item => [item.spec.id, item]));
  // Both transparent passes and the separate curling lip see the same
  // sky, including its non-occluded lunar path. Borrow the uniform cells
  // so a change of time or weather never requires a shader rebuild.
  let daylight;
  const optical = ['sun', 'moonDirection', 'solarTint', 'lunarTint', 'skyTint',
    'dayObscuration', 'solarEclipse', 'moonlight', 'moonTransmission',
    'nadirEyeAltitude', 'clearance', 'showers', 'showerBase', 'showerStrength'];
  function illuminate(water) {
    function bind(material) {
      if (!daylight && !material.defines.NADIR_DAY) return;
      if (daylight) {
        material.defines.NADIR_DAY = 1;
        for (const key of optical) material.uniforms[key] = daylight[key];
      } else {
        delete material.defines.NADIR_DAY;
        for (const key of optical) delete material.uniforms[key];
      }
      material.needsUpdate = true;
    }
    for (const material of water.materials) if (material.defines.FX_WATER_LIGHT) bind(material);
    water.handle.traverse(({material}) => { if (material?.defines?.NADIR_ROLLER) bind(material); });
  }
  let dips = false;
  return {object: root, objects: byId,
    // The host may draw a moving sky. All the passes and the ray layers
    // reference these same vectors, except for explicit per-water colours.
    setWaterSky(zenith, horizon) {
      if (!shared.sky || disposed) return;
      for (const rgb of [zenith, horizon]) {
        if (rgb?.length !== 3 || !rgb.every(v => Number.isFinite(v) && v >= 0)) throw new TypeError('Expected linear RGB water sky');
      }
      shared.sky.zenith.fromArray(zenith);
      shared.sky.horizon.fromArray(horizon);
    },
    setWaterEnvironment(texture, illumination) {
      if (!shared.waterLight || disposed) return;
      if (texture !== null && (!texture?.isTexture || texture.isCubeTexture || texture.isData3DTexture || texture.isDataArrayTexture || texture.isDepthTexture))
        throw new TypeError('Expected a 2D water environment texture or null');
      if (illumination && (!texture || optical.some(key => illumination[key]?.value == null)))
        throw new TypeError('Expected the complete daylight of the water panorama');
      shared.waterLight.uWaterEnvironment.value = texture;
      shared.waterLight.uWaterHasEnvironment.value = texture !== null;
      if (daylight !== illumination) {
        daylight = illumination;
        waters.forEach(illuminate);
      }
    },
    setWaterLight(direction, radiance, diffuse = 1) {
      if (!shared.waterLight || disposed) return;
      const {uWaterDirection, uWaterLight} = shared.waterLight;
      if (direction === null) {
        uWaterLight.value.set(0, 0, 0, -1);
        return;
      }
      if (direction?.length !== 3 || radiance?.length !== 3 ||
          ![0, 1, 2].every(i => Number.isFinite(direction[i]) && Number.isFinite(radiance[i]) && radiance[i] >= 0) ||
          Math.abs(Math.hypot(...direction) - 1) > 1e-6 || !Number.isFinite(diffuse) || diffuse < 0)
        throw new TypeError('Expected unit water light direction, linear RGB and nonnegative diffuse gain');
      uWaterDirection.value.fromArray(direction);
      uWaterLight.value.set(...radiance, diffuse);
    },
    setWaterWake(id, texture, x = 0, z = 0, span = 1) {
      if (texture !== null && (!texture?.isDataTexture || ![x, z, span].every(Number.isFinite) || span <= 0))
        throw new TypeError('Expected a DataTexture with a finite wake chart or null');
      waterById.get(id)?.setWake(texture, x, z, span);
    },
    setWaterFlow(id, field, packets = false, surf) {
      if (field !== null && typeof field !== 'function') throw new TypeError('Expected water flow function or null');
      const water = waterById.get(id);
      water?.setFlow(field, packets, surf);
      if (water && daylight) illuminate(water);
    },
    sampleWaterAt(id, x, z, seconds) {
      const item = waterById.get(id);
      return item && Number.isFinite(seconds) && shown(item.handle) ? item.sample(x, z, seconds) : null;
    },
    sampleWater(id, x, z) {
      const item = waterById.get(id);
      return seen && item?.shows ? item.sample(x, z, moment) : null;
    },
    /** Whether one of them has to know how far what it is drawn over is. */
    misty,
    /** The kinds of those that a ray may go through. */
    kinds,
    traced: [drawn],
    get shells() { return items.filter(item => item.around).map(({handle, host, geometry}) => ({handle, host, geometry})); },
    /** Has the rims of a node go round what it is drawn by now. */
    rehost(visual) { for (const item of items) if (item.around && item.target === visual) item.around(); },
    get moment() { return moment; },
    /** Who looked at the last `update`. */
    get eye() { return seen; },
    /** Whether any of them does. */
    get shows() { return items.some(item => item.shows); },
    layers(put) { for (const item of items) if (item.layers && shown(item.handle)) item.layers(put); },
    remember(places) {
      const kept = new Map(items.filter(item => item.history).map(item => [item.spec.id, item]));
      for (const id of [...places.keys()]) if (!kept.has(id)) places.delete(id);
      for (const [id, item] of kept) { const history = places.get(id) ?? item.history; places.set(id, item.history = Object.assign(history, {segments: item.history.segments, duration: item.history.duration})); }
    },
    // What each emitter asked for and was given; absent when the scene declares no limit.
    ...(shares ? {quota: [...shares.values()].map(({id, requested, granted}) => ({id, requested, granted}))} : {}),
    update(time, camera, options) {
      if (disposed) return;
      moment = time; seen = camera; known();
      const cullWater = options?.cullWater === true;
      if (camera.parent === null) camera.updateMatrixWorld();
      for (const item of items) {
        item.shows = shown(item.handle);
        if (item.shows) { item.handle.updateWorldMatrix(true, false); item.update?.(time, {camera, target: item.target, cullWater}); }
        for (const mesh of [item.first, item.mesh]) if (mesh) { mesh.visible = item.shows; mesh.matrix.copy(item.handle.matrixWorld); mesh.matrixWorldNeedsUpdate = true; }
      }
      dips = arrange(camera);
    },
    ready(renderer, target) {
      // Where rays go through all of this by themselves, letters alone are seen through it here.
      if (disposed || !drawn.visible && !items.some(item => item.lettered && item.shows)) return;
      if (misty) glance.ready(renderer, target);
      if (!dips) return;
      pool.draw(renderer, target, seen); shared.uniforms.uWet.value = true;
      // How far it is is told here once all that is behind it is drawn.
      for (const {first} of waters) first.renderOrder = 1;
    },
    dispose() {
      if (disposed) return; disposed = true;
      if (shared.waterLight) shared.waterLight.uWaterEnvironment.value = null;
      for (const {handle, geometries = [], materials = [], textures = [], release} of items) { release?.(); handle.removeFromParent(); for (const one of [...geometries, ...materials, ...textures]) one.dispose(); }
      squares?.dispose(); pool?.dispose(); glance.dispose(); noise?.dispose(); root.removeFromParent(); items.length = 0; byId.clear(); waterById.clear();
    }};
}
