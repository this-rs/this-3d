import {fragmentShader} from './optics-shader.js';
import {
  Euler, GLSL3, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Quaternion,
  RawShaderMaterial, Scene, Vector3, WebGLRenderer,
} from 'three';
import {validateSceneV2} from './scene-schema.js';
import {orthographicFrustum} from './camera.js';

// Seven vec4 rows per analytic object and three per light leave room for
// camera and scheduling uniforms even on the minimum WebGL 2 implementation.
const maxObjects = 24, maxLights = 8;
const shapes = {sphere:0, box:1, plane:2, quad:2, cylinder:3, capsule:4, arrow:5};
const defaultLights = [
  {kind:'ambient', intensity:1.6},
  {kind:'directional', direction:[-3,-5,-3], intensity:2},
];

export function validateGpuOpticsScene(source) {
  const scene = validateSceneV2(structuredClone(source));
  if (scene.nodes.length > maxObjects || (scene.lights?.length ?? 0) > maxLights)
    throw new RangeError('GPU optics supports up to 24 nodes and 8 lights');
  if (scene.textures?.length) throw new TypeError('GPU optics does not support textures');
  const materials = new Map();
  for (const m of scene.materials ?? []) {
    if ((m.opacity ?? 1) !== 1 || m.alphaCutoff) throw new TypeError('GPU optics does not support alpha materials');
    materials.set(m.id,m);
  }
  let media = 0;
  for (const n of scene.nodes) {
    if (n.parent !== undefined || !Object.hasOwn(shapes,n.primitive?.kind))
      throw new TypeError('GPU optics requires root primitives');
    if (materials.get(n.material)?.transmission > 0) {
      if ((n.primitive.kind === 'plane' || n.primitive.kind === 'quad')) throw new TypeError('Glass requires a closed primitive');
      // The shader finds the far side of the glass from outside.
      if (n.primitive.kind === 'arrow') throw new TypeError('GPU optics requires a convex glass volume');
      if (n.visible !== false && ++media > 1)
        throw new TypeError('GPU optics supports one visible glass volume');
    }
  }
  return scene;
}

// Match the scene's linear triples and sRGB hex convention independently
// of the host application's Three colour management flags.
function linear(value = [1,1,1]) {
  if (Array.isArray(value)) return value;
  let hex = value.replace(/^#/,'');
  if (hex.length === 3) hex = [...hex].map(v=>v+v).join('');
  return [0,2,4].map(i=>{
    const v = parseInt(hex.slice(i,i+2),16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v+0.055)/1.055)**2.4;
  });
}

function uniforms() {
  const u = {};
  const add = (name,value)=>{u[name]={value};};
  for (const name of ['uCenter','uSize','uRotation','uBase','uEmission','uAbsorption','uProperties'])
    add(name,new Float32Array(maxObjects*4));
  for (const name of ['uLight','uPower','uFalloff']) add(name,new Float32Array(maxLights*4));
  for (const name of ['uEye','uFront','uRight','uUp']) add(name,new Vector3());
  for (const name of ['uCount','uLights','uGlass','uSamples']) add(name,0);
  add('uView', new Float32Array(4));
  add('uClip', new Float32Array(2));
  return u;
}

function pack(u,scene,width,height,samples) {
  const c = scene.camera ?? {};
  const eye = u.uEye.value.fromArray(c.position ?? [4,3,6]);
  const front = u.uFront.value.fromArray(c.target ?? [0,0,0]).sub(eye).normalize();
  const up = u.uUp.value.fromArray(c.up ?? [0,1,0]);
  const right = u.uRight.value.crossVectors(front,up).normalize();
  up.crossVectors(right,front);
  if (c.kind === 'orthographic') {
    // Parallel rays: fold the frustum centre into the origin of the central
    // ray and send world units per pixel in uView.w (0 means perspective).
    const f = orthographicFrustum(c,width,height), zoom = c.zoom ?? 1;
    eye.addScaledVector(right,(f.left+f.right)/2).addScaledVector(up,(f.bottom+f.top)/2);
    u.uView.value.set([width/2,height/2,height/2,(f.top-f.bottom)/(zoom*height)]);
  } else u.uView.value.set([width/2,height/2,height/(2*Math.tan((c.fov ?? 45)*Math.PI/360)),0]);
  u.uClip.value.set([c.near ?? 0.1,c.far ?? 100]);
  u.uSamples.value = samples;
  const materials = new Map((scene.materials ?? []).map(m=>[m.id,m]));
  const nodes = scene.nodes.filter(n=>n.visible !== false).sort((a,b)=>a.id<b.id?-1:1);
  u.uCount.value = nodes.length;
  u.uGlass.value = -1;
  for (const [i,n] of nodes.entries()) {
    const m = materials.get(n.material) ?? {baseColor:'#b8c6df'};
    const p = n.primitive;
    const length = p.length ?? 1, r = p.radius ?? (p.kind === 'arrow' ? length*0.035 : 0.5);
    const tall = (p.halfHeight ?? 0.5)+r;
    const size = {
      sphere:[r,r,r], cylinder:[r,(p.height ?? 1)/2,r],
      capsule:[r,tall,r], arrow:[r*2.6,length/2,r*2.6],
      box:[(p.width ?? 1)/2,(p.height ?? 1)/2,(p.depth ?? 1)/2],
      plane:[(p.width ?? 1)/2,1,(p.depth ?? 1)/2],
      quad:[(p.width ?? 1)/2,1,(p.height ?? 1)/2],
    }[p.kind];
    const axes = p.kind === "quad" ? [0,2,1] : [0,1,2];
    const scale = size.map((v,k)=>v*(Array.isArray(n.scale) ? n.scale[axes[k]] : n.scale ?? 1));
    const q = new Quaternion();
    if (n.quaternion) q.fromArray(n.quaternion).normalize();
    if (n.rotation) q.setFromEuler(new Euler(...n.rotation.map(v=>v*Math.PI/180),'XYZ'));
    // The common shader intersects XZ/+Y. Compose the XY/+Z basis on the right.
    if (p.kind === 'quad') q.multiply(new Quaternion(Math.SQRT1_2,0,0,Math.SQRT1_2));
    const emission = linear(m.emissive ?? '#000').map(v=>v*(m.emissiveIntensity ?? 1));
    const absorb = linear(m.attenuationColor).map(v=>v===0 ? 1e20 : -Math.log(v)/(m.attenuationDistance ?? 1));
    if (m.transmission > 0) u.uGlass.value = i;
    u.uCenter.value.set([...(n.position ?? [0,0,0]),shapes[p.kind]],i*4);
    u.uSize.value.set([...scale, Number(!!m.doubleSided)],i*4);
    u.uRotation.value.set(q.toArray(),i*4);
    u.uBase.value.set([...linear(m.baseColor), m.metallic ?? 0],i*4);
    u.uEmission.value.set([...emission, m.roughness ?? 0.65],i*4);
    u.uAbsorption.value.set([...absorb,m.ior ?? 1.5],i*4);
    u.uProperties.value.set([m.transmission ?? 0,Number(!!n.castsShadow),Number(!!n.receivesShadow),
      p.kind === 'capsule' ? r/tall : 0],i*4);
  }
  const lights = scene.lights ?? defaultLights;
  u.uLights.value = lights.length;
  for (const [i,l] of lights.entries()) {
    const kind = {ambient:0,directional:1,point:2}[l.kind];
    const v = l.direction ? new Vector3(...l.direction).normalize().negate().toArray() : l.position ?? [0,3,0];
    const power = linear(l.color).map(x=>x*(l.intensity ?? 1));
    u.uLight.value.set([...v,kind],i*4);
    u.uPower.value.set([...power,Number(!!l.castsShadow)],i*4);
    u.uFalloff.value.set([l.distance ?? 0,l.decay ?? 2,0,0],i*4);
  }
}

const vertexShader = `
in vec3 position;
void main() { gl_Position = vec4(position.xy,0.0,1.0); }
`;

// A dedicated WebGL 2 canvas. The fragment program owns the complete
// linear -> sRGB conversion, so Three must not apply another output pass.
export function mountGpuOptics(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function')
    throw new TypeError('GPU optics requires a canvas');
  const renderer = new WebGLRenderer({
    canvas, preserveDrawingBuffer:true, alpha:false, antialias:false, depth:false, stencil:false,
  });
  const gl = renderer.getContext();
  const scene = new Scene();
  const camera = new OrthographicCamera(-1,1,1,-1,0,1);
  const values = uniforms();
  const material = new RawShaderMaterial({
    uniforms:values, vertexShader, fragmentShader, glslVersion:GLSL3,
    blending:NoBlending, depthTest:false, depthWrite:false, toneMapped:false, defines:{},
  });
  const surface = new Mesh(new PlaneGeometry(2,2),material);
  surface.frustumCulled = false;
  scene.add(surface);
  let disposed = false, rendered = false, compileError;
  renderer.debug.onShaderError = (ctx,program,vertex,fragment)=>{
    compileError = new Error('GPU optics shader compilation failed: ' +
      [ctx.getProgramInfoLog(program),ctx.getShaderInfoLog(vertex),ctx.getShaderInfoLog(fragment)]
        .filter(Boolean).join('\n'));
  };
  function reset() { rendered = false; compileError = undefined; }
  canvas.addEventListener('webglcontextrestored',reset);
  function alive() {
    if (disposed) throw new Error('GPU optics renderer disposed');
    if (gl.isContextLost()) throw new Error('GPU optics WebGL context lost');
    if (compileError) throw compileError;
  }
  function render(source,width,height,options = {}) {
    alive();
    if (![width,height].every(x=>Number.isInteger(x)&&x>=1&&x<=4096) || width*height>1048576)
      throw new RangeError('Invalid GPU optics dimensions');
    if (!options || Object.getPrototypeOf(options)!==Object.prototype ||
        Object.keys(options).some(k=>k!=='samples'))
      throw new TypeError('Invalid GPU optics options');
    const {samples=1} = options;
    if (samples !== 1 && samples !== 4) throw new RangeError('Expected 1 or 4 samples');
    const checked = validateGpuOpticsScene(source);
    pack(values,checked,width,height,samples);
    // The kernels of capsules and arrows are compiled for the scenes that need them.
    const round = checked.nodes.some(n=>n.visible !== false && (n.primitive.kind === 'capsule' || n.primitive.kind === 'arrow'));
    if (round !== Object.hasOwn(material.defines,'CAPSULE_ARROW')) {
      material.defines = round ? {CAPSULE_ARROW:''} : {};
      material.needsUpdate = true;
    }
    rendered = false;
    if (canvas.width!==width || canvas.height!==height) renderer.setSize(width,height,false);
    if (gl.drawingBufferWidth!==width || gl.drawingBufferHeight!==height)
      throw new Error('GPU optics drawing buffer size mismatch');
    gl.disable(gl.DITHER);
    renderer.render(scene,camera);
    alive();
    rendered = true;
  }
  function readPixels() {
    alive();
    if (!rendered) throw new Error('Render a GPU optics frame before reading pixels');
    const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
    const stride=w*4;
    const data=new Uint8Array(stride*h);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    const row=new Uint8Array(stride);
    for (let y=0;y<Math.floor(h/2);y++) {
      const first=y*stride, last=(h-y-1)*stride;
      row.set(data.subarray(first,first+stride));
      data.copyWithin(first,last,last+stride);
      data.set(row,last);
    }
    return data;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextrestored',reset);
    scene.remove(surface);
    surface.geometry.dispose();
    material.dispose();
    renderer.dispose();
  }
  return {render,readPixels,dispose};
}
