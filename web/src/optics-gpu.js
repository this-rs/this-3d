import {
  Euler, GLSL3, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Quaternion,
  RawShaderMaterial, Scene, Vector3, WebGLRenderer,
} from 'three';
import {validateSceneV2} from './scene-schema.js';

// Seven vec4 rows per analytic object and three per light leave room for
// camera and scheduling uniforms even on the minimum WebGL 2 implementation.
const maxObjects = 24, maxLights = 8;
const shapes = {sphere:0, box:1, plane:2, cylinder:3};
const defaultLights = [
  {kind:'ambient', intensity:1.6},
  {kind:'directional', direction:[-3,-5,-3], intensity:2},
];

export function validateGpuOpticsScene(source) {
  const scene = validateSceneV2(structuredClone(source));
  if (scene.camera?.kind === 'orthographic') throw new TypeError('GPU optics requires perspective');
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
      throw new TypeError('GPU optics requires root sphere, box, plane or cylinder primitives');
    if (materials.get(n.material)?.transmission > 0) {
      if (n.primitive.kind === 'plane') throw new TypeError('Glass requires a closed primitive');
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
  u.uView.value.set([width/2,height/2,height/(2*Math.tan((c.fov ?? 45)*Math.PI/360)),0]);
  u.uClip.value.set([c.near ?? 0.1,c.far ?? 100]);
  u.uSamples.value = samples;
  const materials = new Map((scene.materials ?? []).map(m=>[m.id,m]));
  const nodes = scene.nodes.filter(n=>n.visible !== false).sort((a,b)=>a.id<b.id?-1:1);
  u.uCount.value = nodes.length;
  u.uGlass.value = -1;
  for (const [i,n] of nodes.entries()) {
    const m = materials.get(n.material) ?? {baseColor:'#b8c6df'};
    const p = n.primitive;
    const r = p.radius ?? 0.5;
    const size = {
      sphere:[r,r,r], cylinder:[r,(p.height ?? 1)/2,r],
      box:[(p.width ?? 1)/2,(p.height ?? 1)/2,(p.depth ?? 1)/2],
      plane:[(p.width ?? 1)/2,1,(p.depth ?? 1)/2],
    }[p.kind];
    const scale = size.map((v,k)=>v*(Array.isArray(n.scale) ? n.scale[k] : n.scale ?? 1));
    const q = new Quaternion();
    if (n.quaternion) q.fromArray(n.quaternion).normalize();
    if (n.rotation) q.setFromEuler(new Euler(...n.rotation.map(v=>v*Math.PI/180),'XYZ'));
    const emission = linear(m.emissive ?? '#000').map(v=>v*(m.emissiveIntensity ?? 1));
    const absorb = linear(m.attenuationColor).map(v=>v===0 ? 1e20 : -Math.log(v)/(m.attenuationDistance ?? 1));
    if (m.transmission > 0) u.uGlass.value = i;
    u.uCenter.value.set([...(n.position ?? [0,0,0]),shapes[p.kind]],i*4);
    u.uSize.value.set([...scale, Number(!!m.doubleSided)],i*4);
    u.uRotation.value.set(q.toArray(),i*4);
    u.uBase.value.set([...linear(m.baseColor), m.metallic ?? 0],i*4);
    u.uEmission.value.set([...emission, m.roughness ?? 0.65],i*4);
    u.uAbsorption.value.set([...absorb,m.ior ?? 1.5],i*4);
    u.uProperties.value.set([m.transmission ?? 0,Number(!!n.castsShadow),Number(!!n.receivesShadow),0],i*4);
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

const fragmentShader = `
precision highp float;
precision highp int;
uniform vec3 uEye, uFront, uRight, uUp;
uniform vec4 uView;
uniform vec2 uClip;
uniform int uCount, uLights, uGlass, uSamples;
uniform vec4 uCenter[${maxObjects}], uSize[${maxObjects}], uRotation[${maxObjects}];
uniform vec4 uBase[${maxObjects}], uEmission[${maxObjects}], uAbsorption[${maxObjects}], uProperties[${maxObjects}];
uniform vec4 uLight[${maxLights}], uPower[${maxLights}], uFalloff[${maxLights}];
out vec4 outColor;
const float FAR = 1.e20;
const float EPS = 0.000002;
const vec3 SKY = vec3(0.005182,0.009134,0.020289);
const int SPHERE = 0, BOX = 1, PLANE = 2, CYLINDER = 3;

float peak(vec3 v) { return max(max(v.x,v.y),v.z); }
vec3 rotateBy(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz,cross(q.xyz,v) + q.w*v);
}
vec3 localVector(int i, vec3 v) {
  vec4 q = uRotation[i];
  return rotateBy(vec4(-q.xyz,q.w),v) / uSize[i].xyz;
}
bool insideGlass(vec3 p) {
  if (uGlass < 0) return false;
  vec3 v = localVector(uGlass,p-uCenter[uGlass].xyz);
  int shape = int(uCenter[uGlass].w);
  if (shape == SPHERE) return dot(v,v) < 1.0;
  if (shape == BOX) return peak(abs(v)) < 1.0;
  return dot(v.xz,v.xz) < 1.0 && abs(v.y)<1.0;
}

// Intersection parameters stay in world metres. Local directions are
// intentionally unnormalised. This also handles ellipsoids and rotated boxes.
bool roots(vec3 o, vec3 d, out vec2 ts) {
  float a = dot(d,d);
  if (a == 0.0) return false;
  float mid = -dot(o,d)/a;
  vec3 v = o + mid*d;
  float chord = 1.0-dot(v,v);
  if (chord <= 0.0) return false;
  float dt = sqrt(chord/a);
  ts = vec2(mid-dt,mid+dt);
  return true;
}
bool intersectObject(int i, vec3 origin, vec3 dir, float low, float high, out float t, out vec3 outward) {
  vec3 o = localVector(i,origin-uCenter[i].xyz);
  vec3 d = localVector(i,dir);
  int shape = int(uCenter[i].w);
  vec3 n = vec3(0.0);
  if (shape == PLANE) {
    if (d.y == 0.0) return false;
    t = -o.y/d.y;
    if (t < low || t >= high || any(greaterThan(abs(o.xz+t*d.xz),vec2(1.0)))) return false;
    n.y = 1.0;
  } else if (shape == SPHERE) {
    vec2 ts;
    if (!roots(o,d,ts)) return false;
    t = ts.x >= low ? ts.x : ts.y;
    if (t < low || t >= high) return false;
    n = o+t*d;
  } else if (shape == BOX) {
    bvec3 parallel = equal(d,vec3(0.0));
    if (any(greaterThan(abs(mix(vec3(0.0),o,parallel)),vec3(1.0)))) return false;
    vec3 divisor = mix(d,vec3(1.0),parallel);
    vec3 a = (-1.0-o)/divisor, b = (1.0-o)/divisor;
    vec3 nearT = mix(min(a,b),vec3(-FAR),parallel);
    vec3 farT = mix(max(a,b),vec3(FAR),parallel);
    float enter = peak(nearT), leave = -peak(-farT);
    if (enter>leave || leave<low || enter>=high) return false;
    bool entering = enter>=low;
    t = entering ? enter : leave;
    if (t>=high) return false;
    vec3 axes = entering ? nearT : farT;
    int k = t==axes.x ? 0 : (t==axes.y ? 1 : 2);
    n[k] = (entering ? -1.0 : 1.0)*sign(d[k]);
  } else {
    t = high;
    if (d.y != 0.0) {
      for (int k=0;k<2;k++) {
        float s = k==0 ? -1.0 : 1.0;
        float candidate = (s-o.y)/d.y;
        vec2 v = o.xz+candidate*d.xz;
        if (candidate>=low && candidate<t && dot(v,v)<=1.0) {
          t = candidate;
          n = vec3(0.0,s,0.0);
        }
      }
    }
    vec2 ts;
    if (roots(vec3(o.x,0.0,o.z),vec3(d.x,0.0,d.z),ts)) {
      for (int k=0;k<2;k++) {
        vec3 p = o + ts[k]*d;
        if (ts[k]>=low && ts[k]<t && abs(p.y)<=1.0) {
          t = ts[k];
          n = vec3(p.x,0.0,p.z);
        }
      }
    }
    if (t>=high) return false;
  }
  outward = rotateBy(uRotation[i],normalize(n/uSize[i].xyz));
  return i == uGlass || uSize[i].w > 0.0 || dot(dir,outward) < 0.0;
}

vec3 visibility(vec3 origin, vec3 dir) {
  vec3 amount = vec3(1.0);
  for (int i=0;i<uCount;i++) {
    if (uProperties[i].y == 0.0) continue;
    float t;
    vec3 outward;
    if (!intersectObject(i,origin,dir,EPS,FAR,t,outward)) continue;
    if (i!=uGlass) return vec3(0.0);
    float len = t;
    if (dot(dir,outward)<0.0) {
      float back;
      if (!intersectObject(i,origin,-dir,-FAR,-t,back,outward)) continue;
      len = -back-t;
    }
    amount *= uBase[i].rgb*uProperties[i].x*exp(-len*uAbsorption[i].rgb);
  }
  return amount;
}

vec3 directLight(int i, vec3 point, vec3 n, vec3 eye, float bias) {
  float metal = uBase[i].a;
  vec3 base = uBase[i].rgb*(1.0-metal);
  float smoothness = 1.0-uEmission[i].a;
  float gloss = smoothness*smoothness;
  float ior = uAbsorption[i].w;
  float f = (ior-1.0)/(ior+1.0);
  vec3 f0 = mix(vec3(f*f),uBase[i].rgb,metal);
  vec3 sum = vec3(0.0);
  for (int k=0;k<uLights;k++) {
    vec3 power = uPower[k].rgb;
    if (uLight[k].a == 0.0) {
      sum += power*base;
      continue;
    }
    vec3 l = uLight[k].xyz;
    if (uLight[k].a == 2.0) {
      vec3 delta = l-point;
      float len = length(delta);
      float radius = uFalloff[k].x;
      if (len<EPS || (radius>0.0 && len>=radius)) continue;
      l = delta/len;
      float fade = radius>0.0 ? 1.0-pow(len/radius,4.0) : 1.0;
      power *= fade*fade/max(0.01,pow(len,uFalloff[k].y));
    }
    float cosine = dot(n,l);
    if (cosine<=0.0) continue;
    if (uPower[k].a>0.0 && uProperties[i].z>0.0) power *= visibility(point+n*bias,l);
    vec3 h = l+eye;
    float spec = pow(max(0.0,dot(n,h)/max(EPS,length(h))),4.0+124.0*gloss)*gloss;
    sum += (base+f0*spec*8.0)*cosine*power;
  }
  return sum/3.141592653589793;
}

float fresnel(vec3 dir, vec3 n, float fromIor, float toIor, out vec3 through) {
  through = dir;
  if (fromIor == toIor) return 0.0;
  float cosine = clamp(-dot(dir,n),0.0,1.0);
  float eta = fromIor/toIor;
  float squared = 1.0-eta*eta*(1.0-cosine*cosine);
  if (squared<=0.0) return 1.0;
  float ct = sqrt(squared);
  through = normalize(eta*dir+(eta*cosine-ct)*n);
  float rs = (fromIor*cosine-toIor*ct)/(fromIor*cosine+toIor*ct);
  float rp = (toIor*cosine-fromIor*ct)/(toIor*cosine+fromIor*ct);
  return 0.5*(rs*rs+rp*rp);
}

// Depth-first traversal. At most one deferred sibling per bounce, seven
// live paths including the primary, and at most 2^7-1 visits in all.
struct Path {
  vec3 origin;
  vec3 dir;
  vec3 energy;
  float weight;
  int level;
};
vec3 radiance(vec2 pixel) {
  vec3 direction = normalize(uFront*uView.z+pixel.x*uRight+pixel.y*uUp);
  vec2 clipRange = uClip/dot(direction,uFront);
  Path paths[7];
  paths[0] = Path(uEye,direction,vec3(1.0),1.0,0);
  int count = 1;
  vec3 accumulated = vec3(0.0);
  for (int visit=0;visit<127;visit++) {
    if (count==0) break;
    count--;
    Path ray = paths[count];
    float low = ray.level==0 ? clipRange.x : EPS;
    float nearest = ray.level==0 ? clipRange.y : FAR;
    int i = -1;
    vec3 outward = vec3(0.0);
    for (int j=0;j<uCount;j++) {
      float t;
      vec3 candidate;
      if (intersectObject(j,ray.origin,ray.dir,low,nearest,t,candidate)) {
        nearest = t;
        outward = candidate;
        i = j;
      }
    }
    if (i<0) {
      accumulated += ray.energy*SKY;
      continue;
    }
    vec3 point = ray.origin+nearest*ray.dir;
    float bias = EPS*max(1.0,peak(abs(point)));
    bool entering = dot(ray.dir,outward)<0.0;
    vec3 n = entering ? outward : -outward;
    float len = ray.level==0 ? nearest-clipRange.x : nearest;
    if (insideGlass(point-ray.dir*(0.5*len))) {
      ray.energy *= exp(-len*uAbsorption[uGlass].rgb);
    }
    float transmit = uProperties[i].x;
    vec3 local = uEmission[i].rgb;
    if (transmit<1.0) local += directLight(i,point,n,-ray.dir,bias)*(1.0-transmit);
    accumulated += ray.energy*local;
    if (ray.level==6) continue;
    vec3 mirror = vec3(0.0);
    if (transmit>0.0) {
      float ior = uAbsorption[i].a;
      vec3 through;
      float r = fresnel(ray.dir,n,entering ? 1.0 : ior,entering ? ior : 1.0,through);
      mirror = vec3(r*transmit);
      float amount = (1.0-r)*transmit;
      if (ray.weight*amount>=1.e-5) {
        vec3 tint = entering ? uBase[i].rgb : vec3(1.0);
        paths[count] = Path(point-n*bias,through,ray.energy*amount*tint,ray.weight*amount,ray.level+1);
        count++;
      }
    } else if (uBase[i].a>0.0) {
      float smoothness = 1.0-uEmission[i].a;
      mirror = uBase[i].rgb*uBase[i].a*smoothness*smoothness;
    }
    float weight = ray.weight*peak(mirror);
    if (weight>=1.e-5) {
      paths[count] = Path(point+n*bias,reflect(ray.dir,n),ray.energy*mirror,weight,ray.level+1);
      count++;
    }
  }
  return accumulated;
}
void main() {
  vec2 pixel = gl_FragCoord.xy-uView.xy;
  vec3 color = vec3(0.0);
  for (int i=0;i<uSamples;i++) {
    vec2 offset = uSamples==1 ? vec2(0.0) : vec2(i%2==0 ? -0.25 : 0.25, i<2 ? 0.25 : -0.25);
    color += radiance(pixel+offset);
  }
  color = clamp(color/float(uSamples),0.0,1.0);
  vec3 srgb = mix(1.055*pow(color,vec3(1.0/2.4))-0.055,12.92*color,lessThanEqual(color,vec3(0.0031308)));
  outColor = vec4(floor(255.0*srgb+0.5)/255.0,1.0);
}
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
    blending:NoBlending, depthTest:false, depthWrite:false, toneMapped:false,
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
    pack(values,validateGpuOpticsScene(source),width,height,samples);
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
