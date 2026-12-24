// The page's side of the render contract: scenes mounted by the engine on a
// canvas and read back, surfaces drawn with their numbers, picking, a context
// lost for real, and every WebGL object counted. It judges nothing.
import {FloatType, NearestFilter, REVISION, RGBAFormat, ShaderMaterial, WebGLRenderer, WebGLRenderTarget} from 'three';
import {mountGpuOptics} from '../../src/optics-gpu.js';
import {buildSceneV2, mountSceneV2} from '../../src/scene-v2.js';
import {pickSceneObject} from '../../src/three.js';

// Every WebGL object created and deleted, per context: what is still alive is counted, not inferred.
// A lost context takes its objects with it: they are forgotten at the loss, by epoch.
const live = new WeakMap(), owned = new WeakMap(), epochs = new WeakMap();
const epoch = context => epochs.get(context) ?? 0;
const counts = context => {
  if (!live.has(context)) live.set(context, {buffers: 0, textures: 0, programs: 0, shaders: 0, framebuffers: 0, renderbuffers: 0, vertexArrays: 0});
  return live.get(context);
};
for (const [kind, create, destroy] of [['buffers', 'createBuffer', 'deleteBuffer'], ['textures', 'createTexture', 'deleteTexture'],
  ['programs', 'createProgram', 'deleteProgram'], ['shaders', 'createShader', 'deleteShader'], ['framebuffers', 'createFramebuffer', 'deleteFramebuffer'],
  ['renderbuffers', 'createRenderbuffer', 'deleteRenderbuffer'], ['vertexArrays', 'createVertexArray', 'deleteVertexArray']]) {
  const proto = WebGL2RenderingContext.prototype, make = proto[create], drop = proto[destroy];
  proto[create] = function (...args) {
    const object = make.apply(this, args);
    if (object) { counts(this)[kind]++; owned.set(object, epoch(this)); }
    return object;
  };
  proto[destroy] = function (object) {
    if (object && owned.get(object) === epoch(this)) counts(this)[kind]--;
    if (object) owned.delete(object);
    return drop.call(this, object);
  };
}

/** `view` shows what the engine mounts; `second` is drawn on for surfaces. Numbers and lists only go in and out. */
export function createStage(view, second) {
  let mounted = null, size = null, traced = null;
  // All that were drawn on: one that has never served can be asked for.
  const views = [view];
  // The canvas of the view that has no Three, once it is asked for.
  const own = document.createElement('canvas');
  // Rows from the top, as the tracer stores them.
  function read(gl, width, height) {
    const raw = new Uint8Array(width * height * 4), out = new Array(width * height * 3);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = 4 * ((height - 1 - y) * width + x), to = 3 * (y * width + x);
      out[to] = raw[from]; out[to + 1] = raw[from + 1]; out[to + 2] = raw[from + 2];
    }
    return out;
  }
  const info = gl => {
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return {renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), version: gl.getParameter(gl.VERSION)};
  };
  return {
    /** The version of Three that draws. */
    three: () => Number.parseInt(REVISION, 10),
    /** Mount through the engine's own path and read the drawing buffer back: sRGB bytes, three per pixel. `fresh` asks for a canvas that has not served. */
    mount(scene, width, height, {fresh = false, ...options} = {}, seconds = 0) {
      mounted?.dispose();
      if (fresh) views.push(view = document.createElement('canvas'));
      mounted = mountSceneV2(view, scene, options);
      mounted.resize(width, height, 1);
      size = [width, height];
      return this.capture(seconds);
    },
    corners() {
      const {renderer, corners, uniforms} = globalThis.cbProbe, {width, height} = corners, value = h => { const e = h >> 10 & 31, m = h & 1023; return (h & 32768 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? NaN : (1 + m / 1024) * 2 ** (e - 15)); };
      const all = [0, 1, 2].map(k => { const half = new Uint16Array(4 * width * height); renderer.readRenderTargetPixels(corners, 0, 0, width, height, half, undefined, k); return Float32Array.from(half, value); });
      const unfold = (x, y) => { let n = [x, y, 1 - Math.abs(x) - Math.abs(y)]; const under = Math.max(-n[2], 0); n[0] += n[0] < 0 ? under : -under; n[1] += n[1] < 0 ? under : -under; const l = Math.hypot(...n); return n.map(v => v / l); }, kind = n => n[1] > .7 ? 'haut' : n[1] < -.7 ? 'bas' : 'côté';
      const groups = {}; const size = uniforms.cbSize.value;
      for (let k = 0; k < width * height; k++) { const turned = all[1][4 * k + 3]; if (!(turned > 0)) continue; const x = all[0][4 * k] + all[0][4 * k + 2] + size / 2, y = all[0][4 * k + 1] + all[0][4 * k + 3] + size / 2, a = unfold(all[2][4 * k], all[2][4 * k + 1]), b = unfold(all[2][4 * k + 2], all[2][4 * k + 3]).map(v => -v), name = `${turned} ${kind(a)}>${kind(b)}`;
        const g = groups[name] ??= {n: 0, x: [1e9, -1e9], y: [1e9, -1e9], light: 0, far: []}; g.n++; g.x = [Math.min(g.x[0], x), Math.max(g.x[1], x)]; g.y = [Math.min(g.y[0], y), Math.max(g.y[1], y)]; g.light += all[1][4 * k + 1]; (g.all ??= []).push([k % width, k / width | 0, Math.round(x), Math.round(y), a.map(v => Number(v.toFixed(3))), b.map(v => Number(v.toFixed(3))), Number(all[1][4 * k + 1].toFixed(3))]); }
      for (const g of Object.values(groups)) { const mid = q => { const l = g.all.map(r => r[q]).sort((a, b) => a - b); return l[l.length >> 1]; }, mx = mid(2), my = mid(3); g.far = g.all.sort((p, q) => Math.hypot(q[2] - mx, q[3] - my) - Math.hypot(p[2] - mx, p[3] - my)).slice(0, 6); delete g.all; g.light = Math.round(g.light); g.x = g.x.map(Math.round); g.y = g.y.map(Math.round); }
      return {map: Array.from(uniforms.cbMap.value.elements, v => Number(v.toPrecision(6))), groups};
    },
    probe() {
      const {renderer, gathered} = globalThis.cbProbe, {width, height} = gathered, half = new Uint16Array(4 * width * height); renderer.readRenderTargetPixels(gathered, 0, 0, width, height, half);
      const value = h => { const e = h >> 10 & 31, m = h & 1023; return e === 0 ? m * 2 ** -24 : e === 31 ? NaN : (1 + m / 1024) * 2 ** (e - 15); };
      const out = [0, 0, 0]; let most = 0, bad = 0; for (let k = 0; k < half.length; k++) { const v = value(half[k]); if (Number.isNaN(v)) bad++; else if (k % 4 < 3) { out[k % 4] += v; most = Math.max(most, v); } }
      return {sum: out.map(Math.round), most: Math.round(most), bad};
    },
    capture(seconds = 0) {
      const gl = view.getContext('webgl2');
      // What went wrong before is not of this picture: a lost context leaves things that the next one does not know.
      gl.getError();
      mounted.render(seconds);
      const pixels = read(gl, ...size), wrong = gl.getError();
      // A shader that is refused leaves a picture without what it draws, and says so here and nowhere else.
      if (wrong !== gl.NO_ERROR && wrong !== gl.CONTEXT_LOST_WEBGL) throw new Error('WebGL error ' + wrong);
      return {pixels, lost: gl.isContextLost(), ...info(gl)};
    },
    dispose() { mounted?.dispose(); traced?.dispose(); mounted = traced = null; },
    /** The same document by the view that has no Three, `samples` rays for each pixel, at a moment; `reset` forgets the picture before. */
    trace(scene, width, height, samples = 1, time = 0, reset = true) {
      traced ??= mountGpuOptics(own);
      traced.render(scene, width, height, {samples, time, reset});
      const seen = traced.readPixels();
      return {pixels: Array.from({length: 3 * width * height}, (_, k) => seen[4 * (k / 3 | 0) + k % 3])};
    },
    /** What a host may change of the scene that is mounted: where its nodes are and what they are made of, by their IDs, and its lamps, by their place in the document. */
    change({nodes = {}, lamps = {}}) {
      const put = (object, fields) => { for (const [name, value] of Object.entries(fields)) if (object[name]?.isColor) object[name].setRGB(...value); else if (object[name]?.fromArray) object[name].fromArray(value); else object[name] = value; };
      for (const [id, {material = {}, ...fields}] of Object.entries(nodes)) { const object = mounted.objects.get(id); put(object, fields); put(object.material, material); }
      const lights = [];
      mounted.scene.traverse(object => { if (object.isLight) lights.push(object); });
      for (const [index, fields] of Object.entries(lamps)) put(lights[index], fields);
    },
    /** Leave the context as another renderer may: what is drawn is added to what is there, from the other side, and tells no depth. */
    leave() {
      const gl = view.getContext('webgl2');
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.cullFace(gl.FRONT);
    },
    /** The picture with Three's own dome in the place of ours, for the same sky by formula. */
    async borrowSky({turbidity = 2, sunIntensity = 1, sunDirection = [0, .5, -1]}) {
      const {Sky} = await import('three/addons/objects/Sky.js'), ours = mounted.scene.getObjectByName('sky'), theirs = new Sky(), {uniforms} = theirs.material;
      uniforms.turbidity.value = turbidity; uniforms.rayleigh.value = Math.max(.1, sunIntensity); uniforms.sunPosition.value.fromArray(sunDirection).normalize();
      theirs.position.copy(mounted.camera.position); theirs.scale.setScalar(.45 * mounted.camera.far); theirs.frustumCulled = false;
      ours.visible = false; mounted.scene.add(theirs);
      try { return this.capture(); } finally { mounted.scene.remove(theirs); theirs.geometry.dispose(); theirs.material.dispose(); ours.visible = true; }
    },
    /** Lose the context for real, and get it back. Resolves once the engine has been told. */
    async loseAndRestore() {
      const gl = view.getContext('webgl2'), extension = gl.getExtension('WEBGL_lose_context');
      const event = name => new Promise(resolve => view.addEventListener(name, resolve, {once: true}));
      const lost = event('webglcontextlost');
      extension.loseContext();
      await lost;
      const during = gl.isContextLost();
      epochs.set(gl, epoch(gl) + 1);
      live.delete(gl);
      const restored = event('webglcontextrestored');
      // The browser refuses to restore from inside the dispatch of the loss.
      await new Promise(resolve => setTimeout(resolve, 0));
      extension.restoreContext();
      await restored;
      return {during, after: gl.isContextLost()};
    },
    /**
     * What WebGL rasterises of the scene the engine builds: which surface, numbered as the tracer numbers them (nodes in
     * lexical order of their IDs, each instance for one), and its depth in metres along the camera axis. With `picks`, also
     * what `pickSceneObject` finds at the centre of each pixel, numbered the same way.
     */
    surfaces(scene, width, height, {picks = false} = {}) {
      const built = buildSceneV2(scene);
      const renderer = new WebGLRenderer({canvas: second, antialias: false});
      const target = new WebGLRenderTarget(width, height, {type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter});
      const owned = [], first = new Map();
      let next = 1;
      for (const node of [...scene.nodes].sort((a, b) => a.id < b.id ? -1 : 1)) { first.set(node.id, next); next += node.instances?.length ?? 1; }
      for (const [id, object] of built.objects) if (object.isMesh) {
        object.material = new ShaderMaterial({uniforms: {number: {value: first.get(id)}}, side: object.material.side,
          vertexShader: `uniform float number; varying float along; flat out float surface;
            void main(){ vec4 place = vec4(position, 1.0); surface = number;
            #ifdef USE_INSTANCING
              place = instanceMatrix * place; surface += float(gl_InstanceID);
            #endif
              vec4 eye = modelViewMatrix * place; along = -eye.z; gl_Position = projectionMatrix * eye; }`,
          fragmentShader: 'varying float along; flat in float surface; void main(){ gl_FragColor = vec4(surface, along, 0.0, 1.0); }'});
        owned.push(object.material);
      }
      try {
        renderer.setPixelRatio(1); renderer.setSize(width, height, false);
        built.camera.aspect = width / height; built.camera.updateProjectionMatrix();
        built.scene.background = null;
        renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 1); renderer.clear();
        renderer.render(built.scene, built.camera);
        const raw = new Float32Array(width * height * 4), ids = new Array(width * height), depth = new Array(width * height), found = [];
        renderer.readRenderTargetPixels(target, 0, 0, width, height, raw);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const from = 4 * ((height - 1 - y) * width + x);
          ids[y * width + x] = raw[from]; depth[y * width + x] = raw[from + 1];
          if (!picks) continue;
          // The page is wider than the picture and does not start at its corner: a pointer is where it is on the page.
          const hit = pickSceneObject(built.camera, built.objects, {clientX: 30 + 7 * (x + .5), clientY: 12 + 7 * (y + .5), rect: {left: 30, top: 12, width: 7 * width, height: 7 * height}});
          found.push(hit ? first.get(hit.id) + (hit.instanceId ?? 0) : 0);
        }
        return {ids, depth, ...(picks ? {picks: found} : {})};
      } finally { for (const material of owned) material.dispose(); target.dispose(); renderer.dispose(); built.dispose(); }
    },
    /** WebGL objects of the contexts drawn on that were created and not deleted. */
    live() { const all = {}; for (const canvas of [...views, own]) for (const [kind, count] of Object.entries(counts(canvas.getContext('webgl2')))) all[kind] = (all[kind] ?? 0) + count; return all; },
    /** Move a node of the mounted scene, as a host animating it would. */
    move(id, dx) { mounted.objects.get(id).position.x += dx; },
    /**
     * What a frame of the mounted scene costs, over `frames` of them after `warm` others, in milliseconds: until the page has
     * told all of it, until it is drawn, and what the graphics processor says of itself, where it does. `moving` goes to and fro;
     * `time` is the moment of the first, and each is a sixtieth of a second after the one before.
     */
    async cost({frames = 60, warm = 10, moving, time = 0} = {}) {
      const {createGpuTimer} = await import('../../authoring/world-profile.js');
      const gl = view.getContext('webgl2'), timer = createGpuTimer(gl, {keep: frames, pending: frames + warm}), told = [], drawn = [], pixel = new Uint8Array(4);
      const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1], turn = () => new Promise(resolve => setTimeout(resolve, 0));
      try {
        for (let k = 0; k < warm + frames; k++) {
          await turn(); timer.poll();
          if (moving) this.move(moving, k % 2 ? -.01 : .01);
          const start = performance.now(), now = time + k / 60;
          if (k < warm) mounted.render(now); else timer.time('frame', () => mounted.render(now));
          const mid = performance.now();
          // One pixel read back: the page waits for the whole frame.
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          if (k >= warm) { told.push(mid - start); drawn.push(performance.now() - start); }
        }
        for (let n = 0; n < 200 && timer.report().pending; n++) { await new Promise(resolve => setTimeout(resolve, 5)); timer.poll(); }
        const {status, passes} = timer.report();
        return {told: middle(told), drawn: middle(drawn), graphics: passes.frame?.median ?? status};
      } finally { timer.dispose(); }
    },
  };
}
