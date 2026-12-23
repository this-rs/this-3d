// A whole picture drawn by `rays-shader.js`, for a host that has a WebGL 2 context and nothing else: a page
// (`optics-gpu.js`), and Rust (crates/optics/src/gpu.rs reads this file, crates/leptos draws with it). A program is `HEAD`, the
// law of the sky if there is one (`sky-shader.js`), the law of rays, `AROUND` if a sky lights the scene, then `VIEW`.
import {Color} from 'three';
import {orthographicFrustum} from './camera.js';
import {evenly} from './clear-light.js';
import {DEFAULT_CLEAR} from './scene-environment.js';
import {skyOf} from './sky.js';

export const HEAD = String.raw`precision highp float;
precision highp int;
`;
/** What light comes from all around, by the maps that `MAPS` makes. */
export const AROUND = String.raw`
uniform samplerCube raSky;
uniform float raSkyLast;
vec3 raAround(vec3 way, float roughness) { return textureLod(raSky, way, raSkyLast * roughness * (2. - roughness)).rgb; }
`;
export const VIEW = String.raw`
// Half the picture, in pixels, how far it is in them, and how many metres one is where rays are level, or nothing.
uniform vec4 raView;
uniform vec2 raClip;
uniform vec3 raEye;
// One ray for each pixel, or four; which curve light becomes the colours of a screen through, and how bright it is before.
uniform int raSamples, raTone;
uniform float raExposure;
out vec4 raPixel;
vec3 raNeutral(vec3 c) {
  float low = raLeast(c), start = .8 - .04, left = 1. - start;
  c -= low < .08 ? low - 6.25 * low * low : .04;
  float peak = raMost(c);
  if (peak < start) return c;
  float lower = 1. - left * left / (peak + left - start);
  return mix(c * (lower / peak), vec3(lower), 1. - 1. / (.15 * (peak - lower) + 1.));
}
vec3 raAces(vec3 c) {
  vec3 v = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * (c / .6);
  v = (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .4329510) + .238081);
  return mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * v;
}
vec3 raAgx(vec3 c) {
  c = mat3(.6274, .0691, .0164, .3293, .9195, .0880, .0433, .0113, .8956) * c;
  c = mat3(.856627153315983, .137318972929847, .11189821299995, .0951212405381588, .761241990602591, .0767994186031903, .0482516061458583, .101439036467562, .811302368396859) * c;
  vec3 x = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.499999, 0., 1.), x2 = x * x, x4 = x2 * x2;
  x = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232;
  x = mat3(1.1271005818144368, -.1413297634984383, -.14132976349843826, -.11060664309660323, 1.157823702216272, -.11060664309660294, -.016493938717834573, -.016493938717834257, 1.2519364065950405) * x;
  return mat3(1.6605, -.1246, -.0182, -.5876, 1.1329, -.1006, -.0728, -.0083, 1.1187) * pow(max(x, 0.), vec3(2.2));
}
// Light as a screen shows it, as Three and crates/optics/src/air.rs have it: without a curve an exposure changes nothing.
vec3 raScreen(vec3 light) {
  vec3 c = light * raExposure;
  c = raTone == 0 ? light : raTone == 1 ? c : raTone == 2 ? c / (1. + c) : raTone == 3 ? raAces(c) : raTone == 4 ? raNeutral(c) : raAgx(c);
  c = clamp(c, 0., 1.);
  return mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  // A graphics processor shades its pixels two by two, from the bottom left.
  vec2 middle = gl_FragCoord.xy - raView.xy, side = 1. - 2. * vec2(at & 1);
  bool level = raView.w > 0.;
  vec3 sum = vec3(0.);
  for (int k = 0; k < raSamples; k++) {
    vec2 p = middle + (raSamples > 1 ? .25 * vec2((k & 1) == 0 ? -1. : 1., k < 2 ? 1. : -1.) : vec2(0.));
    vec3 aside = raRight * p.x + raUp * p.y, along = level ? raFront : normalize(raFront * raView.z + aside), eye = level ? raEye + aside * raView.w : raEye;
    vec3 across = raRight * side.x, over = raUp * side.y, far = raFront * raView.z + aside;
    RaBeside beside = RaBeside(eye, far + across, eye, far + over);
    if (level) beside = RaBeside(eye + across * raView.w, raFront, eye + over * raView.w, raFront);
    float slant = dot(along, raFront);
    RaHit h;
    bool hole;
    sum += raSee(eye, along, raClip.x / slant, raClip.y / slant, beside, false, h, raMoved(ivec2(at.x, int(2. * raView.y) - 1 - at.y), raSamples > 1 ? k + 1 : 0), hole);
  }
  raPixel = vec4(raScreen(sum / float(raSamples)), 1.);
}
`;
/**
 * The maps of the light of a sky from all around, as crates/optics/src/around.rs and Three's `PMREMGenerator` make them: the sky
 * on the faces of a cube, 256 texels wide, its halvings, and what each of five more and more rough faces gathers of it. After
 * `HEAD` and the law of the sky. `mpLevel` is −1 for the sky itself, then 0 to 5; `mpSource` holds it with its halvings.
 */
export const MAPS = String.raw`
uniform int mpFace, mpLevel;
uniform float mpSide;
uniform samplerCube mpSource;
out vec4 mpLight;
const int MP_FACETS = 256, MP_ROUGH = 3, MP_WHOLE = 16;
const float MP_LAST = 5., MP_WIDE = 8., MP_PI = 3.141592653589793;
// The way through a place of a face of the cube, as WebGL lays them out.
vec3 mpWay(int face, vec2 p) {
  return face == 0 ? vec3(1., -p.y, -p.x) : face == 1 ? vec3(-1., -p.y, p.x) : face == 2 ? vec3(p.x, 1., p.y) : face == 3 ? vec3(p.x, -1., -p.y) : face == 4 ? vec3(p.x, -p.y, 1.) : vec3(-p.x, -p.y, -1.);
}
float mpTurned(uint k) {
  k = (k << 16) | (k >> 16);
  k = ((k & 0x55555555u) << 1) | ((k & 0xAAAAAAAAu) >> 1);
  k = ((k & 0x33333333u) << 2) | ((k & 0xCCCCCCCCu) >> 2);
  k = ((k & 0x0F0F0F0Fu) << 4) | ((k & 0xF0F0F0F0u) >> 4);
  k = ((k & 0x00FF00FFu) << 8) | ((k & 0xFF00FF00u) >> 8);
  return float(k) / 4294967296.;
}
void main() {
  vec3 n = normalize(mpWay(mpFace, 2. * gl_FragCoord.xy / mpSide - 1.)), sum = vec3(0.);
  if (mpLevel <= 0) { mpLight = vec4(skyLight(n, 0.), 1.); return; }
  // Not below nothing: what multiplies and subtracts at once finds a little less than one minus one, which has no root.
  float r = 1. - sqrt(max(0., 1. - float(mpLevel) / MP_LAST)), a2 = r * r * r * r, whole = 0.;
  // Nothing, which a compiler cannot tell beforehand: the one of Direct3D would write out every turn of what follows.
  int turns = min(mpFace, 0);
  if (mpLevel < MP_ROUGH) {
    // Through the facets that a smooth face has, each in the halving whose texels are as large as what it shows.
    vec3 across = normalize(cross(abs(n.z) < .999 ? vec3(0., 0., 1.) : vec3(1., 0., 0.), n)), along = cross(n, across);
    float wide = MP_WIDE + .5 * log2(6. / (float(MP_FACETS) * a2)) + .5;
    for (int k = 0; k < MP_FACETS + turns; k++) {
      float u = float(k) / float(MP_FACETS), part = 1. / (1. - u + a2 * u), up = (1. - u - a2 * u) * part, flat_ = 2. * r * r * sqrt(u * (1. - u)) * part, turn = 2. * MP_PI * mpTurned(uint(k));
      if (up <= 0.) continue;
      sum += up * textureLod(mpSource, across * (flat_ * cos(turn)) + along * (flat_ * sin(turn)) + n * up, max(0., log2(a2 * part) + wide)).rgb;
      whole += up;
    }
  } else for (int face = 0; face < 6 + turns; face++) for (int j = 0; j < MP_WHOLE + turns; j++) for (int i = 0; i < MP_WHOLE + turns; i++) {
    // Of all of it, by its pieces.
    vec3 through = mpWay(face, (2. * vec2(i, j) + 1.) / float(MP_WHOLE) - 1.);
    float near = inversesqrt(dot(through, through)), up = dot(n, through) * near;
    if (up <= 0.) continue;
    float spread = 1. + a2 + (a2 - 1.) * up, part = up * near * near * near / (spread * spread);
    sum += part * textureLod(mpSource, through, 4.).rgb;
    whole += part;
  }
  mpLight = vec4(sum / whole, 1.);
}
`;

/** The curves of tones, by the number that `VIEW` knows them by; and how many levels a map of the light of a sky has past its first. */
const TONES = ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx'];
export const LAST = 5;
/** What the law of a sky is told by. */
export const toldOfSky = sky => !sky ? [] : sky.day ? [['skySun', sky.sun.toArray()], ['skyMolecules', sky.molecules.toArray()], ['skyHaze', sky.haze.toArray()], ['skyBright', sky.bright]]
  : [['skyZenith', sky.zenith.toArray()], ['skyHorizon', sky.horizon.toArray()], ['skyGround', sky.ground.toArray()]];
/**
 * What `VIEW` is told of an admitted document, `built` by `buildSceneV2` and written by `createRays`: each number or list of
 * numbers by the name of its uniform, and `i` for those that are whole, `u` for words. crates/optics/src/gpu.rs tells the same.
 */
export function toldOf(source, built, rays, {width, height, samples = 1, facets = 16}) {
  const {environment = {}} = source, {fog, background} = built.scene, {camera} = built, e = camera.matrixWorld.elements, axis = k => [e[4 * k], e[4 * k + 1], e[4 * k + 2]], [right, up, back] = [0, 1, 2].map(axis), eye = [e[12], e[13], e[14]], view = [width / 2, height / 2, height / 2, 0];
  if (camera.isOrthographicCamera) {
    // The middle of the picture is that of the frustum, and the rays are level: a pixel is as wide everywhere.
    const f = orthographicFrustum(source.camera, width, height), zoom = source.camera.zoom ?? 1;
    for (const c of [0, 1, 2]) eye[c] += right[c] * (f.left + f.right) / 2 + up[c] * (f.bottom + f.top) / 2;
    view[3] = (f.top - f.bottom) / (zoom * height);
  } else view[2] = height / 2 / Math.tan(camera.fov * Math.PI / 360);
  const {raFrom, raMany, raClear, raShade} = rays.set, sky = skyOf(environment.sky);
  return [['raFrom', raFrom.value, 'i'], ['raMany', raMany.value, 'i'], ['raShade', raShade.value, 'i'], ...(raMany.value[1] ? [['raClear', raClear.value, 'i'], ['raEven', evenly(facets), 'u']] : []),
    ['raRight', right], ['raUp', up], ['raFront', back.map(v => -v)], ['raEye', eye], ['raView', view], ['raClip', [camera.near, camera.far]], ...(sky ? toldOfSky(sky) : [['raEmpty', (background?.isColor ? background : new Color(DEFAULT_CLEAR)).toArray()]]),
    ['raSamples', samples, 'i'], ['raTone', TONES.indexOf(environment.toneMapping ?? 'none'), 'i'], ['raExposure', environment.exposure ?? 1],
    ...(fog ? [['raFogColour', fog.color.toArray()], ['raFogBy', fog.isFogExp2 ? [fog.density, 0] : [fog.near, fog.far]]] : []), ...(environment.environmentLighting?.source === 'sky' && environment.sky ? [['raSkyLast', LAST], ['raLit', built.scene.environmentIntensity]] : [])];
}
