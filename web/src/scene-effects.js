import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DepthTexture, DoubleSide, DynamicDrawUsage, FloatType, Group,
  InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, NormalBlending, PlaneGeometry, Quaternion, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, Vector4, WebGLRenderTarget,
} from 'three';
import {EFFECTS, FAINT, MARKS} from './effects-shader.js';
import {TrailHistory, allocateParticleQuota, fillParticles, normalizeParticles, parseColor, rand} from './scene-effects-sim.js';

// Draws the root `effects` list of a scene v2 document with Three, by the law of `effects-shader.js`. Everything is procedural (no
// texture to fetch, no new dependency). What is drawn is a pure function of the document and of a time, so `update(t)` is
// deterministic; a trail also is of what its node did before. Each also says what it is at that moment, for the rays that go
// through it (`rays-layers.js`).
const toColor = v => new Color().setRGB(...parseColor(v), SRGBColorSpace);
const lightOf = v => { const {r, g, b} = toColor(v); return new Vector3(r, g, b); };
/** A number of a colour of the screen, as light. */
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const blendOf = blend => blend === 'additive' ? AdditiveBlending : NormalBlending;
/** The way from a place of the world to the eye, whose rays may be level. */
const TO_EYE = 'vec3 toEye(vec3 place) { return isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - place); }\n';
/** `body` sets `sent`: light, and the share of it that is seen. */
const material = (vertexShader, body, {blend = 'normal', ...rest}) => new ShaderMaterial({transparent: true, depthWrite: false, blending: blendOf(blend), vertexShader, ...rest,
  fragmentShader: EFFECTS + body.replace('void main() {', 'void main() {\n  vec4 sent;').replace(/\}\s*$/, `  if (sent.a < ${FAINT}) discard;
  gl_FragColor = sent;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`)});

/** Which of `count` numbers comes first, then next, the equal ones as they are: the bits of a number of single precision go up with it. */
function sorter(count) {
  const keys = new Float32Array(count), bits = new Uint32Array(keys.buffer), ranks = new Uint32Array(count);
  let order = new Uint32Array(count), other = new Uint32Array(count);
  return {keys, sort(live) {
    for (let k = 0; k < live; k++) { const b = bits[k]; ranks[k] = b & 0x80000000 ? ~b : b | 0x80000000; order[k] = k; }
    for (const shift of [0, 11, 22]) {
      const starts = new Uint32Array(2049);
      for (let k = 0; k < live; k++) starts[(ranks[k] >>> shift & 2047) + 1]++;
      for (let k = 0; k < 2047; k++) starts[k + 1] += starts[k];
      for (let k = 0; k < live; k++) other[starts[ranks[order[k]] >>> shift & 2047]++] = order[k];
      [order, other] = [other, order];
    }
    return order;
  }};
}

/** Squares that face the camera, one draw of them all. Those that hide what is behind them are drawn from the furthest on. */
function particles(spec, {sim = normalizeParticles(spec)}) {
  const {count, blend} = sim, sorted = blend !== 'additive', rank = sorted ? sorter(count) : null, seen = new Matrix4(), middle = new Vector3();
  const pos = new Float32Array(3 * count), col = new Float32Array(4 * count), size = new Float32Array(count), drawn = sorted ? [pos, col, size].map(list => new Float32Array(list.length)) : [pos, col, size];
  const g = new InstancedBufferGeometry(), uploads = [['position', 3], ['aColor', 4], ['aSize', 1]].map(([name, items], k) => { const a = new InstancedBufferAttribute(drawn[k], items).setUsage(DynamicDrawUsage); g.setAttribute(name, a); return a; });
  g.setIndex([0, 1, 2, 2, 1, 3]); g.instanceCount = 0;
  const m = material(`uniform vec3 uMiddle; attribute vec4 aColor; attribute float aSize; flat varying vec4 vColor; varying vec2 vPlace;
    void main() {
      vPlace = 2. * vec2(gl_VertexID & 1, gl_VertexID >> 1) - 1.; vColor = aColor;
      vec4 at = modelViewMatrix * vec4(position - uMiddle, 1.);
      at.xy += .5 * aSize * vPlace;
      gl_Position = projectionMatrix * at;
    }`, `uniform int uKind; uniform float uSeed; flat varying vec4 vColor; varying vec2 vPlace;
    void main() { sent = vec4(fxLight(vColor.rgb), fxMark(uKind, vPlace, uSeed + vColor.r) * vColor.a); }`,
  {blend, uniforms: {uMiddle: {value: middle}, uKind: {value: MARKS[sim.sprite]}, uSeed: {value: sim.seed % 1024 / 1024}}});
  const o = new Mesh(g, m), at = new Vector3(); o.frustumCulled = false;
  return {object: o, geometries: [g], materials: [m],
    layers(put) {
      const {uKind: {value: mark}, uSeed: {value: seed}} = m.uniforms;
      for (let k = 0; k < g.instanceCount; k++) {
        const c = 4 * k;
        at.fromArray(pos, 3 * k).sub(middle).applyMatrix4(o.matrixWorld);
        put.square(at.toArray(), [size[k] / 2, size[k] / 2], {mark, seed: seed + col[c], light: [linear(col[c]), linear(col[c + 1]), linear(col[c + 2])], share: col[c + 3], adds: !sorted});
      }
    },
    update(t, {camera}) {
      const live = fillParticles(sim, t, pos, col, size);
      g.instanceCount = live;
      if (live === 0) return;
      // It stands where its particles are, for what is drawn before and after it.
      middle.set(0, 0, 0);
      for (let k = 0; k < 3 * live; k++) middle.setComponent(k % 3, middle.getComponent(k % 3) + pos[k] / live);
      o.position.copy(middle);
      if (sorted) {
        o.updateWorldMatrix(true, false);
        const e = seen.multiplyMatrices(camera.matrixWorldInverse, o.parent?.matrixWorld ?? seen.identity()).elements;
        for (let k = 0; k < live; k++) rank.keys[k] = e[2] * pos[3 * k] + e[6] * pos[3 * k + 1] + e[10] * pos[3 * k + 2];
        const order = rank.sort(live);
        for (let k = 0; k < live; k++) { const from = order[k]; for (let c = 0; c < 3; c++) drawn[0][3 * k + c] = pos[3 * from + c]; for (let c = 0; c < 4; c++) drawn[1][4 * k + c] = col[4 * from + c]; drawn[2][k] = size[from]; }
      }
      // The simulator writes a packed live prefix. No draw reads its unused tail.
      for (const attribute of uploads) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, live * attribute.itemSize); attribute.needsUpdate = true; }
    }};
}

/** A mark laid on a surface, from both sides. */
function decal(spec) {
  const [w, h] = spec.size, n = new Vector3(...(spec.normal ?? [0, 1, 0])).normalize(), g = new PlaneGeometry(w, h);
  // It is drawn a little before the surface that it is on, whose depth is not told finely enough from its own when it is far: an
  // eighth of a pixel, or what stands on that surface would be marked as well.
  const m = material('varying vec2 vPlace; void main() { vPlace = 2. * uv - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    'uniform vec3 uColor; uniform float uOpacity, uSeed; uniform int uKind; varying vec2 vPlace; void main() { sent = vec4(uColor, fxMark(uKind, vPlace, uSeed) * uOpacity); }',
    {blend: spec.blend, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -.125, polygonOffsetUnits: -4, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uOpacity: {value: spec.opacity ?? 1}, uKind: {value: MARKS[spec.pattern ?? 'soft']}, uSeed: {value: (spec.seed ?? 0) % 1024 / 1024}}});
  const o = new Mesh(g, m);
  o.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), n).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (spec.rotation ?? 0) * Math.PI / 180));
  o.position.fromArray(spec.position ?? [0, 0, 0]).addScaledVector(n, .003);
  return {object: o, geometries: [g], materials: [m], layers(put) { put.laid(o.matrixWorld, [w / 2, h / 2], told(m, spec)); }};
}
/** What a mark is told by, as `material` has it. */
const told = ({uniforms: {uKind, uSeed, uColor, uOpacity}}, {blend}) => ({mark: uKind.value, seed: uSeed?.value ?? 0, light: uColor.value.toArray(), share: uOpacity.value, adds: blend === 'additive'});

function textTexture(text, color) {
  if (typeof document === 'undefined') return null;
  const c = Object.assign(document.createElement('canvas'), {width: 512, height: 128}), x = c.getContext('2d');
  if (!x) return null;
  Object.assign(x, {font: 'bold 64px sans-serif', textAlign: 'center', textBaseline: 'middle', fillStyle: '#' + color.getHexString(SRGBColorSpace)}).fillText(text, 256, 64, 500);
  return Object.assign(new CanvasTexture(c), {colorSpace: SRGBColorSpace});
}
/** A sign that faces the camera. */
function billboard(spec) {
  const textual = spec.text !== undefined, map = textual ? textTexture(spec.text, toColor(spec.color ?? '#ffffff')) : null, g = new PlaneGeometry(textual ? 4 : 1, 1);
  const m = material(`uniform float uSize; varying vec2 vPlace; varying vec2 vUv;
    void main() {
      vUv = uv; vPlace = 2. * uv - 1.;
      vec4 at = modelViewMatrix * vec4(0., 0., 0., 1.);
      at.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)) * uSize;
      gl_Position = projectionMatrix * at;
    }`, `uniform vec3 uColor; uniform float uOpacity; uniform int uKind; uniform sampler2D uMap; varying vec2 vPlace; varying vec2 vUv;
    void main() { sent = vec4(uColor, ${map ? 'texture2D(uMap, vUv).a' : textual ? '0.' : 'fxMark(uKind, vPlace, 0.)'} * uOpacity); }`,
  {blend: spec.blend, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uOpacity: {value: spec.opacity ?? 1}, uMap: {value: map}, uKind: {value: MARKS[spec.icon ?? 'disc']}, uSize: {value: spec.size ?? 1}}});
  const o = new Mesh(g, m), at = new Vector3(), long = new Vector3(); o.position.fromArray(spec.position ?? [0, 0, 0]); o.frustumCulled = false;
  // What it says is a picture that only a page has.
  return {object: o, geometries: [g], materials: [m], textures: map ? [map] : [], ...(textual ? {} : {layers(put) {
    const half = [0, 1].map(k => long.setFromMatrixColumn(o.matrixWorld, k).length() * m.uniforms.uSize.value / 2);
    put.square(at.setFromMatrixPosition(o.matrixWorld).toArray(), half, told(m, spec));
  }})};
}

/** A ribbon along where a node has been, turned to the eye, thinner and fainter towards its end. */
function trail(spec) {
  const n = spec.segments ?? 32, history = new TrailHistory(n, spec.duration ?? 1), pos = new Float32Array(6 * n), alpha = new Float32Array(2 * n), index = [];
  for (let i = 0; i < n - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage)); g.setAttribute('aAlpha', new BufferAttribute(alpha, 1).setUsage(DynamicDrawUsage));
  g.setIndex(index); g.setDrawRange(0, 0);
  const m = material('attribute float aAlpha; varying float vAlpha; void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    'uniform vec3 uColor; uniform float uOpacity; varying float vAlpha; void main() { sent = vec4(uColor, vAlpha * uOpacity); }',
    {blend: spec.blend ?? 'additive', side: DoubleSide, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uOpacity: {value: spec.opacity ?? 1}}});
  const o = new Mesh(g, m), at = new Vector3(), forward = new Vector3(); o.frustumCulled = false;
  let ribbon = [];
  return {object: o, world: true, geometries: [g], materials: [m], history,
    layers(put) {
      const {uColor: {value: color}, uOpacity: {value: share}} = m.uniforms, says = {light: color.toArray(), adds: m.blending === AdditiveBlending};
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
      o.position.set(0, 0, 0);
      for (const {at} of ribbon) o.position.add(new Vector3(...at).divideScalar(ribbon.length));
      const {x, y, z} = o.position;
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

/** Three trains of waves, spread around the wind by the seed: how many radians a metre is along x and z, how high, and where it starts. */
export function wavesOf({seed = 0, waveLength = 4, waveHeight = .2, windDirection = 0}) {
  return [0, 1, 2].map(i => {
    const a = windDirection * Math.PI / 180 + (rand(seed, i, 1) - .5) * 1.2, k = 2 * Math.PI / (waveLength * (1 - .28 * i));
    return [Math.cos(a) * k, Math.sin(a) * k, waveHeight * (1 - .3 * i) / (1 + i), rand(seed, i, 2) * Math.PI * 2];
  });
}
/** Where each of them is at a moment, within a turn. */
export const turnsOf = (waves, t, speed = 1) => waves.map(([x, z, , from]) => (from + t * speed * Math.sqrt(9.81 * Math.hypot(x, z))) % (2 * Math.PI));
function water(spec) {
  const [w, d] = spec.size ?? [20, 20], segments = spec.segments ?? 64, g = new PlaneGeometry(w, d, segments, segments).rotateX(-Math.PI / 2), time = {value: 0}, waves = wavesOf(spec);
  const uniforms = {uTime: time, uWaves: {value: waves.map(wave => new Vector4(...wave))}, uColor: {value: lightOf(spec.color ?? '#1e6f8f')}, uDeep: {value: lightOf(spec.absorptionColor ?? '#0a3a4a')}, uSky: {value: lightOf(spec.skyColor ?? '#8fb8e8')}, uHorizon: {value: lightOf(spec.horizonColor ?? '#dbe9f5')},
    uDepth: {value: spec.depth ?? 2}, uOpacity: {value: spec.opacity ?? .85}, uFoam: {value: spec.foam ?? .4}, uTall: {value: spec.waveHeight ?? .2}};
  const vertex = `uniform vec4 uWaves[3]; varying vec3 vUp, vWorld; varying float vHigh; invariant gl_Position;
    void main() {
      vHigh = 0.; vec2 slope = vec2(0.);
      for (int k = 0; k < 3; k++) { vec4 q = uWaves[k]; float turn = dot(q.xy, position.xz) + q.w; vHigh += q.z * sin(turn); slope += q.z * cos(turn) * q.xy; }
      vUp = normalize(mat3(modelMatrix) * vec3(-slope.x, 1., -slope.y));
      vWorld = (modelMatrix * vec4(position.x, position.y + vHigh, position.z, 1.)).xyz;
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
    }`;
  const m = material(vertex, `${TO_EYE}uniform vec3 uColor, uDeep, uSky, uHorizon; uniform float uDepth, uOpacity, uFoam, uTall, uTime; varying vec3 vUp, vWorld; varying float vHigh;
    void main() { sent = fxSea(FxSea(uColor, uDeep, uSky, uHorizon, uDepth, uOpacity, uFoam, uTall, uTime), normalize(vUp), toEye(vWorld), vWorld, vHigh); }`, {uniforms});
  // One sees the nearest side of it and no wave behind that: what is nearest is told before anything is drawn.
  const first = new ShaderMaterial({transparent: true, colorWrite: false, vertexShader: vertex, fragmentShader: 'void main() { gl_FragColor = vec4(0.); }', uniforms});
  const o = new Mesh(g, first), over = new Mesh(g, m);
  o.add(over); o.position.fromArray(spec.position ?? [0, 0, 0]); o.frustumCulled = over.frustumCulled = false;
  // Where rays draw it, what is nearest is told all the same.
  return {object: o, traced: over, geometries: [g], materials: [first, m], update(t) { time.value = t; turnsOf(waves, t, spec.waveSpeed).forEach((turn, k) => { uniforms.uWaves.value[k].w = turn; }); },
    layers(put) {
      const {uWaves, uColor, uDeep, uSky, uHorizon, uDepth, uOpacity, uFoam, uTall} = uniforms, [color, deep, sky, horizon] = [uColor, uDeep, uSky, uHorizon].map(({value}) => value.toArray());
      put.sea(o.matrixWorld, {size: [w, d], segments, waves: uWaves.value.map(wave => wave.toArray()), color, deep, sky, horizon, depth: uDepth.value, opacity: uOpacity.value, foam: uFoam.value, tall: uTall.value});
    }};
}

/** A box of mist. It ends at the surfaces that are drawn before it: `glance` says how far they are. */
function volume(spec, {glance}) {
  const [x, y, z] = spec.size ?? [4, 4, 4], g = new BoxGeometry(x, y, z), inverse = new Matrix4();
  const m = material('varying vec3 vPlace; void main() { vPlace = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    `uniform vec3 uColor, uHalf, uLight; uniform float uDense, uNoise, uShafts, uTime, uSeed; uniform vec2 uClip; uniform bool uTold; uniform mat4 uInto; uniform highp sampler2D uAway; varying vec3 vPlace;
    void main() {
      vec3 front = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]), into = mat3(uInto) * front, along = into, from = vPlace;
      float unit = 1.;
      if (isOrthographic) from -= into * dot(vPlace - (uInto * vec4(cameraPosition, 1.)).xyz, into) / dot(into, into);
      else { from = (uInto * vec4(cameraPosition, 1.)).xyz; along = vPlace - from; }
      // A metre along the axis of the camera is that many along the ray in the frame of the box.
      vec3 world = inverse(mat3(uInto)) * along;
      float span = length(along), far = 1e9;
      unit = span / dot(world, front);
      if (uTold) { float d = texelFetch(uAway, ivec2(gl_FragCoord.xy), 0).r; if (d < 1.) far = (isOrthographic ? mix(uClip.x, uClip.y, d) : uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x))) * unit; }
      sent = vec4(uColor, fxMist(FxMist(uHalf, uLight, uDense, uNoise, uShafts, uSeed, uTime), from, along / span, uClip.x * unit, far));
    }`, {side: BackSide, uniforms: {uColor: {value: lightOf(spec.color ?? '#ffffff')}, uDense: {value: spec.density ?? .5}, uNoise: {value: spec.noise ?? .5}, uShafts: {value: spec.shafts ?? 0}, uLight: {value: new Vector3(...(spec.lightDirection ?? [0, -1, 0])).normalize()}, uHalf: {value: new Vector3(x, y, z).multiplyScalar(.5)},
      uInto: {value: inverse}, uTime: {value: 0}, uSeed: {value: (spec.seed ?? 0) % 1024}, uClip: {value: new Vector2(0, 1)}, uTold: {value: false}, uAway: {value: null}}});
  const o = new Mesh(g, m); o.position.fromArray(spec.position ?? [0, 0, 0]); o.frustumCulled = false;
  o.onBeforeRender = (renderer, _scene, camera) => {
    const {uniforms} = m, away = glance.look(renderer);
    // Where nothing says how far things are, what stands in the mist hides all of it.
    m.depthTest = !away; uniforms.uTold.value = away !== null; uniforms.uAway.value = away; uniforms.uClip.value.set(camera.near, camera.far); m.uniformsNeedUpdate = true;
  };
  return {object: o, geometries: [g], materials: [m], update(t) { o.updateWorldMatrix(true, false); inverse.copy(o.matrixWorld).invert(); m.uniforms.uTime.value = t; },
    layers(put) {
      const {uHalf, uLight, uColor, uDense, uNoise, uShafts, uSeed} = m.uniforms;
      put.mist(o.matrixWorld, {half: uHalf.value.toArray(), light: uLight.value.toArray(), color: uColor.value.toArray(), dense: uDense.value, noise: uNoise.value, shafts: uShafts.value, seed: uSeed.value});
    }};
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

/** A shell around the first mesh of a node, that shows where it turns away from the eye. */
function glow(spec, {target}) {
  let source = null;
  target.traverse(child => { if (!source && child.isMesh) source = child; });
  if (!source) return null;
  const m = material('varying vec3 vNormal, vAway; void main() { vec4 at = modelViewMatrix * vec4(position, 1.); vNormal = normalMatrix * normal; vAway = isOrthographic ? vec3(0., 0., 1.) : -at.xyz; gl_Position = projectionMatrix * at; }',
    'uniform vec3 uColor; uniform float uStrength, uPower; varying vec3 vNormal, vAway; void main() { sent = fxRim(uColor, uStrength, uPower, dot(normalize(vNormal), normalize(vAway))); }',
    // The shell of something flat is where that is: it is drawn a hair before it.
    {blend: 'additive', polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4, uniforms: {uColor: {value: lightOf(spec.color ?? '#66ccff')}, uStrength: {value: spec.intensity ?? 1}, uPower: {value: spec.power ?? 2}}});
  const o = new Mesh(source.geometry, m); o.scale.setScalar(spec.scale ?? 1.08); o.raycast = () => {};
  return {object: o, geometries: [], materials: [m], host: source, layers(put) { const {uColor, uStrength, uPower} = m.uniforms; put.rim(o, {color: uColor.value.toArray(), strength: uStrength.value, power: uPower.value}); }};
}

const BUILD = {particles, decals: decal, billboards: billboard, trails: trail, water, volume, glow};

const shown = object => { for (let o = object; o; o = o.parent) if (!o.visible) return false; return true; };
/**
 * Builds every effect of `effects` under `scene`/`objects` (node visuals by ID).
 * `update(time, camera)` advances to an explicit time in seconds; before a picture that goes into a target, `ready(renderer,
 * target)` lets mist end at the surfaces that stand in it. `layers(put)` says what each that shows is there and then, in the
 * order of the document, for the rays that go through it; `traced` are the objects that stand for them here, `shells` those of
 * the rims, each in the mesh that it is around, and `remember(places)` has the trails keep where their nodes were in a map, for
 * as long as that one is.
 * With `maxParticles`, the enabled emitters share that many: by priority, then
 * by ID; one that gets less emits more slowly, one that gets nothing is empty.
 */
export function createSceneEffects(effects, objects, scene, {maxParticles} = {}) {
  const emitters = effects.filter(e => e.kind === 'particles' && e.enabled !== false).map(e => ({id: e.id, sim: normalizeParticles(e), priority: e.priority}));
  const shares = maxParticles === undefined ? undefined : new Map(allocateParticleQuota(emitters, {maxParticles}).map(row => [row.id, row]));
  const root = new Group(), glance = createGlance(); root.name = 'effects'; scene.add(root);
  const items = [], byId = new Map(); let disposed = false;
  for (const spec of effects) {
    const target = spec.attach ? objects.get(spec.attach) : undefined, item = BUILD[spec.kind](spec, {target, glance, sim: shares?.get(spec.id)?.sim});
    if (!item) continue;
    Object.assign(item, {spec, target}); Object.assign(item.object, {name: spec.id, visible: spec.enabled !== false});
    (item.host ?? (!item.world && target ? target : root)).add(item.object);
    items.push(item); byId.set(spec.id, item.object);
  }
  const misty = items.some(({spec}) => spec.kind === 'volume'), kinds = new Set();
  // What a host turns on later is one of them from then on.
  const count = () => { for (const {layers, object, spec} of items) if (layers && object.visible) kinds.add(spec.kind); };
  let moment = 0;
  count();
  return {object: root, objects: byId,
    /** Whether one of them has to know how far what it is drawn over is. */
    misty,
    /** The kinds of those that a ray may go through. */
    kinds,
    traced: items.filter(item => item.layers).map(item => item.traced ?? item.object),
    shells: items.filter(item => item.host).map(item => item.object),
    get moment() { return moment; },
    layers(put) { for (const item of items) if (item.layers && shown(item.object)) item.layers(put); },
    remember(places) {
      const kept = new Map(items.filter(item => item.history).map(item => [item.spec.id, item]));
      for (const id of [...places.keys()]) if (!kept.has(id)) places.delete(id);
      for (const [id, item] of kept) { const history = places.get(id) ?? item.history; places.set(id, item.history = Object.assign(history, {segments: item.history.segments, duration: item.history.duration})); }
    },
    // What each emitter asked for and was given; absent when the scene declares no limit.
    ...(shares ? {quota: [...shares.values()].map(({id, requested, granted}) => ({id, requested, granted}))} : {}),
    update(time, camera) {
      if (disposed) return;
      moment = time; count();
      if (camera.parent === null) camera.updateMatrixWorld();
      for (const item of items) if (item.object.visible && item.update) item.update(time, {camera, target: item.target});
    },
    ready(renderer, target) { if (!disposed && misty) glance.ready(renderer, target); },
    dispose() {
      if (disposed) return; disposed = true;
      for (const {object, geometries, materials, textures = []} of items) { object.removeFromParent(); for (const one of [...geometries, ...materials, ...textures]) one.dispose(); }
      glance.dispose(); root.removeFromParent(); items.length = 0; byId.clear();
    }};
}
