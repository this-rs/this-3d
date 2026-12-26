// The page's side of the render contract: scenes mounted by the engine on a
// canvas and read back, surfaces drawn with their numbers, picking, a context
// lost for real, and every WebGL object counted. It judges nothing.
import {DataUtils, FloatType, NearestFilter, REVISION, RGBAFormat, ShaderMaterial, Vector3, WebGLRenderer, WebGLRenderTarget} from 'three';
import {createCaustics} from '../../src/caustics.js';
import {mountGpuOptics} from '../../src/optics-gpu.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {buildSceneV2, mountSceneV2, prepareSceneAssets} from '../../src/scene-v2.js';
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
  let mounted = null, size = null, traced = null, prepared, countInstances;
  // Read-only identity tokens for the additional prepared-asset reuse witness.
  const bitmapTokens=new WeakMap(); let nextBitmapToken=1;
  const bitmapToken=o=>{
    if(!o)return null;
    if(!bitmapTokens.has(o))bitmapTokens.set(o,nextBitmapToken++);
    return bitmapTokens.get(o);
  };
  // A document that shows none is mounted as one that has never heard of any.
  const shown = scene => scene.nodes.some(node => node.asset !== undefined) ? prepared : undefined;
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
    /** What the asset nodes of the scenes to come show: rows of an ID, the digest that was approved, and a GLB as text. */
    async assets(rows) {
      prepared = await prepareSceneAssets(await createAssetCatalog(rows.map(({glb, ...row}) => ({...row, license: 'CC0-1.0', provenance: 'this-3d', bytes: Uint8Array.from(atob(glb), letter => letter.charCodeAt(0))}))));
    },
    /** Mount through the engine's own path and read the drawing buffer back: sRGB bytes, three per pixel. `fresh` asks for a canvas that has not served. */
    mount(scene, width, height, {fresh = false, measureInstances = false, ...options} = {}, seconds = 0) {
      mounted?.dispose();
      countInstances = measureInstances;
      if (fresh) views.push(view = document.createElement('canvas'));
      mounted = mountSceneV2(view, scene, {...options, assets: shown(scene)});
      mounted.resize(width, height, 1);
      size = [width, height];
      return this.capture(seconds);
    },
    capture(seconds = 0) {
      const gl = view.getContext('webgl2');
      // What went wrong before is not of this picture: a lost context leaves things that the next one does not know.
      gl.getError();
      // One entry per indexed instanced triangle draw, including shadow passes.
      const draws = [], ownDraw = countInstances && Object.hasOwn(gl, 'drawElementsInstanced');
      const draw = gl.drawElementsInstanced;
      if (countInstances) {
        gl.drawElementsInstanced = function (mode, count, type, offset, instances) {
          if (mode === gl.TRIANGLES) draws.push(count / 3 * instances);
          return draw.call(this, mode, count, type, offset, instances);
        };
      }
      try { mounted.render(seconds); } finally {
        if (ownDraw) gl.drawElementsInstanced = draw;
        else if (countInstances) delete gl.drawElementsInstanced;
      }
      const pixels = read(gl, ...size), wrong = gl.getError();
      // A shader that is refused leaves a picture without what it draws, and says so here and nowhere else.
      if (wrong !== gl.NO_ERROR && wrong !== gl.CONTEXT_LOST_WEBGL) throw new Error('WebGL error ' + wrong);
      return {pixels, lost: gl.isContextLost(), ...info(gl), ...(countInstances ? {draws} : {})};
    },
    // Keep full-size frames in the page. Three 1080p captures would otherwise
    // send more than 18 million separate numbers over the automation protocol.
    compareInstanceDetail(scene, width, height) {
      const draw = options => this.mount(scene, width, height, {quality: 'high', measureInstances: true, ...options});
      const reference = draw(), adaptive = draw({instanceLod: true, shadowUpdates: 'manual'}), steady = this.capture();
      const error = other => adaptive.pixels.reduce((sum, value, i) => sum + Math.abs(value - other.pixels[i]), 0) / adaptive.pixels.length;
      return {renderer: reference.renderer, reference: reference.draws, adaptive: adaptive.draws, steady: steady.draws,
        meanError: error(reference), cacheError: error(steady)};
    },
    invalidateShadows() { mounted.invalidateShadows(); },
    dispose() { mounted?.dispose(); traced?.dispose(); mounted = traced = null; },
    /**
     * The light that the clear bodies of a scene bring to each of `places`, flat pieces of it by their corners: how much of what the
     * lamp sends in a square metre across its light, by the picture around the bodies and by the wider one beyond it.
     */
    fallen(scene, places, options = {}) {
      this.leave();
      const canvas = document.createElement('canvas'), renderer = new WebGLRenderer({canvas}), built = buildSceneV2(scene), bodies = scene.nodes.map(({id}) => built.objects.get(id)).filter(({material}) => material.transmission > 0);
      let lamp; built.scene.traverse(object => { if (object.isDirectionalLight) lamp ??= object; });
      const caustics = createCaustics(renderer, built.scene, lamp, bodies, options); caustics.update();
      const {cbGathered: {value: near}, cbFarther: {value: far}, cbLamp: {value: seen}} = caustics.set, wide = [0, 1].map(row => 2 / Math.hypot(...[0, 4, 8].map(at => seen.elements[at + row]))), corner = new Vector3();
      const read = ({renderTarget}) => { const {width, height} = renderTarget, halves = new Uint16Array(4 * width * height); renderer.readRenderTargetPixels(renderTarget, 0, 0, width, height, halves); return {width, height, at: (x, y) => DataUtils.fromHalfFloat(halves[4 * (y * width + x) + 1])}; };
      const pictures = [[read(near), 1], [read(far), 4]], sums = places.map(corners => {
        const flat = corners.map(p => corner.fromArray(p).applyMatrix4(seen).toArray().slice(0, 2)), [low, high] = [Math.min, Math.max].map(pick => [0, 1].map(k => pick(...flat.map(p => p[k])))), inside = p => p.every((v, k) => v > low[k] && v < high[k]);
        return pictures.map(([{width, height, at}, over]) => { let sum = 0; for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const p = [2 * (x + .5) / width - 1, 2 * (y + .5) / height - 1].map(v => v * over); if (inside(p) && !(over > 1 && p.every(v => Math.abs(v) < 1))) sum += at(x, y); } return sum * wide[0] * wide[1] * over ** 2 / (width * height); });
      });
      caustics.dispose(); built.dispose(); renderer.dispose(); renderer.forceContextLoss();
      return sums;
    },
    /** The same document by the view that has no Three, `samples` rays for each pixel, at a moment; `reset` forgets the picture before. */
    trace(scene, width, height, samples = 1, time = 0, reset = true) {
      traced ??= mountGpuOptics(own);
      traced.render(scene, width, height, {samples, time, reset, assets: shown(scene)});
      const seen = traced.readPixels();
      return {pixels: Array.from({length: 3 * width * height}, (_, k) => seen[4 * (k / 3 | 0) + k % 3])};
    },
    /** What a host may change of the scene that is mounted: where its nodes are and what they are made of, by their IDs, and its lamps, by their place in the document. */
    change({nodes = {}, lamps = {}, camera = {}}) {
      const put = (object, fields) => { for (const [name, value] of Object.entries(fields)) if (object[name]?.isColor) object[name].setRGB(...value); else if (object[name]?.fromArray) object[name].fromArray(value); else object[name] = value; };
      put(mounted.camera, camera);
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
    /** A separate ID/depth pass for the single, opaque static asset witness.
     * Never substitute its pixels for the real screen colour capture above. */
    bitmapSurfaces(scene, width, height) {
      if (scene.nodes.length !== 1 || !scene.nodes[0].asset || scene.nodes[0].material || scene.nodes[0].instances)
        throw new Error('one unoverridden static asset required');
      const built = buildSceneV2(scene, {assets: shown(scene)});
      const root = built.objects.get(scene.nodes[0].id), meshes = [];
      root?.traverse(object => { if (object.isMesh) meshes.push(object); });
      if (meshes.length !== 1 || Array.isArray(meshes[0].material)) {
        built.dispose(); throw new Error('one mesh and slot required');
      }
      const mesh = meshes[0], original = mesh.material;
      if (original.transparent || original.alphaTest || original.opacity !== 1) {
        built.dispose(); throw new Error('opaque asset required');
      }
      const renderer = new WebGLRenderer({canvas: second, antialias: false});
      const target = new WebGLRenderTarget(width, height, {type: FloatType, format: RGBAFormat,
        minFilter: NearestFilter, magFilter: NearestFilter});
      const mat = new ShaderMaterial({side: original.side,
        vertexShader: `varying float along; void main(){vec4 eye=modelViewMatrix*vec4(position,1.0); along=-eye.z; gl_Position=projectionMatrix*eye;}`,
        fragmentShader: 'varying float along; void main(){gl_FragColor=vec4(1.,along,0.,1.);}'});
      try {
        mesh.material = mat;
        renderer.setPixelRatio(1); renderer.setSize(width, height, false);
        if (!built.camera.isOrthographicCamera || width !== height) throw new Error('square ortho witness only');
        built.camera.updateProjectionMatrix(); built.scene.background = null;
        renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 1); renderer.clear();
        renderer.render(built.scene,built.camera);
        const raw = new Float32Array(width*height*4), ids=[], depth=[];
        renderer.readRenderTargetPixels(target,0,0,width,height,raw);
        const gl = renderer.getContext();
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error('bitmap guides WebGL failure');
        for (let y=0;y<height;y++) for(let x=0;x<width;x++){
          const from=4*((height-1-y)*width+x);
          ids.push(raw[from]); depth.push(raw[from+1]);
        }
        if (ids.some(v=>v!==0&&v!==1) || depth.some(v=>!Number.isFinite(v)))
          throw new Error('invalid guide buffers');
        const maps={};
        for(const key of ['map','metalnessMap','roughnessMap','normalMap']){
          const t=original[key];
          maps[key]=t?{width:t.image?.width,height:t.image?.height,colorSpace:t.colorSpace,
            magFilter:t.magFilter,minFilter:t.minFilter,wrapS:t.wrapS,wrapT:t.wrapT,flipY:t.flipY}:null;
        }
        return {ids,depth, material:{maps,metalness:original.metalness,roughness:original.roughness,
          normalScale:original.normalScale?.toArray(),side:original.side}, ...info(gl)};
      } finally { mesh.material=original; mat.dispose(); target.dispose(); renderer.dispose(); built.dispose(); }
    },
    // Read-only companion diagnostic: no material or shader replacement.
    bitmapBackgroundProfile() {
      if (!mounted) throw new Error('no real screen mounted');
      const scene=mounted.scene, lights=[];
      scene.traverse(o=>{ if(o.isLight)lights.push({kind:o.type,intensity:o.intensity,color:o.color.toArray(),position:o.position.toArray()}); });
      const meshes=[];
      mounted.objects.get('photo')?.traverse(o=>{if(o.isMesh)meshes.push(o);});
      if(meshes.length!==1||Array.isArray(meshes[0].material))throw new Error('one mounted bitmap mesh required');
      const mesh=meshes[0],m=mesh.material;
      const pictures=Object.fromEntries(['map','metalnessMap','roughnessMap','normalMap'].map(k=>[k,bitmapToken(m[k]?.source)]));
      return {background:scene.background?.isColor?scene.background.toArray():null,
        environment:scene.environment!==null,lights,identity:{prepared:bitmapToken(prepared),geometry:bitmapToken(mesh.geometry),
          material:bitmapToken(m),pictures}};
    },
    bitmapScreenProfile() {
      const gl=view.getContext('webgl2'), a=gl.getContextAttributes();
      return {antialias:a.antialias,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
        actualSamples:gl.getParameter(gl.SAMPLES), ...info(gl)};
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
