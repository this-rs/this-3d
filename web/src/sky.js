// The skies of a scene v2 `environment`: a slope of colours, or the light of the sun scattered by the air (Preetham, Shirley
// and Smits, 1999) with a few clouds, as three/addons/objects/Sky.js draws it (MIT, the three.js authors). One law, written
// twice: here for a page and in crates/optics/src/air.rs for the ray tracer, so that both show the same sky, whatever the
// version of Three.
import {BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Vector3} from 'three';
import {toColor} from './scene-color.js';

// The cosine of the edge of the sun's disc, the slope of that edge, and the solid angle of the disc weighed by it.
const RIM = .9999566769464484, EDGE = 50000, DISC = 2 * Math.PI * (1 - RIM - .5 / EDGE);
// How much of the sky the clouds cover, and how thick they are.
const COVER = .4, DEEP = .4;

/** What the sky of a document says, its defaults filled in: `null` for none, and for one of a single colour. */
export function skyOf(sky) {
  if (!sky || sky.mode === 'color') return null;
  if (sky.mode !== 'procedural') {
    const horizon = toColor(sky.horizon ?? '#101827');
    return {day: false, zenith: toColor(sky.zenith ?? '#101827'), horizon, ground: sky.ground === undefined ? horizon.clone() : toColor(sky.ground)};
  }
  const sun = new Vector3().fromArray(sky.sunDirection ?? [0, .5, -1]).normalize(), strength = Math.max(.1, sky.sunIntensity ?? 1), hazy = .434 * .2 * (sky.turbidity ?? 2) * 10e-18 * .005;
  // Past the horizon the earth is in the way.
  const below = (1.6110731556870734 - Math.acos(Math.min(1, Math.max(-1, sun.y)))) / 1.5;
  return {day: true, sun, molecules: new Vector3(5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5).multiplyScalar(strength),
    haze: new Vector3(1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14).multiplyScalar(hazy), bright: 1000 * Math.max(0, 1 - Math.exp(-below))};
}

const SLOPE = `
uniform vec3 skyZenith, skyHorizon, skyGround;
vec3 skyLight(vec3 d, float disc) {
  float height = asin(clamp(d.y, -1., 1.)) * .6366197723675814;
  return height >= 0. ? mix(skyHorizon, skyZenith, pow(height, .6)) : mix(skyHorizon, skyGround, pow(-height, .4));
}`;
const DAY = `
uniform vec3 skySun, skyMolecules, skyHaze;
uniform float skyBright;
const vec3 SKY_NIGHT = vec3(0., .0003, .00075);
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
  float from = 1. - clamp(${COVER} + (region - .5) * .6, 0., 1.), far = smoothstep(0., .06, d.y), mask = smoothstep(from, from + .3, thick) * far;
  float day = smoothstep(-.08, .3, skySun.y), deep = max(0., thick - from), beer = exp(deep * -4.), powder = 1. - beer * beer;
  float shade = mix(.45, 1., clamp(beer * powder * 2.6, 0., 1.)), silver = clamp(.51 / pow(1.49 - along * 1.4, 1.5), 0., 3.), rim = mask * (1. - mask) * 4.;
  vec3 sunlit = skyBright * kept * .22 * .04, cloud = (glow * .04 + SKY_NIGHT + sunlit * shade + sunlit * silver * rim * .6) * max(day, .03);
  float share = (1. - exp(deep * ${DEEP} * -12.)) * far;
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
  vec3 light = (glow + .1 * kept) * .04 + SKY_NIGHT + min(skyBright * kept, 80.) * (760. * disc * clamp((along - ${RIM}) * ${EDGE}., 0., 1.));
  return d.y > 0. ? skyClouds(d, along, kept, glow, light) : light;
}`;

/** The law of a sky for a shader, `vec3 skyLight(vec3 way, float disc)`: that of a sky that `createSky` draws, with the uniforms of its material. */
export const skyGlsl = mesh => mesh.material.uniforms.skySun ? DAY : SLOPE;
/**
 * The sky behind everything: worked out at each pixel for the way one looks there, from wherever the camera is. Its `disc` is
 * whether the sun shows, and `cover` the alpha it leaves, zero for a picture that tells where nothing stands before it. It has
 * no size of its own: to another material than its own it is a point.
 */
export function createSky({day, ...said}, disc = 1) {
  const uniforms = Object.fromEntries(Object.entries(said).map(([name, value]) => ['sky' + name[0].toUpperCase() + name.slice(1), {value}])), geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(9), 3)).setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  const mesh = new Mesh(geometry, new ShaderMaterial({name: 'SceneSky', uniforms: {...uniforms, disc: {value: disc}, cover: {value: 1}}, depthWrite: false,
    vertexShader: `attribute vec2 corner; varying vec3 way;
      void main() {
        vec3 seen = isOrthographic ? vec3(0., 0., -1.) : vec3((corner.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (corner.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.);
        way = (vec4(seen, 0.) * viewMatrix).xyz; gl_Position = vec4(corner, 1., 1.);
      }`,
    fragmentShader: `varying vec3 way; uniform float disc, cover; ${day ? DAY : SLOPE}
      void main() { gl_FragColor = vec4(skyLight(normalize(way), disc), cover);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`}));
  // Last of what lets nothing through: where something stands before it, it is not worked out.
  mesh.name = 'sky'; mesh.frustumCulled = false; mesh.renderOrder = 1e6;
  return mesh;
}

const step = (from, to, value) => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t); }, clamp = value => Math.min(1, Math.max(0, value));
const f = Math.fround, part = value => f(value - Math.floor(value));
function corner(x, y) {
  let [a, b, c] = [part(f(f(x) * f(.1031))), part(f(f(y) * f(.1030))), part(f(f(x) * f(.0973)))];
  const sum = f(f(f(a * f(b + f(33.33))) + f(b * f(c + f(33.33)))) + f(c * f(a + f(33.33))));
  [a, b, c] = [f(a + sum), f(b + sum), f(c + sum)];
  return [part(f(f(a + b) * c)) * 2 - 1, part(f(f(a + c) * b)) * 2 - 1];
}
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, fade = v => v * v * v * (v * (v * 6 - 15) + 10), [u, v] = [fade(fx), fade(fy)];
  const at = (a, b) => { const [p, q] = corner(i + a, j + b); return p * (fx - a) + q * (fy - b); }, row = b => at(0, b) * (1 - u) + at(1, b) * u;
  return (row(0) * (1 - v) + row(1) * v) * 1.6;
}
/** The light that comes from a direction, a unit vector: linear red, green and blue. The same law as the dome's. */
export function skyLight(sky, [x, y, z], disc = 1) {
  if (!sky.day) {
    const height = Math.asin(Math.min(1, Math.max(-1, y))) * 2 / Math.PI, far = height >= 0 ? sky.zenith : sky.ground, share = height >= 0 ? height ** .6 : (-height) ** .4;
    return sky.horizon.clone().lerp(far, share).toArray();
  }
  const zenith = Math.acos(clamp(y)), through = 1 / (Math.cos(zenith) + .15 * (93.885 - zenith * 180 / Math.PI) ** -1.253), {sun, bright} = sky, along = x * sun.x + y * sun.y + z * sun.z;
  const turn = along * .5 + .5, byMolecules = 3 / (16 * Math.PI) * (1 + turn * turn), byHaze = .36 / (4 * Math.PI * (1.64 - 1.6 * along) ** 1.5), low = clamp((1 - sun.y) ** 5), night = [0, .0003, .00075];
  const over = y > 0 ? (() => {
    const at = [x, z].map(value => value / (y * .55) * .0002);
    let noisy = 0, loud = 1, p = at.map(value => value * 1000);
    for (let k = 0; k < 4; k++) { noisy += loud * noise(...p); loud *= .5; p = p.map(value => value * 2); }
    const thick = clamp(noisy * .7 + .5), from = 1 - clamp(COVER + noise(...at.map(value => value * 300)) * .37 * .6), far = step(0, .06, y), mask = step(from, from + .3, thick) * far, deep = Math.max(0, thick - from), beer = Math.exp(deep * -4);
    return {day: Math.max(.03, step(-.08, .3, sun.y)), shade: .45 + .55 * clamp(beer * (1 - beer * beer) * 2.6), rim: Math.min(3, .51 / (1.49 - along * 1.4) ** 1.5) * mask * (1 - mask) * 4 * .6, share: (1 - Math.exp(deep * DEEP * -12)) * far};
  })() : null;
  return ['x', 'y', 'z'].map((axis, c) => {
    const m = sky.molecules[axis], h = sky.haze[axis], kept = Math.exp(-(m * 8400 + h * 1250) * through), scattered = bright * (m * byMolecules + h * byHaze) / (m + h);
    const glow = (scattered * (1 - kept)) ** 1.5 * (1 - low + low * Math.sqrt(scattered * kept));
    const light = (glow + .1 * kept) * .04 + night[c] + Math.min(bright * kept, 80) * 760 * disc * clamp((along - RIM) * EDGE);
    if (!over) return light;
    const sunlit = bright * kept * .22 * .04, cloud = (glow * .04 + night[c] + sunlit * over.shade + sunlit * over.rim) * over.day, behind = light - .1 * kept * .04 * over.share, hazy = behind + (cloud - behind) * kept;
    return behind + (hazy - behind) * over.share;
  });
}
/** The sun of a sky as a lamp: the way to it, and what its disc sends to a surface that faces it. `null` where there is none. */
export function sunLamp(sky) {
  if (!sky?.day) return null;
  const toward = sky.sun.toArray(), [shown, hidden] = [1, 0].map(disc => skyLight(sky, toward, disc));
  return {toward, power: shown.map((value, k) => (value - hidden[k]) * DISC)};
}
