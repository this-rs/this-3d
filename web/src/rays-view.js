// A whole picture drawn by `rays-shader.js`, for a host that has a WebGL 2 context and nothing else: a page
// (`optics-gpu.js`), and Rust (crates/optics/src/gpu.rs reads this file, crates/leptos draws with it). A program is `HEAD`, the
// law of the sky if there is one (`sky-shader.js`), that of its effects if it has some (`effects-shader.js`), the law of rays,
// `AROUND` if a sky lights the scene, `SCREEN` of `finish-shader.js`, then `VIEW`. Where a document has finishes the picture is light, in a target of its own, and says how far
// what shows is: RA_LIGHT is defined, and `finish.js` says what follows.
import {Color} from 'three';
import {orthographicFrustum} from './camera.js';
import {evenly} from './clear-light.js';
import {TONES, finishSteps, postPlan} from './finish.js';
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
// One ray for each pixel, or four.
uniform int raSamples;
out vec4 raPixel;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  // A graphics processor shades its pixels two by two, from the bottom left.
  vec2 middle = gl_FragCoord.xy - raView.xy, side = 1. - 2. * vec2(at & 1);
  bool level = raView.w > 0.;
  vec3 sum = vec3(0.);
  int rays = raSamples;
  #ifdef RA_LIGHT
    // Where there are four, one more looks through the middle, for how far what shows there is.
    if (raSamples > 1) rays++;
    gl_FragDepth = 1.;
  #endif
  for (int k = 0; k < rays; k++) {
    bool only = k == raSamples;
    vec2 p = middle + (raSamples > 1 && !only ? .25 * vec2((k & 1) == 0 ? -1. : 1., k < 2 ? 1. : -1.) : vec2(0.));
    vec3 aside = raRight * p.x + raUp * p.y, along = level ? raFront : normalize(raFront * raView.z + aside), eye = level ? raEye + aside * raView.w : raEye;
    vec3 across = raRight * side.x, over = raUp * side.y, far = raFront * raView.z + aside;
    RaBeside beside = RaBeside(eye, far + across, eye, far + over);
    if (level) beside = RaBeside(eye + across * raView.w, raFront, eye + over * raView.w, raFront);
    float slant = dot(along, raFront);
    RaHit h;
    bool hole;
    #ifdef RA_SQUARES
      raSpot = .5 * p / raView.xy + .5;
    #endif
    sum += raSee(eye, along, raClip.x / slant, raClip.y / slant, beside, false, only, h, raMoved(ivec2(at.x, int(2. * raView.y) - 1 - at.y), raSamples > 1 ? k + 1 : 0), hole);
    #ifdef RA_LIGHT
      float away = h.solid >= 0 ? h.t : RA_FAR;
      #ifdef RA_LAYERS
        away = min(away, raWater);
      #endif
      if (k == rays - 1 && away < RA_FAR) {
        // As a rasteriser stores it.
        float near = raClip.x, wide = raClip.y - near, z = clamp(away * slant, near, raClip.y);
        gl_FragDepth = level ? (z - near) / wide : raClip.y * (z - near) / (z * wide);
      }
    #endif
  }
  sum /= float(raSamples);
  #ifdef RA_LIGHT
    raPixel = vec4(sum, 1.);
  #else
    raPixel = vec4(fnScreen(sum), 1.);
  #endif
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
  if (mpLevel < MP_ROUGH) {
    // Through the facets that a smooth face has, each in the halving whose texels are as large as what it shows.
    vec3 across = normalize(cross(abs(n.z) < .999 ? vec3(0., 0., 1.) : vec3(1., 0., 0.), n)), along = cross(n, across);
    float wide = MP_WIDE + .5 * log2(6. / (float(MP_FACETS) * a2)) + .5;
    for (int k = 0; k < MP_FACETS; k++) {
      float u = float(k) / float(MP_FACETS), part = 1. / (1. - u + a2 * u), up = (1. - u - a2 * u) * part, flat_ = 2. * r * r * sqrt(u * (1. - u)) * part, turn = 2. * MP_PI * mpTurned(uint(k));
      if (up <= 0.) continue;
      sum += up * textureLod(mpSource, across * (flat_ * cos(turn)) + along * (flat_ * sin(turn)) + n * up, max(0., log2(a2 * part) + wide)).rgb;
      whole += up;
    }
  } else for (int face = 0; face < 6; face++) for (int j = 0; j < MP_WHOLE; j++) for (int i = 0; i < MP_WHOLE; i++) {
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

/** How many levels a map of the light of a sky has past its first. */
export const LAST = 5;
/** What the law of a sky is told by. */
export const toldOfSky = sky => !sky ? [] : sky.day ? [['skySun', sky.sun.toArray()], ['skyMolecules', sky.molecules.toArray()], ['skyHaze', sky.haze.toArray()], ['skyBright', sky.bright]]
  : [['skyZenith', sky.zenith.toArray()], ['skyHorizon', sky.horizon.toArray()], ['skyGround', sky.ground.toArray()]];
/**
 * What `VIEW` is told of an admitted document, `built` by `buildSceneV2` and written by `createRays`: each number or list of
 * numbers by the name of its uniform, and `i` for those that are whole, `u` for words. crates/optics/src/gpu.rs tells the same.
 */
export function toldOf(source, built, rays, {width, height, samples = 1, facets = 16}) {
  const {environment = {}} = source, finished = postPlan(source.post).length > 0, {fog, background} = built.scene, {camera} = built, e = camera.matrixWorld.elements, axis = k => [e[4 * k], e[4 * k + 1], e[4 * k + 2]], [right, up, back] = [0, 1, 2].map(axis), eye = [e[12], e[13], e[14]], view = [width / 2, height / 2, height / 2, 0];
  if (camera.isOrthographicCamera) {
    // The middle of the picture is that of the frustum, and the rays are level: a pixel is as wide everywhere.
    const f = orthographicFrustum(source.camera, width, height), zoom = source.camera.zoom ?? 1;
    for (const c of [0, 1, 2]) eye[c] += right[c] * (f.left + f.right) / 2 + up[c] * (f.bottom + f.top) / 2;
    view[3] = (f.top - f.bottom) / (zoom * height);
  } else view[2] = height / 2 / Math.tan(camera.fov * Math.PI / 360);
  const {raFrom, raMany, raClear, raShade, raOver, raMoment, raPlaces} = rays.set, sky = skyOf(environment.sky), {kinds} = built.effects ?? {}, layered = kinds?.size > 0, squared = kinds?.has('particles') || kinds?.has('billboards');
  return [['raFrom', raFrom.value, 'i'], ['raMany', raMany.value, 'i'], ['raShade', raShade.value, 'i'], ...(raMany.value[1] ? [['raClear', raClear.value, 'i'], ['raEven', evenly(facets), 'u']] : []), ...(layered ? [['raOver', raOver.value, 'i'], ['raMoment', raMoment.value]] : []), ...(squared ? [['raPlaces', raPlaces.value, 'i']] : []),
    ['raRight', right], ['raUp', up], ['raFront', back.map(v => -v)], ['raEye', eye], ['raView', view], ['raClip', [camera.near, camera.far]], ...(sky ? toldOfSky(sky) : [['raEmpty', (background?.isColor ? background : new Color(DEFAULT_CLEAR)).toArray()]]),
    ['raSamples', samples, 'i'], ...(finished ? [] : [['fnTone', TONES.indexOf(environment.toneMapping ?? 'none'), 'i'], ['fnExposure', environment.exposure ?? 1]]),
    ...(fog ? [['raFogColour', fog.color.toArray()], ['raFogBy', fog.isFogExp2 ? [fog.density, 0] : [fog.near, fog.far]]] : []), ...(environment.environmentLighting?.source === 'sky' && environment.sky ? [['raSkyLast', LAST], ['raLit', built.scene.environmentIntensity]] : [])];
}
/** The passes that follow the picture of a document (`finish.js`), by what `VIEW` is told of it; none if it has no finish. */
export function finishesOf({post, environment = {}}, told, {width, height, seconds = 0}) {
  if (!postPlan(post).length) return [];
  const {raView: [, , far, level], raClip: [near, most]} = Object.fromEntries(told);
  return finishSteps(post, {width, height, eye: [near, most, level > 0 ? level : 1 / far, level > 0 ? 1 : 0], tone: environment.toneMapping, exposure: environment.exposure, seconds});
}
