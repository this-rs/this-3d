import {localAirGLSL} from './daylight.js';
import {seaLightingGLSL} from './water-optics.js';
import {surfGLSL,surfDriftGLSL} from './surf.js';
import {waveFilterGLSL,windOptics,seaNoiseGLSL,oceanDetailGLSL} from './wind-waves.js';
import {whitewaterGLSL} from './whitewater.js';

// What the effects of a document are, for a shader: the marks of particles, decals and signs, water, mist and rims. One law, for
// a page that draws them with Three (`scene-effects.js`), for the rays that go through them (`rays-shader.js`), and for Rust,
// that works the same out with a processor (crates/optics/src/layers.rs).
//
// An effect is light, and the share of what is behind that it hides, or that it adds: four numbers here. Nothing lights it, it
// shades nothing, and no fog is over it. What is nearer is over what is further, and mist is over what stands in it by as much of
// it as there is before that.
export const EFFECTS = String.raw`
uint fxMixed(uint h) { h = (h ^ (h >> 16)) * 0x7feb352du; h = (h ^ (h >> 15)) * 0x846ca68bu; return h ^ (h >> 16); }
// From zero to one by steps of a 255th, again every 256 each way: by whole numbers, the same on every graphics processor.
#ifdef FX_LATTICE
  // Those numbers in a picture: a graphics processor goes from one to the next by itself.
  uniform sampler2D fxLattice;
  float fxNoise(vec2 p) { vec2 low = floor(p), f = p - low; return textureLod(fxLattice, (mod(low, 256.) + .5 + f * f * (3. - 2. * f)) / 256., 0.).r; }
#else
  float fxAt(ivec2 i) { return float(fxMixed(uint(i.x & 255) ^ fxMixed(uint(i.y & 255))) >> 24) / 255.; }
  float fxNoise(vec2 p) {
    vec2 low = floor(p), f = p - low;
    ivec2 i = ivec2(low);
    f *= f * (3. - 2. * f);
    return mix(mix(fxAt(i), fxAt(i + ivec2(1, 0)), f.x), mix(fxAt(i + ivec2(0, 1)), fxAt(i + 1), f.x), f.y);
  }
#endif
float fxCloud(vec2 p) {
  float sum = 0., share = .5;
  for (int k = 0; k < 4; k++) { sum += share * fxNoise(p); p *= 2.03; share *= .5; }
  return sum;
}
// A colour of the screen as light.
vec3 fxLight(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
// How much of a mark there is at a place of its square, from -1 to 1 both ways: a disc, a star, smoke, a ring, a cross, an
// arrow, a splash, or a soft spot.
float fxMark(int kind, vec2 q, float seed) {
  float r = length(q);
  if (kind == 0) return 1. - smoothstep(.85, 1., r);
  if (kind == 1) { float c = r > 0. ? cos(atan(q.y, q.x) * 2.5) : 1., far = .35 + .65 * c * c; return 1. - smoothstep(far * .9, far, r); }
  if (kind == 2) return (1. - smoothstep(.2, 1., r + .9 * (fxCloud(q * 2.5 + seed * 7.) - .5))) * (1. - smoothstep(.6, 1., r));
  if (kind == 3) return smoothstep(.55, .7, r) * (1. - smoothstep(.85, 1., r));
  if (kind == 4) { vec2 arm = 1. - smoothstep(vec2(.18), vec2(.252), abs(q)); return r <= 1. ? max(arm.x, arm.y) : 0.; }
  if (kind == 5) return abs(q.x) <= (.9 - q.y) * .5 && q.y >= -.1 && q.y <= .9 || abs(q.x) <= .14 && q.y >= -.9 && q.y <= 0. ? 1. : 0.;
  if (kind == 6) return 1. - smoothstep(.55, .95, r + .5 * (fxCloud(q * 3. + seed * 13.) - .5));
  float left = 1. - smoothstep(0., 1., r);
  return left * sqrt(left);
}
struct FxSea { vec3 color, deep, sky, horizon; float depth, opacity, foam, tall, time; };
#ifdef FX_WATER_LIGHT
  // Optional moving light in the Three water passes. The host already
  // includes phase, atmospheric transmission and eclipse coverage.
  #ifdef NADIR_DAY
    ${localAirGLSL}
    ${seaLightingGLSL}
    uniform vec2 uBedOverrides;
    uniform float moonTransmission;
  #endif
  uniform vec3 uWaterDirection;
  uniform vec4 uWaterLight; // direct RGB, diffuse gain (-1 for authored water)
  uniform vec3 uWaterPatch;
  uniform sampler2D uWaterWake;
  uniform vec4 uWaterFlow;
  uniform vec4 uWaterWind; // wind axis, dominant k in rad/m, clock rate
  uniform sampler2D uWaterEnvironment;
  uniform bool uWaterHasEnvironment;
  uniform vec2 uWaterOverrides;
  varying vec3 vWaterField, vWaterWind, vPastSea;
  varying vec2 vSeaOrbit;
  #ifdef NADIR_SEA
    #define field surfWind
    uniform sampler2D surfWind;
    ${surfGLSL}
    ${waveFilterGLSL}
    ${windOptics}
    ${seaNoiseGLSL}
  #else
    float seaNoise(vec2 p) { return fxNoise(p); }
  #endif
  ${whitewaterGLSL}
  #ifdef NADIR_SEA
    ${oceanDetailGLSL}
    ${surfDriftGLSL}
    #undef field
  #endif

  vec3 fxWaterSky(FxSea s, vec3 ray) {
    float rise = clamp(ray.y, 0., 1.);
    vec3 gradient = mix(s.horizon, s.sky, rise);
    if (!uWaterHasEnvironment || all(equal(uWaterOverrides, vec2(1.)))) return gradient;
    // Sample the same upper hemisphere as the direct eye. Explicit
    // horizon and zenith colours replace their own end of the gradient.
    float azimuth = dot(ray.xz, ray.xz) > 1e-10 ? atan(ray.x, -ray.z) : 0.;
    vec2 uv = vec2(azimuth / 6.28318530718 + .5, asin(rise) / 1.57079632679);
    vec3 env = textureLod(uWaterEnvironment, uv, 0.).rgb;
    if (uWaterOverrides.x > 0.) return mix(env, s.sky, rise);
    if (uWaterOverrides.y > 0.) return mix(s.horizon, env, rise);
    return env;
  }

  // Fine optical slopes below the scale of the authored mesh. These
  // gravity-capillary packets travel with its phase convention. Suppress
  // a component only when its own projected frequency reaches Nyquist.
  vec2 fxShortWaves(vec2 p, mat2 pixel, float time, vec4 k, vec4 angle, vec4 phase) {
    vec4 x = cos(angle), z = sin(angle);
    vec4 tension = .000073 * k * k;
    vec4 travel = time * sqrt(k * (9.81 + tension));
    vec4 carrier = k * (x * p.x + z * p.y);
    // d(omega)/dk divided by phase speed, including surface tension.
    vec4 group = .5 + tension / (9.81 + tension);
    vec4 u = .024 * (carrier + group * travel) + .043 * k * (x * p.y - z * p.x);
    vec4 r = 2. * fract(u + phase) - 1., v = 2. * abs(r) - 1.;
    vec4 turn = 9.6 * sign(r) * (1. - v * v);
    vec4 gx = x + turn * (.024 * x - .043 * z);
    vec4 gz = z + turn * (.024 * z + .043 * x);
    vec4 dx = abs(gx * pixel[0].x + gz * pixel[0].y);
    vec4 dz = abs(gx * pixel[1].x + gz * pixel[1].y);
    vec4 gain = 1. - smoothstep(.44, 3.14159265, k * max(dx, dz));
    vec4 slope = -gain * cos(carrier + phase + travel + 1.6 * v * (1.5 - .5 * v * v));
    return vec2(dot(slope, gx), dot(slope, gz));
  }

  vec4 fxLitSea(FxSea s, vec3 normal, vec3 view, float high) {
    vec2 p = vWaterField.xy;
    mat2 pixel = mat2(dFdx(p), dFdy(p));
    float span = max(length(pixel[0]), length(pixel[1]));
    #ifdef NADIR_SEA
    vec3 past; vec2 orbit; vec4 bed; float loss;
    vec4 waves = surfWave(p, span, past, orbit, bed, loss);
    float exposed = smoothstep(.78, 1.68, oceanParams.w);
    float wind = oceanParams.w;
    float depth = min(s.depth, max(.05, bed.x));
    vec4 wake = vec4(0.);
    if (uWaterPatch.z > 0.) {
      vec2 uv = (p - uWaterPatch.xy) * uWaterPatch.z;
      if (max(abs(uv.x),abs(uv.y)) < .5)
        wake = textureLod(uWaterWake, uv + .5, 0.) * (1. - smoothstep(.055, .23, span));
    }
    vec2 eddy; float roller;
    surfDrift(p,waves,past,orbit,bed,loss,uWaterFlow.zw,eddy,roller);
    float crest; vec2 air;
    vec2 tilt = oceanDetail(p,pixel,span,waves,past,orbit,exposed,wake,eddy,roller,air,crest);
    float gust = seaNoise(p*.21+.13*seconds);
    vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
    normal = normalize(vec3(waves.x,1.,waves.y));
    float pressure = waves.w;
    float foamGain = max(s.foam, .92*roller);
    #else
    float depth = s.depth, pressure = vWaterField.z, foamGain = s.foam;
    float time = s.time * uWaterWind.w;
    float steepness = uWaterWind.z * s.tall;
    // A long low swell still carries capillary waves. Rest water
    // (zero height) alone remains a mirror.
    float wind = sqrt(steepness / (steepness + .034)) * (.68 + .68 * smoothstep(.06, .2, steepness));
    float exposed = smoothstep(.048, .146, steepness) * smoothstep(.13, .78, s.foam);
    vec2 parcel = vSeaOrbit - p;
    vec3 chop = exposed > 0. ? seaChop(parcel, span, time) * exposed : vec3(0.);
    vec3 across = normalize(cross(vWaterWind, normal));
    vec2 tilt = -vec2(dot(normal, vWaterWind), dot(normal, across));
    vec2 air = seaFoam(parcel, span, time, uWaterWind.z,
      vec4(vWaterField.z + .62 * chop.z, vPastSea), tilt + chop.xy);
    // A stroke excites shorter waves than the authored triangles
    // resolve. The contact solve contributes optical slopes and bubbles
    // without changing the triangle that carries the body.
    vec4 wake = vec4(0.);
    if (uWaterPatch.z > 0.) {
      vec2 axis = uWaterWind.xy;
      vec2 local = mat2(axis, vec2(-axis.y, axis.x)) * p + uWaterFlow.xy;
      vec2 uv = (local - uWaterPatch.xy) * uWaterPatch.z;
      if (max(abs(uv.x), abs(uv.y)) < .5) {
        wake = textureLod(uWaterWake, uv + .5, 0.) * (1. - smoothstep(.055, .23, span));
        wake.xy = vec2(dot(wake.xy, axis), dot(wake.xy, vec2(-axis.y, axis.x)));
      }
    }
    float crest = max(air.y, wake.a);
    float gust = fxNoise(p * vec2(.13, .22) + vec2(.57, .08) * time);
    vec2 slope = .026 * fxShortWaves(p, pixel, time, vec4(3.79, 5.37, 7.12, 9.83),
      vec4(.32, -.71, .18, .92), vec4(.84, 2.71, 4.36, 1.43));
    slope += .021 * fxShortWaves(p, pixel, time, vec4(13.45, 17.68, 23.79, 34.93),
      vec4(-.18, .53, -1.02, .08), vec4(4.09, 2.5, 1.31, .49));
    slope += .014 * fxShortWaves(p, pixel, time, vec4(55.8, 77.3, 125.58, 237.11),
      vec4(.74, -.79, -.35, 1.25), vec4(3.61, .57, 2.04, 5.3));
    slope *= wind * (.54 + .87 * gust + .47 * crest);
    // The projected short-wave tail and film share the same cutoff.
    // The surface averages back to continuous coverage in the distance.
    air.x *= clamp(1. + 4.1 * slope.x + 3.2 * slope.y, .04, 1.24);
    slope += wake.xy - chop.xy;
    vec3 n = normalize(normal + cross(normal, across) * slope.x + across * slope.y);
    #endif
    float nv = clamp(dot(n, view), 0., 1.);
    // Unpolarised air-to-water Fresnel, also giving the refracted
    // angle for Beer-Lambert attenuation along the submerged path.
    float ct = sqrt(1. - (1. - nv * nv) / 1.777);
    float rs = (nv - 1.333 * ct) / (nv + 1.333 * ct);
    float rp = (1.333 * nv - ct) / (1.333 * nv + ct);
    float f = .5 * (rs * rs + rp * rp);
    vec3 through = exp(-(1. - s.deep) * vec3(.43, .23, .17) * (depth / ct));
    #ifdef NADIR_DAY
    // Keep the author's palette when present. Unpainted game water
    // sees the explorer's silt and spectrum through the same two paths.
    vec3 fill=dayFill(sun.y);
    vec3 bottom=seaBottom(mix(seaSilt,s.color,uBedOverrides.x),depth);
    vec3 body=seaReturn(bottom,mix(seaAbyss,s.deep,uBedOverrides.y),depth,nv)*fill;
    #else
    vec3 fill=vec3(uWaterLight.w);
    vec3 body = mix(s.deep, s.color, through) * fill;
    #endif
    float entry = dot(normal, uWaterDirection);
    float face = clamp(.65 + 2.7 * pressure + 1.6 * (entry - uWaterDirection.y), .19, 1.46);
    body *= mix(1., face, exposed);
    float rim = smoothstep(.01, .29, pressure);
    float transmitted = .37 + .63 * max(0., dot(-view.xz, uWaterDirection.xz));
    body += fill * (vec3(.008,.102,.107) * rim * transmitted * exposed
            + vec3(.038,.148,.143) * air.y * foamGain);
    vec3 ray = reflect(-view, n);
    #ifdef NADIR_DAY
    ray.y=max(ray.y,.35*view.y);
    ray=normalize(ray);
    vec3 light=mix(body,fxWaterSky(s,ray),f);
    light+=dayBeam*solarGlint(n,-view,ray,sun,nv,crest,air.x);
    if(moonlight>0. && moonDirection.y>0.){
      float slope=lunarSlope(wind,span,crest);
      light+=dayLunarTint()*(moonlight*moonTransmission*waterGlint(n,-view,moonDirection,nv,slope));
    }
    #else
    float rough = .009 + wind * (.039 + .064 * smoothstep(.02, .75, span)) + .024 * crest;
    vec3 light = mix(body, fxWaterSky(s, ray), f)
      + uWaterLight.rgb * gameGlint(n, view, uWaterDirection, nv, rough);
    #endif
    float opacity = mix(s.opacity * (1. - .6 * through.g), 1., f);
    if (air.x * foamGain + wake.a > 0.) {
      float foam = min(1., foamGain * air.x + wake.a * (.45 + .42 * gust));
      #ifdef NADIR_DAY
      vec3 white=vec3(.69,.78,.79)*crestLight(n,vec3(1.,1.,0.));
      white*=mix(.34,.72,smoothstep(.19,1.26,face));
      foam=min(.91,foam);
      #else
      vec3 white = vec3(.68, .78, .81) * (uWaterLight.w + .043 * uWaterLight.rgb * max(0., dot(n, uWaterDirection)));
      white *= mix(.48, .93, smoothstep(.19, 1.26, face));
      #endif
      light = mix(light, white, foam);
      opacity = mix(opacity, 1., foam);
    }
    return vec4(light, clamp(opacity, 0., 1.));
  }
#endif
// A place of the water, 'high' over its level: 'n' is up from it and 'v' the way to the eye.
vec4 fxSea(FxSea s, vec3 n, vec3 v, vec3 place, float high) {
  #ifdef FX_WATER_LIGHT
    if (uWaterLight.w >= 0.) {
      vec4 lit=fxLitSea(s,n,v,high);
      #ifdef NADIR_DAY
      lit.rgb=localAir(lit.rgb,-v,length(cameraPosition-place));
      #endif
      return lit;
    }
  #endif
  float c = clamp(dot(n, v), .02, 1.), slant = 1. - c, f = .02 + .98 * slant * slant * slant * slant * slant;
  // Each colour fades towards that of the deep, the more the longer the way down is.
  vec3 left = exp((s.deep - 1.) * (s.depth / c * .35)), sky = mix(s.horizon, s.sky, clamp(reflect(-v, n).y, 0., 1.));
  float crest = smoothstep(.55, 1., high / max(s.tall, 1e-4) * .5 + .5), foam = s.foam * crest * smoothstep(.35, .7, fxCloud(place.xz * 3. + s.time * .2));
  vec3 body = mix(s.deep, s.color, left), white = vec3(foam);
  return vec4(mix(body, sky, f) + white, clamp(mix(s.opacity * (1. - .6 * left.g), 1., f) + foam, 0., 1.));
}
struct FxMist { vec3 half_, light; float dense, noise, shafts, seed, time; };
// The way of a ray through a box of mist, one at a time: what of it is in the box is cut in 24. Where the first of them starts,
// how long each is, and how thick those before each are together, each told by its middle.
float fxNear, fxPart, fxBefore[25];
// The ray is told in the frame of the box, 'along' of length one, and goes from one end of 'whole' to the other; what is further
// than 'until' is not asked for.
void fxEnter(FxMist m, vec3 from, vec3 along, vec2 whole, float until) {
  vec3 by = 1. / mix(along, vec3(1e-20), vec3(equal(along, vec3(0.)))), a = (-m.half_ - from) * by, b = (m.half_ - from) * by, low = min(a, b), high = max(a, b);
  float far = min(min(high.x, high.y), min(high.z, whole.y)), facing = max(-dot(along, m.light), 0.);
  fxNear = max(max(low.x, low.y), max(low.z, whole.x)); fxPart = max(far - fxNear, 0.) / 24.;
  vec3 across = cross(m.light, vec3(0., 0., 1.)), over = cross(m.light, vec3(1., 0., 0.));
  fxBefore[0] = 0.;
  for (int k = 0; k < 24; k++) {
    float start = fxNear + float(k) * fxPart, thick = 0.;
    if (fxPart > 0. && start < until) {
      vec3 p = from + along * (start + .5 * fxPart);
      thick = m.dense;
      if (m.noise > 0.) thick *= max(1. + m.noise * (fxCloud(p.xz * .8 + p.y * .3 + m.seed + m.time * .05) * 2. - 1.), 0.);
      if (m.shafts > 0.) thick *= 1. + m.shafts * 3. * facing * facing * facing * fxNoise(vec2(dot(p, across), dot(p, over)) * 2.5);
    }
    fxBefore[k + 1] = fxBefore[k] + thick;
  }
}
float fxUntil(float place) { float at = clamp((place - fxNear) / fxPart, 0., 24.); int k = min(int(at), 23); return mix(fxBefore[k], fxBefore[k + 1], at - float(k)) * fxPart; }
// The share that it hides on a piece of that ray.
float fxHides(vec2 piece) { return fxPart > 0. ? 1. - exp(fxUntil(piece.x) - fxUntil(piece.y)) : 0.; }
// The rim of something, by the cosine that it is seen under: what it adds.
vec4 fxRim(vec3 color, float strength, float power, float cosine) { float f = pow(1. - min(abs(cosine), 1.), power) * strength; return vec4(color * f, min(f, 1.)); }
`;
/** The marks, by the number that the shader knows them by. */
export const MARKS = {disc: 0, star: 1, smoke: 2, ring: 3, cross: 4, arrow: 5, splat: 6, soft: 7};
/** What is fainter than this is not there. */
export const FAINT = .003;
/** The numbers of the noise as the picture that `FX_LATTICE` reads, a byte each: 256 rows of 256. */
export function lattice() {
  const bytes = new Uint8Array(65536), mixed = h => { h = Math.imul(h ^ h >>> 16, 0x7feb352d); h = Math.imul(h ^ h >>> 15, 0x846ca68b); return (h ^ h >>> 16) >>> 0; };
  for (let y = 0; y < 256; y++) for (let x = 0, row = mixed(y); x < 256; x++) bytes[256 * y + x] = mixed(x ^ row) >>> 24;
  return bytes;
}
