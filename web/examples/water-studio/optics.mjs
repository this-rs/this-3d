// Display the 50% isosurface of a cubic liquid-fraction grid. Refraction
// happens at the entry AND at the exit, with internal reflection in between.
import * as THREE from 'three';
import {floorFocus} from './caustics.mjs';

const fragmentShader = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler3D field, smoothField;
uniform sampler2D caustics;
uniform vec3 eye, target, extinction, tint;
uniform vec2 size;
uniform float cell, span;
uniform int samples;
out vec4 colour;

const vec3 lo = vec3(-.5, 0., -.5);
const vec3 hi = vec3(.5, 1., .5);
const float indexWater = 1.333;

float fill(vec3 p) { return textureLod(field, p - lo, 0.).r; }

float filtered(vec3 p) { return textureLod(smoothField, p - lo, 0.).r; }

vec3 gradient(vec3 p) {
  vec2 h = vec2(cell * .87, 0.);
  return vec3(filtered(p-h.xyy) - filtered(p+h.xyy),
              filtered(p-h.yxy) - filtered(p+h.yxy),
              filtered(p-h.yyx) - filtered(p+h.yyx));
}

float largest(vec3 v) { return max(max(v.x,v.y),v.z); }
float smallest(vec3 v) { return min(min(v.x,v.y),v.z); }

// Find the first change of medium within the tank. The start and end
// planes also belong to the surface wherever a wall touches liquid.
bool hit(vec3 origin, vec3 ray, bool inside, out vec3 p, out vec3 normal) {
  vec3 safe = mix(ray,vec3(1e-8),lessThan(abs(ray),vec3(1e-8)));
  vec3 a = (lo-origin)/safe, b = (hi-origin)/safe;
  float begin = max(0., largest(min(a,b))), end = smallest(max(a,b));
  if (begin >= end) return false;
  float stepSize = cell * .52;
  float t = begin, left = begin;
  bool crossed = false;
  for (int i=0; i<384; i++) {
    if ((fill(origin + ray*t) >= .5) != inside) {
      // A filtered normal can put a grazing ray just outside the surface.
      // Avoid interpreting such an internal start as a hit on a tank wall.
      if (inside && t == begin) return false;
      crossed = true;
      break;
    }
    if (t >= end) break;
    left = t;
    t = min(end, t+stepSize);
  }
  if (!crossed && !inside) return false;
  if (!crossed || t == begin) {
    p = origin + ray*t;
    vec3 side = abs(p-vec3(0.,.5,0.));
    normal = normalize(sign(p-vec3(0.,.5,0.)) * step(vec3(largest(side)), side));
  } else {
    for (int i=0; i<7; i++) {
      float mid=(left+t)*.5;
      if ((fill(origin+ray*mid) >= .5) == inside) left = mid;
      else t = mid;
    }
    p = origin+ray*t;
    vec3 g=gradient(p);
    normal=dot(g,g) > .000001 ? normalize(g) : -ray;
  }
  if (dot(normal,ray) > 0.) normal = -normal;
  return true;
}

float panel(vec2 p, vec2 extent, float blur) {
  vec2 d = abs(p)-extent;
  return 1.-smoothstep(-blur,blur,max(d.x,d.y));
}

vec3 studio(vec3 d) {
  vec3 c = mix(vec3(.015,.028,.05),vec3(.24,.42,.55),smoothstep(.07,.93,d.y));
  // Softboxes and black flags reflected in the water.
  if (d.y>0.) {
    vec2 p = d.xz/d.y;
    c += vec3(5.,6.,7.)*panel(p-vec2(-.3,-.48),vec2(.8,.19),.04);
    c += vec3(5.,6.,7.)*panel(p-vec2(.8,.25),vec2(.075,.8),.025);
  }
  if (d.z<0.) {
    vec2 p = d.xy/(-d.z);
    c += vec3(3.,3.,3.15)*panel(p-vec2(-1.,.52),vec2(.28,.64),.05);
    c += vec3(1.6,2.,2.55)*panel(p-vec2(.33,.31),vec2(.72,.04),.025);
  }
  if (d.x<0.) {
    vec2 p=d.zy/(-d.x);
    c += vec3(4.,2.4,1.3)*panel(p-vec2(.25,.28),vec2(.1,.75),.03);
  }
  c += vec3(25.,20.,16.)*pow(max(0.,dot(d,normalize(vec3(-.5,.36,-1.)))),350.);
  return c;
}

vec3 floorLight(vec3 p) {
  float edge = max(abs(p.x),abs(p.z))-.5;
  float shadow = panel(p.xz-vec2(.055,.08),vec2(.52,.52),.18);
  float occlusion = 1.-smoothstep(-.03,.095,edge);
  float back = smoothstep(-1.,1.,-p.z);
  vec3 c = mix(vec3(.023,.037,.054),vec3(.15,.26,.38),back);
  if (extinction.z>extinction.x) c *= vec3(.54,.36,.33);
  c *= (1.-.49*shadow)*(1.-.78*occlusion);
  float light = textureLod(caustics,p.xz+.5,0.).r;
  c += (1.-smoothstep(-.008,.001,edge)) * (vec3(.054,.083,.11) + 2.8*light);
  vec2 grid = abs(fract((p.xz+.5)*10.+.5)-.5);
  float seam = 1.-smoothstep(.004,.019,min(grid.x,grid.y));
  c *= 1.-.23*seam*(1.-smoothstep(.3,.72,edge));
  return c;
}
vec3 environment(vec3 p, vec3 ray) {
  if (ray.y>=0.) return studio(ray);
  float t = (-.003-p.y)/ray.y;
  vec3 floorP = p + max(0.,t)*ray;
  return mix(floorLight(floorP),studio(ray),smoothstep(.85,3.8,length(floorP.xz)));
}

float fresnel(float cosine) {
  float f = (indexWater-1.)/(indexWater+1.);
  return f*f+(1.-f*f)*pow(1.-clamp(cosine,0.,1.),5.);
}

vec3 trace(vec3 ray) {
  vec3 p,n;
  if (!hit(eye,ray,false,p,n)) {
    if (ray.y>=0.) return vec3(.015,.028,.05);
    return environment(eye,ray);
  }
  vec3 result = vec3(0.);
  float f = fresnel(-dot(n,ray));
  result += f*environment(p,reflect(ray,n));
  vec3 weight = vec3(1.-f);
  ray = refract(ray,n,1./indexWater);
  for (int k=0; k<5; k++) {
    vec3 start = p + ray*(.025*cell);
    if (!hit(start,ray,true,p,n)) break;
    vec3 transmission = exp(-extinction*distance(start,p));
    result += weight*tint*(1.-transmission);
    weight *= transmission;
    vec3 exitRay = refract(ray,n,indexWater);
    if (dot(exitRay,exitRay)>.5) {
      f = fresnel(-dot(n,exitRay));
      result += weight*(1.-f)*environment(p,exitRay);
      weight *= f;
      if (largest(weight)<.008) break;
    }
    ray=reflect(ray,n);
  }
  return result + weight*.08;
}
void main() {
  vec3 front = normalize(target-eye);
  vec3 right = normalize(cross(front,vec3(0.,1.,0.)));
  vec3 up = cross(right,front);
  vec3 value = vec3(0.);
  for (int i=0;i<samples;i++) {
    vec2 offset = samples==1 ? vec2(0.) : fract(vec2(.754877666,.569840296)*float(i)+.5)-.5;
    vec2 uv = (gl_FragCoord.xy + offset - .5*size)/size.y;
    value += trace(normalize(front*distance(target,eye)/span + right*uv.x + up*uv.y));
  }
  value /= float(samples);
  value = (value*(2.51*value+.03))/(value*(2.43*value+.59)+.14);
  colour=vec4(pow(clamp(value,0.,1.),vec3(1./2.2)),1.);
}`;

export function waterView(canvas,n) {
  const renderer = new THREE.WebGLRenderer({canvas, preserveDrawingBuffer: true});
  const texture = new THREE.Data3DTexture(new Uint8Array(n**3),n,n,n);
  texture.format = THREE.RedFormat;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  // Keep the original fractions for hit tests. Only use the small tent
  // filter when shading the normals, so thin sheets and drops survive.
  const smoothField = new THREE.Data3DTexture(null,n,n,n);
  smoothField.format = THREE.RedFormat;
  smoothField.magFilter = smoothField.minFilter = THREE.LinearFilter;
  const filtered = new Uint8Array(n**3), scratch = new Uint8Array(n**3);
  smoothField.image = {...texture.image, data:filtered};
  const smooth = (src,dst,stride) => {
    for(let i=0;i<src.length;i++) {
      const j = Math.floor(i/stride)%n;
      const a = j===0 ? i : i-stride, b = j===n-1 ? i : i+stride;
      dst[i] = (src[a]+2*src[i]+src[b]+2)>>2;
    }
  };
  const size = 160;
  const focus = floorFocus(n,size);
  const caustics = new THREE.DataTexture(null,size,size,THREE.RedFormat);
  caustics.magFilter = caustics.minFilter = THREE.LinearFilter;
  const uniform = value => ({value});
  const uniforms = {
    field:uniform(texture), smoothField:uniform(smoothField), caustics:uniform(caustics), size:uniform(new THREE.Vector2()), cell:uniform(1/n),
    eye:uniform(new THREE.Vector3()), target:uniform(new THREE.Vector3()),
    tint:uniform(new THREE.Vector3()), extinction:uniform(new THREE.Vector3()),
    samples:uniform(1), span:uniform(1),
  };
  const shader = new THREE.RawShaderMaterial({glslVersion:THREE.GLSL3, uniforms, fragmentShader,
    vertexShader:'in vec3 position; void main(){gl_Position=vec4(position,1.);}'});
  const plane = new THREE.PlaneGeometry(2,2);
  const mesh = new THREE.Mesh(plane,shader);
  mesh.frustumCulled = false;
  const camera = new THREE.Camera();
  return {
    upload(frame) {
      smooth(frame,filtered,1);
      smooth(filtered,scratch,n);
      smooth(scratch,filtered,n*n);
      smoothField.needsUpdate = true;
      caustics.image.data = focus(frame);
      caustics.needsUpdate = true;
      texture.image.data.set(frame);
      texture.needsUpdate = true;
    },
    render({width=960,height=600,eye=[1.55,1.6,2.4],target=[0,.21,0],span=1.34,
      extinction=[4.2,1.58,.99],tint=[.003,.038,.058],samples=1}={}) {
      if(canvas.width!==width||canvas.height!==height) renderer.setSize(width,height,false);
      uniforms.size.value.set(width,height);
      uniforms.eye.value.fromArray(eye);
      uniforms.target.value.fromArray(target);
      uniforms.extinction.value.fromArray(extinction);
      uniforms.tint.value.fromArray(tint);
      uniforms.samples.value=samples;
      uniforms.span.value=span;
      renderer.render(mesh,camera);
    },
    dispose() { smoothField.dispose(); caustics.dispose(); texture.dispose(); shader.dispose(); plane.dispose(); renderer.dispose(); }
  };
}
