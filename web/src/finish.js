// The finishes of a document, `post`, as passes over its picture (`finish-shader.js`): which ones, in which order, over how many
// pixels, and what each is told. It draws nothing: `scene-post.js` runs them with Three, `optics-gpu.js` without. A host in Rust
// has the same list (crates/optics/src/gpu.rs), and the tracer works it out by itself (crates/optics/src/finish.rs).
import {Color} from 'three';
import {BRIGHT, EYE, FINISHED, FOCUSED, GLOWS, HEAD, OCCLUDED, SCREEN, SHADED, SHOWN, SPREAD, TRAILED} from './finish-shader.js';
import {POST_EFFECTS} from './scene-environment-schema.js';

/** The effects that a document turns on, in the order they are drawn. A block that is present (even `{}`) enables its effect. */
export const postPlan = post => post ? POST_EFFECTS.filter(name => post[name] !== undefined) : [];
/** Whether any of them has to know how far things are. */
export const needsDepth = post => post?.ssao !== undefined || post?.dof !== undefined;

/** The fragment shader of each pass, but for the line that says its version (`300 es`). */
export const FINISH_PROGRAMS = {occluded: HEAD + EYE + OCCLUDED, shaded: HEAD + EYE + SHADED, focused: HEAD + EYE + FOCUSED, bright: HEAD + BRIGHT, spread: HEAD + SPREAD, glows: HEAD + GLOWS, trailed: HEAD + TRAILED, shown: HEAD + SCREEN + SHOWN, finished: HEAD + FINISHED};
/** How many texels each of the five glows is spread by on a side. */
const REACH = [6, 10, 14, 18, 22];
/** The curves of tones, by the number that the shaders know them by. */
export const TONES = ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx'];
/** Which of its moments a grain is seen at: it changes 240 times a second, and comes back after one. */
export const tickOf = seconds => Math.floor((seconds % 1 + 1) % 1 * 240 + 1e-6);

/**
 * Each pass: its `program`; what it `reads`, a texture of `light`, of `deep` or of an earlier pass by the name of its sampler;
 * what it is `told`, each uniform by its name, and `i` for whole numbers; and where it `writes`, `size` pixels of light, or on
 * the canvas. `width` and `height` are those of the picture, `eye` says how far the nearest and the furthest are that show, how
 * many metres a pixel is at one metre, or anywhere where rays are level, and whether they are. What is called `trail` is kept
 * from a picture to the next, and `was` is that of the one before.
 */
export function finishSteps(post, {width, height, eye, tone = 'none', exposure = 1, seconds = 0}) {
  const plan = postPlan(post), has = name => plan.includes(name), steps = [], whole = [width, height];
  let light = 'light';
  const add = (program, {to = program, size = whole, reads = {}, told = []} = {}) => { steps.push({program, reads: {fnLight: light, ...reads}, told, writes: to, size}); return to; };
  const deep = {fnDeep: 'deep'}, seen = ['fnEye', eye];
  if (has('ssao')) {
    const {radius = .25, intensity = 1, samples = 16} = post.ssao;
    const share = add('occluded', {reads: deep, told: [seen, ['fnRadius', radius], ['fnSamples', samples, 'i']]});
    light = add('shaded', {reads: {...deep, fnOther: share}, told: [seen, ['fnRadius', radius], ['fnStrength', intensity]]});
  }
  if (has('dof')) {
    const {focus = 10, aperture = .0002, maxBlur = .01} = post.dof;
    light = add('focused', {reads: deep, told: [seen, ['fnFocus', [focus, aperture, maxBlur]]]});
  }
  if (has('bloom')) {
    const {strength = .6, radius = .4, threshold = .85} = post.bloom, picture = light, spreads = {};
    let size = whole.map(side => Math.max(1, Math.round(side / 2)));
    light = add('bright', {size, told: [['fnSize', size], ['fnFrom', threshold]]});
    REACH.forEach((reach, k) => {
      for (const [way, step] of [['across', [1 / size[0], 0]], ['up', [0, 1 / size[1]]]]) light = add('spread', {to: way + k, size, told: [['fnSize', size], ['fnStep', step], ['fnReach', reach, 'i']]});
      spreads['fnSpread' + k] = light;
      size = size.map(side => Math.max(1, Math.round(side / 2)));
    });
    light = picture;
    light = add('glows', {reads: spreads, told: [['fnStrength', strength], ['fnRadius', radius]]});
  }
  if (has('motionBlur')) light = add('trailed', {to: 'trail', reads: {fnOther: 'was'}, told: [['fnStrength', Math.min(.98, (post.motionBlur.strength ?? .5) * .9)]]});
  const last = ['outline', 'grading', 'vignette', 'grain'].some(has);
  light = add('shown', {to: last ? 'shown' : null, told: [['fnTone', TONES.indexOf(tone), 'i'], ['fnExposure', exposure]]});
  if (last) {
    const {saturation = 1, contrast = 1, brightness = 0, temperature = 0, tint = 0} = post.grading ?? {}, {color = '000000', width: wide = 1} = post.outline ?? {};
    // A colour of the screen, as it was given.
    const drawn = (Array.isArray(color) ? color : new Color(color.startsWith('#') ? color : '#' + color).toArray()).map(v => v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
    add('finished', {to: null, told: [['fnOutline', [...drawn, has('outline') ? wide : 0]], ['fnShift', [temperature * .1 + brightness, tint * .05 + brightness, brightness - temperature * .1]], ['fnContrast', contrast], ['fnSaturation', saturation],
      ['fnDim', has('vignette') ? post.vignette.strength ?? .4 : 0], ['fnGrain', has('grain') ? post.grain.strength ?? .08 : 0], ['fnTick', tickOf(seconds), 'i']]});
  }
  return steps;
}
