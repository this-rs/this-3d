// Validation of the atmosphere, post-processing and extra-light blocks of
// scene v2. Kept apart from scene-schema.js so material/node work merges cleanly.
// Every block is optional; an absent field keeps the historical behaviour.
const require = (ok, path, detail) => {if (!ok) throw new TypeError(path + ': ' + detail)};
const keys = s => new Set(s.split(' '));
const num = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vec = (v, size, min, max) => Array.isArray(v) && v.length === size && Array.from(v).every(n => num(n, min, max));
const isColor = v => (typeof v === 'string' && /^#?(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)) || vec(v, 3, 0, 1);
const record = (v, allowed, p) => {
  require(v !== null && typeof v === 'object' && !Array.isArray(v), p, 'expected object');
  for (const k of Object.keys(v)) require(allowed.has(k), p + '.' + k, 'unsupported field');
};
const field = (v, check, path) => {if (v !== undefined) require(check(v), path, 'invalid value')};
const range = (min, max) => v => num(v, min, max);

export const SKY_MODES = ['gradient', 'procedural', 'color'];
export const FOG_MODES = ['none', 'linear', 'exp', 'exp2', 'height'];
export const TONE_MAPPINGS = ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx'];
/** What each block may say. Both engines are compared on every one of them (examples/same-picture). */
export const ENVIRONMENT_FIELDS = Object.freeze({environment: 'sky fog exposure toneMapping environmentLighting', sky: 'mode zenith horizon ground sunDirection sunIntensity turbidity',
  fog: 'mode color near far density heightFalloff', environmentLighting: 'intensity source'});
export const POST_EFFECTS = ['ssao', 'dof', 'bloom', 'motionBlur', 'outline', 'grading', 'vignette', 'grain'];

export function validateEnvironment(env) {
  if (env === undefined) return;
  record(env, keys(ENVIRONMENT_FIELDS.environment), 'environment');
  field(env.exposure, range(0.1, 4), 'environment.exposure');
  field(env.toneMapping, v => TONE_MAPPINGS.includes(v), 'environment.toneMapping');
  const sky = env.sky;
  if (sky !== undefined) {
    record(sky, keys(ENVIRONMENT_FIELDS.sky), 'environment.sky');
    field(sky.mode, v => SKY_MODES.includes(v), 'environment.sky.mode');
    for (const k of ['zenith', 'horizon', 'ground']) field(sky[k], isColor, 'environment.sky.' + k);
    field(sky.sunDirection, v => vec(v, 3, -1000, 1000) && Math.hypot(...v) > 0, 'environment.sky.sunDirection');
    field(sky.sunIntensity, range(0, 100), 'environment.sky.sunIntensity');
    field(sky.turbidity, range(1, 20), 'environment.sky.turbidity');
    require(sky.turbidity === undefined || sky.mode === 'procedural', 'environment.sky.turbidity', 'requires procedural mode');
  }
  const fog = env.fog;
  if (fog !== undefined) {
    record(fog, keys(ENVIRONMENT_FIELDS.fog), 'environment.fog');
    field(fog.mode, v => FOG_MODES.includes(v), 'environment.fog.mode');
    field(fog.color, isColor, 'environment.fog.color');
    field(fog.near, range(0, 100000), 'environment.fog.near');
    field(fog.far, range(0.001, 100000), 'environment.fog.far');
    field(fog.density, range(0, 10), 'environment.fog.density');
    field(fog.heightFalloff, range(0, 10), 'environment.fog.heightFalloff');
    if ((fog.mode ?? 'none') === 'linear') {
      require((fog.far ?? 100) > (fog.near ?? 1), 'environment.fog', 'far must exceed near');
    }
    require(fog.near === undefined && fog.far === undefined || (fog.mode ?? 'none') === 'linear',
      'environment.fog', 'near/far require linear mode');
    require(fog.density === undefined || ['exp', 'exp2', 'height'].includes(fog.mode),
      'environment.fog.density', 'requires exp, exp2 or height mode');
    require(fog.heightFalloff === undefined || fog.mode === 'height',
      'environment.fog.heightFalloff', 'requires height mode');
  }
  const lighting = env.environmentLighting;
  if (lighting !== undefined) {
    record(lighting, keys(ENVIRONMENT_FIELDS.environmentLighting), 'environment.environmentLighting');
    field(lighting.intensity, range(0, 10), 'environment.environmentLighting.intensity');
    field(lighting.source, v => v === 'sky' || v === 'none', 'environment.environmentLighting.source');
    require(lighting.source !== 'sky' || sky !== undefined, 'environment.environmentLighting.source',
      'sky source requires environment.sky');
  }
}

const POST = {
  bloom: {strength: [0, 5], radius: [0, 1], threshold: [0, 1]},
  ssao: {radius: [0.01, 10], intensity: [0, 4], samples: [1, 64, true]},
  vignette: {strength: [0, 1]},
  grading: {saturation: [0, 3], contrast: [0, 3], brightness: [-1, 1], temperature: [-1, 1], tint: [-1, 1]},
  grain: {strength: [0, 1]},
  dof: {focus: [0.1, 1000], aperture: [0, 0.01], maxBlur: [0, 0.05]},
  motionBlur: {strength: [0, 1]},
};
/** What each finish may say. Both engines are compared on every one of them (examples/same-picture). */
export const POST_FIELDS = Object.freeze({...Object.fromEntries(Object.entries(POST).map(([name, spec]) => [name, Object.keys(spec).join(' ')])), outline: 'color width'});
export function validatePost(post) {
  if (post === undefined) return;
  record(post, keys(Object.keys(POST_FIELDS).join(' ')), 'post');
  for (const [name, spec] of Object.entries(POST)) {
    const block = post[name];
    if (block === undefined) continue;
    const p = 'post.' + name;
    record(block, keys(Object.keys(spec).join(' ')), p);
    for (const [k, [min, max, integer]] of Object.entries(spec)) {
      field(block[k], v => num(v, min, max) && (!integer || Number.isInteger(v)), p + '.' + k);
    }
  }
  if (post.outline !== undefined) {
    record(post.outline, keys(POST_FIELDS.outline), 'post.outline');
    field(post.outline.color, isColor, 'post.outline.color');
    field(post.outline.width, range(0.5, 8), 'post.outline.width');
  }
}

// Directional soft-shadow settings. cascades beyond 1 are accepted by the
// document; the Three host currently renders a single shadow map.
export const SHADOW_FIELDS = 'mapSize softness bias cascades caustics';
export function validateShadow(shadow, p = 'light.shadow') {
  record(shadow, keys(SHADOW_FIELDS), p);
  field(shadow.caustics, v => typeof v === 'boolean', p + '.caustics');
  field(shadow.mapSize, v => Number.isInteger(v) && v >= 256 && v <= 4096 && (v & (v - 1)) === 0, p + '.mapSize');
  field(shadow.softness, range(0, 16), p + '.softness');
  field(shadow.bias, range(-0.05, 0.05), p + '.bias');
  field(shadow.cascades, v => Number.isInteger(v) && v >= 1 && v <= 4, p + '.cascades');
}

export const LIGHT_KINDS_EXTRA = ['spot', 'hemisphere'];
// Extra light kinds. Returns true when the light was handled here.
export function validateExtraLight(l) {
  if (l.kind === 'spot') {
    require(vec(l.direction, 3, -1000, 1000) && Math.hypot(...l.direction) > 0, 'light.direction', 'expected nonzero direction');
    field(l.position, v => vec(v, 3, -1000, 1000), 'light.position');
    field(l.angle, range(1, 90), 'light.angle');
    field(l.penumbra, range(0, 1), 'light.penumbra');
    field(l.distance, range(0, 10000), 'light.distance');
    field(l.decay, range(0, 4), 'light.decay');
    return true;
  }
  if (l.kind === 'hemisphere') {
    field(l.skyColor, isColor, 'light.skyColor');
    field(l.groundColor, isColor, 'light.groundColor');
    return true;
  }
  return false;
}
