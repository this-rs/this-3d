// Clear bodies drawn by following the light through them.
//
// Three shows what is behind a clear body through one thickness for the whole of it, and nothing of the scene in its
// faces. Here every fragment follows its own ray, as the tracer does: bent where it comes in, led through the body to
// its far side, bent again where it leaves, then on to what stands behind; and what a face sends back is looked for
// in the scene. What the liquid keeps is counted along the way that was really gone through.
//
// A rasteriser can only look at pictures, so three are taken before each frame, all without the clear bodies: the
// scene from the eye, with its depth; the scene from the eye's place behind the mirror that the body's flat face
// makes, or all around a body that has none; and the far sides of the bodies. A ray meets what a picture shows as if
// it were flat there, and looks again from where that leads: exact on flat things after one look.
import {
  BackSide, BufferGeometry, Color, CubeCamera, DepthTexture, FloatType, FrontSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, PerspectiveCamera, Plane, ShaderMaterial, Sphere, UnsignedByteType, Vector2, Vector3, Vector4, WebGLCubeRenderTarget, WebGLRenderTarget,
} from 'three';

const fail=message=>{throw new TypeError('clear bodies: '+message);};
/** The layer that shows the far sides of the bodies alone, for the time of one picture. */
const LAYER=30;
/** A mirror shows a little more than the eye sees: rough water sends some of its rays out of the picture. */
const MARGIN=1.25;

const PLACES=`
varying vec3 cbWorld;`;
const PLACED=`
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
// Where a ray meets what one of the two pictures shows, the scene or its mirror image.
const meeting=(name,depths,view,back)=>`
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
const FOLLOWING=`
varying vec3 cbWorld;
uniform sampler2D cbScene, cbSceneDepth, cbNear, cbNearDepth, cbFar, cbFarDepth, cbMirror, cbMirrorDepth;
uniform samplerCube cbAround;
uniform mat4 cbEye, cbEyeBack, cbGlass, cbGlassBack;
uniform vec4 cbPlane, cbBall;
uniform vec3 cbAbsorbs, cbEmpty;
uniform float cbIor, cbShare;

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
}
${meeting('Scene', 'cbSceneDepth', 'cbEye', 'cbEyeBack')}
#ifdef CB_MIRROR
${meeting('Mirror', 'cbMirrorDepth', 'cbGlass', 'cbGlassBack')}
#endif
// The plane that a side of the body has where the ray has come to, met further on than 'far' was: false when it is not left there.
bool cbSide(sampler2D faces, sampler2D depths, vec3 from, vec3 along, float where, inout float far, inout vec3 face) {
  ivec2 last = textureSize(depths, 0) - 1, t = cbTexel(cbEye, from + along * where, last);
  float depth = texelFetch(depths, t, 0).r;
  if (depth >= 1.) return false;
  vec3 n = normalize(texelFetch(faces, t, 0).xyz);
  float falls = dot(along, n);
  if (falls < 1e-4) return false;
  float next = max(0., dot(cbPlaceOf(cbEyeBack, t, vec2(last + 1), depth) - from, n) / falls);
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
// The light that comes to a face of the body from outside, along a ray followed backwards.
vec3 cbSentFrom(vec3 from, vec3 along) {
  #ifdef CB_MIRROR
    if (dot(cbPlane.xyz, along) > 0.) {
      vec2 at;
      vec3 face;
      cbMirrorMeet(from, along, at, face);
      #ifdef CB_AROUND
        if (any(lessThan(at, vec2(0.))) || any(greaterThan(at, vec2(1.)))) return textureCube(cbAround, along).rgb;
      #endif
      return texture2D(cbMirror, at).rgb;
    }
  #endif
  #ifdef CB_AROUND
    return textureCube(cbAround, along).rgb;
  #else
    return cbEmpty;
  #endif
}
#ifdef CB_FACETS
uniform uvec4 cbEven[CB_FACETS];
uniform float cbRough;
uint cbMixed(uint h) {
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  return h ^ (h >> 16);
}
// One of the facets that a face shows towards 'eye' (Dupuy and Benyoub, 2023), the same as the tracer's in the same pixel.
vec3 cbFacet(vec3 n, vec3 eye, int which, int faces, uint pixel) {
  uvec2 at = faces % 2 == 0 ? cbEven[which].xy : cbEven[which].zw, moved = uvec2(cbMixed(pixel ^ cbMixed(uint(2 * faces))), cbMixed(pixel ^ cbMixed(uint(2 * faces + 1))));
  vec2 u = vec2(at + moved) / 4294967296.;
  float s = n.z + .3 * n.x + .17 * n.y < 0. ? -1. : 1., a = -1. / (s + n.z), b = n.x * n.y * a;
  vec3 x = vec3(1. + s * n.x * n.x * a, s * b, -s * n.x), y = vec3(b, s + n.y * n.y * a, -n.y);
  vec3 seen = normalize(vec3(dot(eye, x) * cbRough, dot(eye, y) * cbRough, dot(eye, n)));
  float turn = 6.283185307179586 * u.x, up = (1. - u.y) * (1. + seen.z) - seen.z, across = sqrt(max(0., 1. - up * up));
  vec3 h = seen + vec3(across * cos(turn), across * sin(turn), up);
  return normalize(x * h.x * cbRough + y * h.y * cbRough + n * max(h.z, 0.));
}
// A flat piece of the scene, as one ray found it: where, which way it looks, and in which picture. None: the light is the same that way.
struct CbFlat { vec3 at, face; bool any; };
float cbReach(vec3 point, vec3 face, vec3 from, vec3 along) {
  float falls = dot(along, face);
  return abs(falls) < 1e-5 ? -1. : dot(point - from, face) / falls;
}
vec3 cbRead(sampler2D picture, mat4 view, CbFlat flat_, vec3 from, vec3 along, vec2 else_) {
  float far = flat_.any ? cbReach(flat_.at, flat_.face, from, along) : -1.;
  if (far <= 0.) return texture2D(picture, else_).rgb;
  vec4 shown = view * vec4(from + along * far, 1.);
  vec2 at = shown.xy / shown.w * .5 + .5;
  return texture2D(picture, at).rgb;
}
vec3 cbAbove(CbFlat above, vec3 from, vec3 along, vec2 else_) {
  #ifdef CB_MIRROR
    if (dot(cbPlane.xyz, along) > 0.) return cbRead(cbMirror, cbGlass, above, from, along, else_);
  #endif
  #ifdef CB_AROUND
    return textureCube(cbAround, along).rgb;
  #else
    return cbEmpty;
  #endif
}
// One stretch of the way of a smooth ray in the body: the side it comes to, or what stands in the liquid, and what is beyond.
struct CbLeg { vec3 at, side; CbFlat beyond; vec2 look; int kind; };
const int CB_LEGS = 4, CB_FAR = 0, CB_SEEN = 1, CB_STANDS = 2;
CbFlat cbBeyond(int kind, vec3 from, vec3 along, inout vec2 at) {
  vec3 face = -along;
  float met = -1.;
  if (kind == CB_FAR) met = cbSceneMeet(from, along, at, face);
  #ifdef CB_MIRROR
    else if (dot(cbPlane.xyz, along) > 0.) met = cbMirrorMeet(from, along, at, face);
  #endif
  return CbFlat(from + along * met, face, met >= 0.);
}
// Through the facets of a rough body. They go from side to side as the ray of a smooth one does, and see the same flat things.
void cbFacets(vec3 d, vec3 n, vec3 tint, out vec3 through, out vec3 back) {
  ivec2 size = textureSize(cbScene, 0), place = ivec2(gl_FragCoord.xy);
  uint pixel = cbMixed(uint(place.x) ^ cbMixed(uint(size.y - 1 - place.y) ^ cbMixed(0u)));
  vec3 along, bent, face, look, here = cbWorld;
  vec2 at = vec2(.5), aboveAt = vec2(.5);
  CbFlat above = cbBeyond(CB_SEEN, cbWorld, reflect(d, n), aboveAt);
  CbLeg legs[CB_LEGS];
  int count = 0;
  cbFace(d, n, 1., cbIor, along);
  for (int leg = 0; leg < CB_LEGS; leg++) {
    float far;
    bool near = cbLeave(here, along, far, face);
    float met = cbSceneMeet(here, along, at, look);
    count++;
    if (met >= 0. && met < far * (1. - 1e-4)) {
      legs[leg] = CbLeg(here + along * met, look, CbFlat(here + along * met, look, true), at, CB_STANDS);
      break;
    }
    here += along * far;
    // Past the critical angle the facets still let some out: about straight on.
    if (cbFace(along, face, cbIor, 1., bent) >= 1.) bent = normalize(along - .9 * dot(along, face) * face);
    int kind = near ? CB_SEEN : CB_FAR;
    CbFlat beyond = cbBeyond(kind, here, bent, at);
    legs[leg] = CbLeg(here, face, beyond, at, kind);
    along = reflect(along, face);
  }
  through = back = vec3(0.);
  for (int which = 0; which < CB_FACETS; which++) {
    vec3 h = cbFacet(n, -d, which, 0, pixel), left = tint;
    here = cbWorld;
    float kept = cbFace(d, h, 1., cbIor, along);
    if (kept < 1. && dot(along, n) >= 0.) kept = cbFace(d, n, 1., cbIor, along);
    vec3 away = reflect(d, h);
    if (dot(away, n) <= 0.) away = reflect(d, n);
    back += kept * cbAbove(above, here, away, aboveAt);
    left *= 1. - kept;
    for (int leg = 0; leg < count; leg++) {
      CbLeg to = legs[leg];
      float way = max(0., cbReach(to.at, to.side, here, along));
      here += along * way;
      left *= exp(-cbAbsorbs * way);
      if (to.kind == CB_STANDS) { through += left * cbRead(cbScene, cbEye, to.beyond, here - along * way, along, to.look); break; }
      h = cbFacet(to.side, -along, which, leg + 1, pixel);
      kept = cbFace(along, h, cbIor, 1., bent);
      if (kept < 1. && dot(bent, to.side) >= 0.) kept = cbFace(along, to.side, cbIor, 1., bent);
      if (kept < 1.) through += left * (1. - kept) * (to.kind == CB_FAR ? cbRead(cbScene, cbEye, to.beyond, here, bent, to.look) : cbAbove(to.beyond, here, bent, to.look));
      left *= kept;
      if (max(left.r, max(left.g, left.b)) < 1e-3) break;
      away = reflect(along, h);
      along = dot(away, to.side) > 0. ? away : reflect(along, to.side);
    }
  }
  through /= float(CB_FACETS);
  back /= float(CB_FACETS);
}
#endif
void cbLight(vec3 normal, vec3 tint, out vec3 through, out vec3 back) {
  vec3 d = isOrthographic ? -vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z) : normalize(cbWorld - cameraPosition);
  vec3 n = normalize((vec4(normal, 0.) * viewMatrix).xyz);
  if (dot(d, n) > -1e-3) { n = normalize(cross(dFdx(cbWorld), dFdy(cbWorld))); n = dot(d, n) > 0. ? -n : n; }
  #ifdef CB_FACETS
    cbFacets(d, n, tint, through, back);
    return;
  #endif
  vec3 here = cbWorld, along, bent, face, look;
  float kept = cbFace(d, n, 1., cbIor, along);
  back = kept * cbSentFrom(here, reflect(d, n));
  through = vec3(0.);
  // What is still in the body, from face to face: some leaves at each.
  vec3 left = tint * (1. - kept);
  for (int leg = 0; leg < 5; leg++) {
    float far;
    vec2 at;
    bool near = cbLeave(here, along, far, face);
    // Something that stands in the liquid is met before its side.
    float met = cbSceneMeet(here, along, at, look);
    if (met >= 0. && met < far * (1. - 1e-4)) {
      through += left * exp(-cbAbsorbs * met) * texture2D(cbScene, at).rgb;
      return;
    }
    here += along * far;
    left *= exp(-cbAbsorbs * far);
    kept = cbFace(along, face, cbIor, 1., bent);
    if (kept < 1.) {
      vec3 light;
      if (near) light = cbSentFrom(here, bent);
      else { cbSceneMeet(here, bent, at, look); light = texture2D(cbScene, at).rgb; }
      through += left * (1. - kept) * light;
    }
    left *= kept;
    if (max(left.r, max(left.g, left.b)) < 1e-3) return;
    along = reflect(along, face);
  }
}`;
const LIT=`
{
  vec3 cbThrough, cbBack;
  cbLight(normal, diffuseColor.rgb, cbThrough, cbBack);
  totalDiffuse = mix(totalDiffuse, cbThrough, cbShare);
  totalSpecular += cbBack * cbShare;
}`;
const swap=(shader,stage,from,to)=>{
  if(!shader[stage].includes(from))fail('this version of Three has no '+from);
  shader[stage]=shader[stage].replace(from,to);
};

const faces=side=>new ShaderMaterial({side,
  vertexShader:`varying vec3 face;
void main() {
  mat4 placed = modelMatrix;
  #ifdef USE_INSTANCING
    placed = placed * instanceMatrix;
  #endif
  face = transpose(inverse(mat3(placed))) * normal;
  gl_Position = projectionMatrix * viewMatrix * placed * vec4(position, 1.);
}`,
  fragmentShader:'varying vec3 face;\nvoid main() { gl_FragColor = vec4(normalize(face), 1.); }'});

/**
 * The flat faces of a mesh in its own frame: of the triangles turned within 30° of each axis, their area, their plane,
 * and how far they stray from it against their own size. A face that strays more than a fiftieth is no mirror.
 */
export function flatFaces(geometry){
  const position=geometry?.getAttribute?.('position');
  if(!(geometry instanceof BufferGeometry)||!position)fail('expected a geometry');
  const index=geometry.index, count=index?index.count:position.count, corner=[new Vector3(),new Vector3(),new Vector3()], side=new Vector3(), normal=new Vector3();
  const groups=[0,1,2,3,4,5].map(k=>({axis:new Vector3().setComponent(k>>1,k&1?-1:1),area:0,normal:new Vector3(),centre:new Vector3(),members:[]}));
  for(let k=0;k+2<count;k+=3){
    corner.forEach((v,c)=>v.fromBufferAttribute(position,index?index.getX(k+c):k+c));
    normal.subVectors(corner[1],corner[0]).cross(side.subVectors(corner[2],corner[0]));
    const area=normal.length()/2;
    if(!(area>0))continue;
    const group=groups.find(({axis})=>axis.dot(normal)>2*area*Math.cos(Math.PI/6));
    if(!group)continue;
    group.area+=area;group.normal.addScaledVector(normal,.5);
    for(const v of corner){group.centre.addScaledVector(v,area/3);group.members.push(v.clone());}
  }
  return groups.filter(({area})=>area>0).map(({area,normal,centre,members})=>{
    normal.normalize();centre.divideScalar(area);
    const strays=Math.sqrt(members.reduce((sum,v)=>sum+normal.dot(side.subVectors(v,centre))**2,0)/members.length)/Math.sqrt(area);
    return {normal,centre,area,strays};
  }).filter(({strays})=>strays<.02);
}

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

/** The eye behind a mirror: an ordinary camera that sees the scene as the mirror shows it, a little wider. */
function mirrored(camera,plane){
  const {normal:n,constant:c}=plane, turn=new Matrix4().set(
    1-2*n.x*n.x,-2*n.x*n.y,-2*n.x*n.z,-2*n.x*c, -2*n.x*n.y,1-2*n.y*n.y,-2*n.y*n.z,-2*n.y*c, -2*n.x*n.z,-2*n.y*n.z,1-2*n.z*n.z,-2*n.z*c, 0,0,0,1);
  const flip=new Matrix4().makeScale(-1,1,1), glass=camera.isOrthographicCamera?new OrthographicCamera():new PerspectiveCamera();
  glass.matrixAutoUpdate=glass.matrixWorldAutoUpdate=false;
  glass.matrixWorldInverse.copy(flip).multiply(camera.matrixWorldInverse).multiply(turn);
  glass.matrixWorld.copy(glass.matrixWorldInverse).invert();
  glass.projectionMatrix.makeScale(1/MARGIN,1/MARGIN,1).multiply(flip).multiply(camera.projectionMatrix).multiply(flip);
  glass.projectionMatrixInverse.copy(glass.projectionMatrix).invert();
  Object.assign(glass,{near:camera.near,far:camera.far});glass.layers.mask=camera.layers.mask;
  return glass;
}

/**
 * Draws the clear meshes of a scene by following the light through them. Each has a `MeshPhysicalMaterial` with some
 * transmission, of which it takes the index, the tint, the absorption and the share; its `thickness` is not used. Call
 * `update()` before each frame; `dispose()` gives the meshes their materials back.
 */
export function createClearBodies(renderer,scene,camera,meshes,{around=128,facets=16}={}){
  if(!renderer?.isWebGLRenderer||!scene?.isScene||!camera?.isCamera||!Array.isArray(meshes))fail('expected a WebGL renderer, a scene, a camera and meshes');
  if(!Number.isInteger(around)||around<16||around>1024)fail('around is 16 to 1024 texels');
  if(!Number.isInteger(facets)||facets<1||facets>256||facets&(facets-1))fail('facets is a power of two up to 256');
  const light=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float')?HalfFloatType:UnsignedByteType;
  // One sample a pixel, at its centre: a depth that stood for another place of the pixel would lead the rays astray.
  const picture=()=>{
    const target=new WebGLRenderTarget(1,1,{type:light,minFilter:LinearFilter,magFilter:LinearFilter});
    target.depthTexture=new DepthTexture(1,1,FloatType);
    return target;
  };
  const seen=picture(), near=picture(), far=picture(), ghost=new MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:false}), front=faces(FrontSide), back=faces(BackSide), size=new Vector2(), clear=new Color(), mirrors=[];
  for(const {texture} of [near,far])texture.minFilter=texture.magFilter=NearestFilter;
  const shared={cbScene:{value:seen.texture},cbSceneDepth:{value:seen.depthTexture},cbNear:{value:near.texture},cbNearDepth:{value:near.depthTexture},cbFar:{value:far.texture},cbFarDepth:{value:far.depthTexture},
    cbEye:{value:new Matrix4()},cbEyeBack:{value:new Matrix4()},cbEmpty:{value:new Color()}};
  const bodies=meshes.map(mesh=>{
    const given=mesh?.material;
    if(!mesh?.isMesh||!given?.isMeshPhysicalMaterial||!(given.transmission>0))fail('a clear mesh has one physical material that lets light through');
    // Drawn with the opaque things: Three takes no picture of its own for it.
    const own=given.clone(), distance=given.attenuationDistance, keeps=channel=>distance<Infinity?-Math.log(given.attenuationColor[channel])/distance:0;
    Object.assign(own,{transmission:0,thickness:0,attenuationDistance:Infinity,envMapIntensity:0,transparent:false});
    const uniforms={...shared,cbIor:{value:given.ior},cbShare:{value:given.transmission},cbAbsorbs:{value:new Vector3(keeps('r'),keeps('g'),keeps('b'))},
      cbPlane:{value:new Vector4()},cbBall:{value:new Vector4()},cbMirror:{value:null},cbMirrorDepth:{value:null},cbGlass:{value:new Matrix4()},cbGlassBack:{value:new Matrix4()},cbAround:{value:null}};
    // Smoother than this the tracer follows a face as a clean cut, and so do we.
    const rough=given.roughness>.045;
    if(rough)Object.assign(uniforms,{cbRough:{value:given.roughness**2},cbEven:{value:evenly(facets)}});
    const body={mesh,given,own,uniforms,rough,flat:mesh.isInstancedMesh?[]:flatFaces(mesh.geometry),shows:'',cube:null};
    own.onBeforeCompile=(shader,...rest)=>{
      given.onBeforeCompile(shader,...rest);
      Object.assign(shader.uniforms,uniforms);
      swap(shader,'vertexShader','#include <common>','#include <common>'+PLACES);
      swap(shader,'vertexShader','#include <project_vertex>',PLACED);
      swap(shader,'fragmentShader','#include <lights_physical_pars_fragment>','#include <lights_physical_pars_fragment>\n'+body.shows.split(' ').filter(Boolean).map(name=>'#define '+name+'\n').join('')+'#define CB_LOOKS '+(body.shows.includes('CB_SHEET')?3:8)+'\n'+(rough?'#define CB_FACETS '+facets+'\n':'')+FOLLOWING);
      swap(shader,'fragmentShader','#include <transmission_fragment>',LIT);
    };
    const key=given.customProgramCacheKey();
    own.customProgramCacheKey=()=>key+'/clear body/'+body.shows+(rough?facets:'');
    mesh.material=own;
    return body;
  });
  // The clear colour is told again before each picture: a picture holds light, the page holds what a screen shows.
  const shoot=(target,eye)=>{
    renderer.setRenderTarget(target);
    renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
    renderer.render(scene,eye);
  };
  const normal=new Vector3(), centre=new Vector3(), toEye=new Vector3(), sphere=new Sphere(), planes=[];
  // Of the flat faces that look at the eye, the widest from there is the mirror. Whatever else is seen needs what is all around.
  const looks=body=>{
    const {mesh,flat}=body;
    if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
    sphere.copy(mesh.isInstancedMesh?(mesh.computeBoundingSphere(),mesh.boundingSphere):mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
    let best=null, most=0;
    const scale=mesh.matrixWorld.getMaxScaleOnAxis();
    for(const face of flat){
      normal.copy(face.normal).transformDirection(mesh.matrixWorld);centre.copy(face.centre).applyMatrix4(mesh.matrixWorld);
      if(camera.isOrthographicCamera)camera.getWorldDirection(toEye).negate();else toEye.setFromMatrixPosition(camera.matrixWorld).sub(centre).normalize();
      const shown=normal.dot(toEye)*face.area*scale*scale;
      if(shown>most){most=shown;best=new Plane().setFromNormalAndCoplanarPoint(normal,centre);}
    }
    // A sheet shows nothing but its flat face; a block has others, and a ball has none.
    const sheet=best&&thin(mesh.geometry,flat);
    return {plane:best,sheet,around:!sheet||tilt(mesh.geometry,flat)>.02};
  };
  let gone=false;
  return {
    /** Takes the pictures that the next frame looks at, from where the camera now is. */
    update(){
      if(gone)fail('disposed');
      if(!bodies.length)return;
      const target=renderer.getRenderTarget(), face=renderer.getActiveCubeFace(), level=renderer.getActiveMipmapLevel(), shadows=renderer.shadowMap.autoUpdate, cuts=renderer.clippingPlanes;
      const mask=camera.layers.mask, background=scene.background, over=scene.overrideMaterial, clears=renderer.autoClear;
      renderer.autoClear=true;
      renderer.getDrawingBufferSize(size);
      scene.updateMatrixWorld();if(camera.parent===null)camera.updateMatrixWorld();
      for(const each of [seen,near,far])if(each.width!==size.x||each.height!==size.y)each.setSize(size.x,size.y);
      shared.cbEye.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);shared.cbEyeBack.value.copy(shared.cbEye.value).invert();
      shared.cbEmpty.value.copy(background?.isColor?background:renderer.getClearColor(clear));
      try{
        // Out of sight, but still there for the lamps that cast shadows.
        for(const {mesh} of bodies)mesh.material=ghost;
        shoot(seen,camera);
        renderer.shadowMap.autoUpdate=false;
        let used=0;
        for(const body of bodies){
          const {plane,sheet,around:needs}=looks(body), {uniforms}=body, shows=[plane&&'CB_MIRROR',needs&&'CB_AROUND',sheet&&'CB_SHEET'].filter(Boolean).join(' ');
          uniforms.cbBall.value.set(...sphere.center.toArray(),sphere.radius);
          if(shows!==body.shows){body.shows=shows;body.own.needsUpdate=true;}
          if(plane){
            const mirror=mirrors[used]??=picture(), glass=mirrored(camera,plane);used++;
            if(mirror.width!==size.x||mirror.height!==size.y)mirror.setSize(size.x,size.y);
            planes[0]=plane;renderer.clippingPlanes=[...cuts,plane];
            shoot(mirror,glass);
            renderer.clippingPlanes=cuts;
            uniforms.cbPlane.value.set(...plane.normal.toArray(),plane.constant);uniforms.cbMirror.value=mirror.texture;uniforms.cbMirrorDepth.value=mirror.depthTexture;
            uniforms.cbGlass.value.multiplyMatrices(glass.projectionMatrix,glass.matrixWorldInverse);uniforms.cbGlassBack.value.copy(uniforms.cbGlass.value).invert();
          }
          if(needs){
            body.cube??=new CubeCamera(camera.near,camera.far,new WebGLCubeRenderTarget(around,{type:light,generateMipmaps:true,minFilter:LinearMipmapLinearFilter}));
            body.cube.position.copy(sphere.center);
            renderer.setRenderTarget(body.cube.renderTarget);
            renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
            body.cube.update(renderer,scene);
            uniforms.cbAround.value=body.cube.renderTarget.texture;
          }
        }
        for(const {mesh,own} of bodies){mesh.material=own;mesh.layers.enable(LAYER);}
        camera.layers.set(LAYER);scene.background=null;
        for(const [target,only] of [[near,front],[far,back]]){scene.overrideMaterial=only;shoot(target,camera);}
      }finally{
        for(const {mesh,own} of bodies){mesh.material=own;mesh.layers.disable(LAYER);}
        camera.layers.mask=mask;scene.background=background;scene.overrideMaterial=over;
        renderer.clippingPlanes=cuts;renderer.shadowMap.autoUpdate=shadows;renderer.autoClear=clears;
        renderer.setRenderTarget(target,face,level);
        renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
      }
    },
    dispose(){
      if(gone)return;gone=true;
      for(const {mesh,given,own,cube} of bodies){if(mesh.material===own)mesh.material=given;own.dispose();cube?.renderTarget.dispose();}
      for(const target of [seen,near,far,...mirrors]){target.depthTexture.dispose();target.dispose();}
      for(const material of [ghost,front,back])material.dispose();
    },
  };
}

const areas=new WeakMap();
function areaOf(geometry){
  if(!areas.has(geometry)){
    const position=geometry.getAttribute('position'), index=geometry.index, count=index?index.count:position.count, [a,b,c]=[new Vector3(),new Vector3(),new Vector3()];
    let sum=0;
    for(let k=0;k+2<count;k+=3){
      [a,b,c].forEach((v,at)=>v.fromBufferAttribute(position,index?index.getX(k+at):k+at));
      sum+=b.sub(a).cross(c.sub(a)).length()/2;
    }
    areas.set(geometry,sum);
  }
  return areas.get(geometry);
}
/** How far the points of a sheet lean from its flat faces, at most: the sine of the angle. */
function tilt(geometry,flat){
  const normals=geometry.getAttribute('normal'), n=new Vector3();
  let most=0;
  if(normals)for(let k=0;k<normals.count;k++){
    n.fromBufferAttribute(normals,k);
    const upright=Math.max(...flat.map(({normal})=>normal.dot(n)));
    if(upright>.5)most=Math.max(most,Math.sqrt(Math.max(0,1-upright*upright)));
  }
  return most;
}
/** Two flat faces, back to back, hold nearly all of it. */
function thin(geometry,flat){
  const most=[...flat].sort((a,b)=>b.area-a.area).slice(0,2);
  return most.length===2&&most[0].normal.dot(most[1].normal)<-.95&&most[0].area+most[1].area>.9*areaOf(geometry);
}
