// What comes after a picture of a document, each field of its `post` by a pass of a graphics processor over the whole of it:
// one law, for a page that draws with Three (`scene-post.js`), for a view that has none (`optics-gpu.js`), and for Rust, that
// reads this file (crates/optics/src/gpu.rs) and works the same out with a processor (crates/optics/src/finish.rs).
// `finish.js` says which passes a document asks for, in which order, and what each is told.
//
// A picture is light, and how far what shows is, as a rasteriser stores it. A pass is `HEAD`, what it needs of `EYE` and
// `SCREEN`, then its own text. A texture is read texel by texel, or between four of them where a place is between their
// middles, and never beyond the edge.
export const HEAD = String.raw`precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D fnLight;
out vec4 fnPixel;
float fnLuma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
uint fnMixed(uint h) { h = (h ^ (h >> 16)) * 0x7feb352du; h = (h ^ (h >> 15)) * 0x846ca68bu; return h ^ (h >> 16); }
`;
/** How far things are, and where they are before the eye. */
export const EYE = String.raw`
uniform sampler2D fnDeep;
// How far the nearest and the furthest are that show, how many metres a pixel is at one metre, or anywhere where rays are
// level, and whether they are.
uniform vec4 fnEye;
// How far it is as it is stored: even along a plane, one where there is nothing.
float fnStored(ivec2 at) {
  if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, textureSize(fnDeep, 0)))) return 1.;
  return texelFetch(fnDeep, at, 0).r;
}
float fnMetres(float d) { return fnEye.w > 0. ? mix(fnEye.x, fnEye.y, d) : fnEye.x * fnEye.y / (fnEye.y - d * (fnEye.y - fnEye.x)); }
vec3 fnPlace(ivec2 at, float d) {
  float far = fnMetres(d);
  return vec3((vec2(at) + .5 - .5 * vec2(textureSize(fnDeep, 0))) * fnEye.z * (fnEye.w > 0. ? 1. : far), -far);
}
// Which way a surface looks, by the places of the pixels beside: a side counts for as little as it is bent or torn.
vec3 fnFacing(ivec2 at, vec3 p, float d) {
  vec3 along[2];
  for (int k = 0; k < 2; k++) {
    ivec2 next = k == 0 ? ivec2(1, 0) : ivec2(0, 1);
    float a = fnStored(at - next), b = fnStored(at + next), left = 2. * a - fnStored(at - 2 * next) - d, right = 2. * b - fnStored(at + 2 * next) - d;
    left = a < 1. ? left * left + 1e-20 : 1e20; right = b < 1. ? right * right + 1e-20 : 1e20;
    along[k] = vec3(next, 0);
    if (a < 1. || b < 1.) along[k] = ((a < 1. ? p - fnPlace(at - next, a) : vec3(0.)) * right + (b < 1. ? fnPlace(at + next, b) - p : vec3(0.)) * left) / (left + right);
  }
  return normalize(cross(along[0], along[1]));
}
`;
/** Light as a screen shows it, through one of the curves of tones: as Three and crates/optics/src/air.rs have it. */
export const SCREEN = String.raw`
uniform int fnTone;
uniform float fnExposure;
vec3 fnNeutral(vec3 c) {
  float low = min(min(c.r, c.g), c.b), start = .8 - .04, left = 1. - start;
  c -= low < .08 ? low - 6.25 * low * low : .04;
  float peak = max(max(c.r, c.g), c.b);
  if (peak < start) return c;
  float lower = 1. - left * left / (peak + left - start);
  return mix(c * (lower / peak), vec3(lower), 1. - 1. / (.15 * (peak - lower) + 1.));
}
vec3 fnAces(vec3 c) {
  vec3 v = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * (c / .6);
  v = (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .4329510) + .238081);
  return mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * v;
}
vec3 fnAgx(vec3 c) {
  c = mat3(.6274, .0691, .0164, .3293, .9195, .0880, .0433, .0113, .8956) * c;
  c = mat3(.856627153315983, .137318972929847, .11189821299995, .0951212405381588, .761241990602591, .0767994186031903, .0482516061458583, .101439036467562, .811302368396859) * c;
  vec3 x = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.499999, 0., 1.), x2 = x * x, x4 = x2 * x2;
  x = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232;
  x = mat3(1.1271005818144368, -.1413297634984383, -.14132976349843826, -.11060664309660323, 1.157823702216272, -.11060664309660294, -.016493938717834573, -.016493938717834257, 1.2519364065950405) * x;
  return mat3(1.6605, -.1246, -.0182, -.5876, 1.1329, -.1006, -.0728, -.0083, 1.1187) * pow(max(x, 0.), vec3(2.2));
}
// Without a curve an exposure changes nothing.
vec3 fnScreen(vec3 light) {
  vec3 c = light * fnExposure;
  c = fnTone == 0 ? light : fnTone == 1 ? c : fnTone == 2 ? c / (1. + c) : fnTone == 3 ? fnAces(c) : fnTone == 4 ? fnNeutral(c) : fnAgx(c);
  c = clamp(c, 0., 1.);
  return mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}
`;

/**
 * `ssao`: the share of the light of a wide sky that gets to a surface past what stands within `fnRadius` metres of it, by what
 * the picture shows of that: along a few lines through the pixel, how high the highest is on either side (Jimenez et al.,
 * 2016, as Three has it). The lines turn from a pixel to the next, by a magic square of five.
 */
export const OCCLUDED = String.raw`
uniform float fnRadius;
uniform int fnSamples;
const float FN_PI = 3.141592653589793;
const int FN_TURNS[25] = int[25](9, 3, 22, 16, 15, 2, 21, 20, 14, 8, 25, 19, 13, 7, 1, 18, 12, 6, 5, 24, 11, 10, 4, 23, 17);
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float d = fnStored(at);
  if (d >= 1.) { fnPixel = vec4(1.); return; }
  vec3 p = fnPlace(at, d), n = fnFacing(at, p, d), eye = fnEye.w > 0. ? vec3(0., 0., 1.) : normalize(-p);
  int lines = fnSamples < 30 ? 3 : 5, steps = (fnSamples + lines - 1) / lines;
  float reach = fnRadius / (fnEye.z * (fnEye.w > 0. ? 1. : -p.z)), first = 2. * FN_PI * float(FN_TURNS[at.x % 5 + 5 * (at.y % 5)]) / 25., sum = 0.;
  for (int i = 0; i < lines; i++) {
    float turn = first + FN_PI * float(i) / float(lines);
    vec3 way = vec3(cos(turn), sin(turn), 0.), across = normalize(cross(way, eye)), level = cross(across, eye), facing = n - across * dot(n, across);
    facing = normalize(facing + eye * (dot(facing, facing) > 0. ? 0. : 1.));
    float rises = dot(eye, cross(facing, across));
    vec2 high = vec2(rises, -rises);
    for (int j = 1; j <= steps; j++) for (int k = 0; k < 2; k++) {
      ivec2 there = ivec2(floor(vec2(at) + .5 + way.xy * (reach * float(j) / float(steps) * (k == 0 ? 1. : -1.))));
      float e = fnStored(there);
      if (e >= 1. || there == at) continue;
      vec3 to = fnPlace(there, e) - p;
      // What is a metre before or behind stands somewhere else.
      if (abs(to.z) < 1.) high[k] += max(0., (dot(eye, normalize(to)) - high[k]) * 2. / float(j + 1));
    }
    high = clamp(high, -1., 1.);
    vec2 wide = sqrt(1. - high * high);
    sum += .5 * (dot(facing, level) * (acos(high.y) - acos(high.x) + wide.x * high.x - wide.y * high.y) + dot(facing, eye) * (2. - dot(high, high)));
  }
  fnPixel = vec4(clamp(sum / float(lines), 0., 1.));
}
`;
/** What is left of the light, by the middle of that share over the square of five, on the plane of the pixel. */
export const SHADED = String.raw`
uniform sampler2D fnOther;
uniform float fnRadius, fnStrength;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float d = fnStored(at), sum = 0., whole = 0.;
  fnPixel = texelFetch(fnLight, at, 0);
  if (d >= 1.) return;
  vec3 p = fnPlace(at, d), n = fnFacing(at, p, d);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    ivec2 there = at + ivec2(i, j);
    float e = fnStored(there);
    if (e >= 1.) continue;
    float share = max(0., 1. - abs(dot(fnPlace(there, e) - p, n)) / (.1 * fnRadius));
    sum += share * texelFetch(fnOther, there, 0).r;
    whole += share;
  }
  fnPixel.rgb *= max(0., mix(1., sum / whole, fnStrength));
}
`;
/** `dof`: each pixel is the middle of forty-one places around it, as wide apart as it is far from what is sharp. */
export const FOCUSED = String.raw`
// How far things are sharp, how fast they blur away from there, and by how much of the width of the picture at most.
uniform vec3 fnFocus;
void main() {
  vec2 size = vec2(textureSize(fnLight, 0)), at = gl_FragCoord.xy / size;
  float wide = clamp((fnFocus.x - fnMetres(fnStored(ivec2(gl_FragCoord.xy)))) * fnFocus.y, -fnFocus.z, fnFocus.z);
  vec2 by = wide * vec2(1., size.x / size.y);
  const vec2 EVEN[8] = vec2[8](vec2(0., .4), vec2(.29, .29), vec2(.4, 0.), vec2(.29, -.29), vec2(0., -.4), vec2(-.29, -.29), vec2(-.4, 0.), vec2(-.29, .29));
  const vec2 ODD[8] = vec2[8](vec2(.15, .37), vec2(.37, .15), vec2(.37, -.15), vec2(.15, -.37), vec2(-.15, -.37), vec2(-.37, -.15), vec2(-.37, .15), vec2(-.15, .37));
  vec3 sum = textureLod(fnLight, at, 0.).rgb;
  for (int k = 0; k < 8; k++) {
    sum += textureLod(fnLight, at + EVEN[k] * by, 0.).rgb + textureLod(fnLight, at + .7 * EVEN[k] * by, 0.).rgb + textureLod(fnLight, at + .4 * EVEN[k] * by, 0.).rgb;
    sum += textureLod(fnLight, at + ODD[k] * by, 0.).rgb + textureLod(fnLight, at + .9 * ODD[k] * by, 0.).rgb;
  }
  fnPixel = vec4(sum / 41., 1.);
}
`;
/** `bloom`: what is brighter than `fnFrom`, at half the size. */
export const BRIGHT = String.raw`
uniform vec2 fnSize;
uniform float fnFrom;
void main() {
  vec3 c = textureLod(fnLight, gl_FragCoord.xy / fnSize, 0.).rgb;
  fnPixel = vec4(c * smoothstep(fnFrom, fnFrom + .01, fnLuma(c)), 1.);
}
`;
/** Spread one way by a bell of `fnReach` texels on each side. */
export const SPREAD = String.raw`
uniform vec2 fnSize, fnStep;
uniform int fnReach;
void main() {
  vec2 at = gl_FragCoord.xy / fnSize;
  vec3 sum = textureLod(fnLight, at, 0.).rgb;
  for (int k = 1; k < fnReach; k++) {
    float x = float(k) / float(fnReach);
    sum += exp(-4.5 * x * x) * (textureLod(fnLight, at + float(k) * fnStep, 0.).rgb + textureLod(fnLight, at - float(k) * fnStep, 0.).rgb);
  }
  // What the bell has beyond its reach is lost: half a hundredth.
  fnPixel = vec4(sum * (1.19682 / float(fnReach)), 1.);
}
`;
/** Five of those, each half as large as the one before, on top of the light. */
export const GLOWS = String.raw`
uniform sampler2D fnSpread0, fnSpread1, fnSpread2, fnSpread3, fnSpread4;
uniform float fnStrength, fnRadius;
float fnShare(float share) { return mix(share, 1.2 - share, fnRadius); }
void main() {
  vec2 at = gl_FragCoord.xy / vec2(textureSize(fnLight, 0));
  vec3 sum = fnShare(1.) * textureLod(fnSpread0, at, 0.).rgb + fnShare(.8) * textureLod(fnSpread1, at, 0.).rgb + fnShare(.6) * textureLod(fnSpread2, at, 0.).rgb + fnShare(.4) * textureLod(fnSpread3, at, 0.).rgb + fnShare(.2) * textureLod(fnSpread4, at, 0.).rgb;
  fnPixel = texelFetch(fnLight, ivec2(gl_FragCoord.xy), 0);
  fnPixel.rgb += 3. * fnStrength * sum;
}
`;
/** `motionBlur`: what was there fades, where it is brighter than what is. */
export const TRAILED = String.raw`
uniform sampler2D fnOther;
uniform float fnStrength;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 was = texelFetch(fnOther, at, 0).rgb;
  fnPixel = texelFetch(fnLight, at, 0);
  fnPixel.rgb = max(fnPixel.rgb, was * fnStrength * vec3(greaterThan(was, vec3(.1))));
}
`;
export const SHOWN = String.raw`
void main() { fnPixel = vec4(fnScreen(texelFetch(fnLight, ivec2(gl_FragCoord.xy), 0).rgb), 1.); }
`;
/** `outline`, `grading`, `vignette` and `grain`, in this order, on the colours of the screen. */
export const FINISHED = String.raw`
// Its colour, and how wide it is in pixels, or nothing.
uniform vec4 fnOutline;
uniform vec3 fnShift;
uniform float fnContrast, fnSaturation, fnDim, fnGrain;
uniform int fnTick;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 size = vec2(textureSize(fnLight, 0)), place = gl_FragCoord.xy / size;
  vec3 c = texelFetch(fnLight, at, 0).rgb;
  if (fnOutline.w > 0.) {
    vec2 o = fnOutline.w / size;
    float l[9];
    for (int k = 0; k < 9; k++) l[k] = fnLuma(textureLod(fnLight, place + o * vec2(k % 3 - 1, k / 3 - 1), 0.).rgb);
    vec2 slope = vec2(l[2] + 2. * l[5] + l[8] - l[0] - 2. * l[3] - l[6], l[0] + 2. * l[1] + l[2] - l[6] - 2. * l[7] - l[8]);
    c = mix(c, fnOutline.rgb, smoothstep(.15, .45, length(slope)));
  }
  c = (c + fnShift - .5) * fnContrast + .5;
  c = mix(vec3(fnLuma(c)), c, fnSaturation);
  c *= 1. - fnDim * smoothstep(.25, .85, length(place - .5) * 1.2);
  // From one pixel and one moment to the next, by whole numbers: the same grain on every graphics processor.
  c += (float(fnMixed(uint(at.x) ^ fnMixed(uint(at.y) ^ fnMixed(uint(fnTick)))) >> 8) / 16777216. - .5) * fnGrain;
  fnPixel = vec4(max(c, 0.), 1.);
}
`;
