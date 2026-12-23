// What the drawing of clear bodies and of their caustics have in common: how light goes through a face, how far it goes in
// a body, where it meets the scene in a picture of it, and how those pictures are taken.
import {
  BackSide, Color, DepthTexture, DoubleSide, FloatType, FrontSide, HalfFloatType, LinearFilter, Matrix4, MeshBasicMaterial, NearestFilter, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget,
} from 'three';
import {SOLIDS} from './clear-solids.js';

/** The layer that shows some meshes alone, for the time of one picture. */
const LAYER=30;

export const PLACES=`
varying vec3 cbWorld;`;
export const PLACED=`
#include <project_vertex>
{
  vec4 cbPlace = vec4(transformed, 1.);
  #ifdef USE_BATCHING
    cbPlace = batchingMatrix * cbPlace;
  #endif
  #ifdef USE_INSTANCING
    cbPlace = instanceMatrix * cbPlace;
  #endif
  cbWorld = (modelMatrix * cbPlace).xyz;
}`;
/** Needed by the rest: a place read from a picture, the pixel that shows a place, and what one face does to light. */
export const FACING=`
vec3 cbPlaceOf(mat4 back, ivec2 at, vec2 size, float depth) {
  vec4 p = back * vec4((vec2(at) + .5) / size * 2. - 1., depth * 2. - 1., 1.);
  return p.xyz / p.w;
}
ivec2 cbTexel(mat4 view, vec3 p, ivec2 last) {
  vec4 shown = view * vec4(p, 1.);
  return clamp(ivec2((shown.xy / shown.w * .5 + .5) * vec2(last + 1)), ivec2(0), last);
}
// What one face sends back of the light that comes along d, and the way the rest is bent (Snell, Fresnel, unpolarised).
float cbFace(vec3 d, vec3 n, float from, float to, out vec3 bent) {
  bent = d;
  if (from == to) return 0.;
  float ratio = from / to, near = clamp(-dot(d, n), 0., 1.), left = 1. - ratio * ratio * (1. - near * near);
  if (left <= 0.) return 1.;
  float far = sqrt(left), s = (from * near - to * far) / (from * near + to * far), p = (to * near - from * far) / (to * near + from * far);
  bent = normalize(ratio * d + (ratio * near - far) * n);
  return .5 * (s * s + p * p);
}`;
/** Where a ray meets what a picture shows: its depths, the way from the world to it, and back. */
export const meeting=(name,depths,view,back)=>`
// Along what is seen in a pixel, towards the neighbour that is nearer to it in depth.
vec3 cb${name}Edge(ivec2 t, ivec2 next, vec2 size, float depth, vec3 here) {
  float ahead = texelFetch(${depths}, t + next, 0).r, behind = texelFetch(${depths}, t - next, 0).r;
  return abs(ahead - depth) < abs(behind - depth) ? cbPlaceOf(${back}, t + next, size, ahead) - here : here - cbPlaceOf(${back}, t - next, size, behind);
}
// How far the ray goes before it meets what the picture shows, −1 when nothing is ahead of it. 'at' is where to look.
// What is seen where the ray is may be behind it, or nothing: then it is looked for further on.
float cb${name}Meet(vec3 from, vec3 along, out vec2 at, out vec3 face) {
  ivec2 last = textureSize(${depths}, 0) - 1;
  vec2 size = vec2(last + 1);
  float far = 0., reach = .25 * cbBall.w;
  bool met = false;
  face = -along;
  for (int look = 0; look < CB_LOOKS; look++) {
    ivec2 t = clamp(cbTexel(${view}, from + along * far, last), ivec2(1), max(last - 1, ivec2(1)));
    float depth = texelFetch(${depths}, t, 0).r, next = -1.;
    if (depth < 1.) {
      vec3 here = cbPlaceOf(${back}, t, size, depth);
      vec3 n = normalize(cross(cb${name}Edge(t, ivec2(1, 0), size, depth, here), cb${name}Edge(t, ivec2(0, 1), size, depth, here)));
      float falls = dot(along, n);
      if (abs(falls) > 1e-4) { next = dot(here - from, n) / falls; face = n; }
    }
    met = next > 0.;
    if (met && abs(next - far) < 1e-4 * next) break;
    far = met ? next : far + reach;
    if (!met) reach *= 2.;
  }
  vec4 shown = ${view} * vec4(from + along * far, 1.);
  at = shown.xy / shown.w * .5 + .5;
  return met ? far : -1.;
}`;
/** How far a ray goes in the body, from the pictures of the sides that the eye sees (`cbNear`) and of those it does not (`cbFar`), where its shape is not known (`clear-solids.js`). */
export const SIDES=`
#ifdef CB_SOLID
${SOLIDS}
#else
// The plane that a side of the body has where the ray has come to, met further on than 'far' was: false when it is not left there.
bool cbSide(sampler2D faces, sampler2D depths, vec3 from, vec3 along, float where, inout float far, inout vec3 face) {
  ivec2 last = textureSize(depths, 0) - 1, t = cbTexel(cbEye, from + along * where, last);
  float depth = texelFetch(depths, t, 0).r;
  if (depth >= 1.) return false;
  vec4 side = texelFetch(faces, t, 0);
  vec3 n = normalize(side.xyz);
  float falls = dot(along, n);
  if (falls < 1e-4) return false;
  float next = max(0., (dot(cbPlaceOf(cbEyeBack, t, vec2(last + 1), depth) - from, n) + side.w) / falls);
  if (far >= 0. && next >= far) return false;
  far = next;
  face = -n;
  return true;
}
// How far the ray goes in the body and the face it comes to: of the planes it would leave by, the nearest. True for one that the eye sees.
bool cbLeave(vec3 from, vec3 along, out float far, out vec3 face) {
  bool near = false;
  far = -1.;
  face = -along;
  // First all along the way that the body can be long, then again where that leads.
  #ifndef CB_SHEET
    float whole = max(2. * dot(cbBall.xyz - from, along), .01 * cbBall.w);
    for (int look = 0; look < 6; look++) {
      float where = whole * (float(look) + .5) / 6.;
      if (far >= 0. && where > far) break;
      if (cbSide(cbFar, cbFarDepth, from, along, where, far, face)) near = false;
      if (cbSide(cbNear, cbNearDepth, from, along, where, far, face)) near = true;
    }
  #endif
  for (int look = 0; look < 4; look++) {
    float where = max(far, 0.);
    bool behind = cbSide(cbFar, cbFarDepth, from, along, where, far, face), before = cbSide(cbNear, cbNearDepth, from, along, where, far, face);
    if (before) near = true; else if (behind) near = false; else if (look > 0) break;
  }
  far = max(far, 0.);
  return near;
}
#endif
// Whether what the ray meets at 'met' stands in the body, whose side is at 'far', or lies against it: closer to it than a
// rasteriser puts a face where it is. 'pixel' is the size of one there.
bool cbStands(float met, float far, float pixel) { return met >= 0. && met < far + .1 * pixel; }
`;
/** Puts a piece of ours in the place of one of Three's. */
export const swap=(shader,stage,from,to)=>{
  if(!shader[stage].includes(from))throw new TypeError('clear light: this version of Three has no '+from);
  shader[stage]=shader[stage].replace(from,to);
};

// The way a side looks, and how far its plane is from the depth that is drawn of it. A rasteriser puts the corners of a face on a
// grid a little finer than its pixels, some on a sixteenth of one, and the depths go with them; what is told of the corners does not.
const faces=side=>new ShaderMaterial({side,uniforms:{back:{value:new Matrix4()},size:{value:new Vector2()}},
  vertexShader:`varying vec3 face, place;
void main() {
  mat4 placed = modelMatrix;
  #ifdef USE_INSTANCING
    placed = placed * instanceMatrix;
  #endif
  vec4 world = placed * vec4(position, 1.);
  place = world.xyz;
  face = transpose(inverse(mat3(placed))) * normal;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
  fragmentShader:`uniform mat4 back;
uniform vec2 size;
varying vec3 face, place;
void main() {
  vec3 n = normalize(face);
  vec4 drawn = back * vec4(gl_FragCoord.xy / size * 2. - 1., gl_FragCoord.z * 2. - 1., 1.);
  gl_FragColor = vec4(n, dot(n, place - drawn.xyz / drawn.w));
}`});

/** Points spread evenly in four dimensions (Sobol), in parts of 2³²: the facets that a pixel looks through, two numbers for each of two faces. */
export function evenly(count){
  const v=[0,1,2,3].map(()=>new Uint32Array(32)), first=[[1],[1],[1,3],[1,3,1]];
  for(let d=0;d<4;d++)for(let i=0;i<32;i++){
    const s=d;
    if(d===0)v[d][i]=2**(31-i);
    else if(i<s)v[d][i]=first[d][i]*2**(31-i);
    else v[d][i]=v[d][i-s]^(v[d][i-s]>>>s)^(d===2?v[d][i-1]:d===3?v[d][i-2]:0);
  }
  const points=new Uint32Array(4*count);
  for(let i=0;i<count;i++)for(let d=0;d<4;d++)for(let bit=0;bit<32;bit++)if(i>>>bit&1)points[4*i+d]^=v[d][bit];
  return points;
}

/** What a physical material that lets light through says of the body: `keeps` is what each metre of it takes from each channel, as an exponent. */
export function clearOf(material){
  const keeps=channel=>material.attenuationDistance<Infinity?-Math.log(material.attenuationColor[channel])/material.attenuationDistance:0;
  return {ior:material.ior,share:material.transmission,tint:material.color,rough:material.roughness,keeps:new Vector3(keeps('r'),keeps('g'),keeps('b'))};
}

/**
 * Takes pictures of a scene, with their depths, and puts everything back. `ghost` is a material that draws nothing: a mesh
 * that wears it is out of the picture, and still casts its shadow.
 */
export function photographer(renderer,scene){
  const light=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float')?HalfFloatType:UnsignedByteType;
  const ghost=new MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:false}), sides={near:faces(FrontSide),far:faces(BackSide),ground:new MeshBasicMaterial({colorWrite:false,side:DoubleSide})}, clear=new Color(), owned=[];
  // The clear colour is told again before each picture: a picture holds light, the page holds what a screen shows.
  const aim=target=>{renderer.setRenderTarget(target);renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());};
  return {
    light,ghost,clear,aim,
    /** One sample a pixel, at its centre: a depth that stood for another place of the pixel would lead the rays astray. */
    picture({width=1,height=width,exact=false}={}){
      const filter=exact?NearestFilter:LinearFilter, target=new WebGLRenderTarget(width,height,{type:light,minFilter:filter,magFilter:filter});
      target.depthTexture=new DepthTexture(width,height,FloatType);
      owned.push(target);
      return target;
    },
    shoot(target,eye){aim(target);renderer.render(scene,eye);},
    /** Some meshes and nothing else: their sides that look at the eye, `near`, or away from it, `far`, or how far they are, `ground`. */
    alone(target,eye,meshes,which){
      const mask=eye.layers.mask, background=scene.background, over=scene.overrideMaterial;
      try{
        const {uniforms}=sides[which];
        if(uniforms){uniforms.back.value.multiplyMatrices(eye.matrixWorld,eye.projectionMatrixInverse);uniforms.size.value.set(target.width,target.height);}
        for(const mesh of meshes)mesh.layers.enable(LAYER);
        eye.layers.set(LAYER);scene.background=null;scene.overrideMaterial=sides[which];
        this.shoot(target,eye);
      }finally{
        for(const mesh of meshes)mesh.layers.disable(LAYER);
        eye.layers.mask=mask;scene.background=background;scene.overrideMaterial=over;
      }
    },
    /** Runs `work` and gives the renderer back as it was. Shadows are drawn once, with the first picture. */
    session(work){
      const target=renderer.getRenderTarget(), face=renderer.getActiveCubeFace(), level=renderer.getActiveMipmapLevel(), shadows=renderer.shadowMap.autoUpdate, cuts=renderer.clippingPlanes, clears=renderer.autoClear;
      renderer.autoClear=true;
      try{return work();}
      finally{
        renderer.clippingPlanes=cuts;renderer.shadowMap.autoUpdate=shadows;renderer.autoClear=clears;
        renderer.setRenderTarget(target,face,level);
        renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
      }
    },
    dispose(){for(const target of owned){target.depthTexture.dispose();target.dispose();}for(const material of [ghost,...Object.values(sides)])material.dispose();},
  };
}
