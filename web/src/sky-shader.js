// The skies of a scene v2 `environment` for a shader: `vec3 skyLight(vec3 way, float disc)` is the light that comes that way, a
// unit vector, with the disc of the sun or without. `sky.js` says what they are, and hands them their uniforms;
// crates/optics/src/gpu.rs reads this file too.
export const SLOPE = String.raw`
uniform vec3 skyZenith, skyHorizon, skyGround;
vec3 skyLight(vec3 d, float disc) {
  float height = asin(clamp(d.y, -1., 1.)) * .6366197723675814;
  return height >= 0. ? mix(skyHorizon, skyZenith, pow(height, .6)) : mix(skyHorizon, skyGround, pow(-height, .4));
}`;
export const DAY = String.raw`
uniform vec3 skySun, skyMolecules, skyHaze;
uniform float skyBright;
const vec3 SKY_NIGHT = vec3(0., .0003, .00075);
// How much of the sky the clouds cover, and how thick they are; the cosine of the edge of the disc of the sun, and the slope of that edge.
const float SKY_COVER = .4, SKY_DEEP = .4, SKY_RIM = .9999566769464484, SKY_EDGE = 50000.;
// The slope of the noise at a corner of its lattice, without a sine: every graphics processor has the same clouds.
vec2 skyCorner(vec2 i) {
  vec3 p = fract(i.xyx * vec3(.1031, .1030, .0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy) * 2. - 1.;
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(skyCorner(i), f), b = dot(skyCorner(i + vec2(1., 0.)), f - vec2(1., 0.));
  float c = dot(skyCorner(i + vec2(0., 1.)), f - vec2(0., 1.)), e = dot(skyCorner(i + vec2(1.)), f - vec2(1.));
  return mix(mix(a, b, u.x), mix(c, e, u.x), u.y) * 1.6;
}
vec3 skyClouds(vec3 d, float along, vec3 kept, vec3 glow, vec3 behind) {
  // Where the ray meets them, on a plane overhead.
  vec2 at = d.xz / (d.y * .55) * .0002, p = at * 1000.;
  float noisy = 0., loud = 1.;
  for (int k = 0; k < 4; k++) { noisy += loud * skyNoise(p); loud *= .5; p *= 2.; }
  float thick = clamp(noisy * .7 + .5, 0., 1.), region = skyNoise(at * 300.) * .37 + .5;
  float from = 1. - clamp(SKY_COVER + (region - .5) * .6, 0., 1.), far = smoothstep(0., .06, d.y), mask = smoothstep(from, from + .3, thick) * far;
  float day = smoothstep(-.08, .3, skySun.y), deep = max(0., thick - from), beer = exp(deep * -4.), powder = 1. - beer * beer;
  float shade = mix(.45, 1., clamp(beer * powder * 2.6, 0., 1.)), silver = clamp(.51 / pow(1.49 - along * 1.4, 1.5), 0., 3.), rim = mask * (1. - mask) * 4.;
  vec3 sunlit = skyBright * kept * .22 * .04, cloud = (glow * .04 + SKY_NIGHT + sunlit * shade + sunlit * silver * rim * .6) * max(day, .03);
  float share = (1. - exp(deep * SKY_DEEP * -12.)) * far;
  behind -= .1 * kept * .04 * share;
  // Those that are far dissolve in the haze.
  return mix(behind, mix(behind, cloud, kept), share);
}
vec3 skyLight(vec3 d, float disc) {
  // The way through the air: longer towards the horizon.
  float zenith = acos(clamp(d.y, 0., 1.)), through = 1. / (cos(zenith) + .15 * pow(93.885 - degrees(zenith), -1.253)), along = dot(d, skySun);
  vec3 kept = exp(-(skyMolecules * 8400. * through + skyHaze * 1250. * through));
  float turn = along * .5 + .5, byMolecules = .05968310365946075 * (1. + turn * turn), byHaze = .07957747154594767 * .36 * pow(1.64 - 1.6 * along, -1.5);
  vec3 scattered = skyBright * (skyMolecules * byMolecules + skyHaze * byHaze) / (skyMolecules + skyHaze);
  vec3 glow = pow(scattered * (1. - kept), vec3(1.5)) * mix(vec3(1.), sqrt(scattered * kept), clamp(pow(1. - skySun.y, 5.), 0., 1.));
  vec3 light = (glow + .1 * kept) * .04 + SKY_NIGHT + min(skyBright * kept, 80.) * (760. * disc * clamp((along - SKY_RIM) * SKY_EDGE, 0., 1.));
  return d.y > 0. ? skyClouds(d, along, kept, glow, light) : light;
}`;
