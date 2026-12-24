// What a scene may add around its surfaces: tone, fog, sky, light from the
// sky, and each pass after the picture. One small scene per capability, and
// what it must do to the picture, worked out by hand where there is a formula.
// Colours handed to a formula are linear; what it gives is a display byte.
import {effectCases, linearToSrgb} from './lit.mjs';
import {matter} from './law.mjs';

const encode = rgb => rgb.map(linearToSrgb), clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const dim = ([x, y]) => 1 - .8 * smooth(.25, .85, Math.hypot(x - .5, y - .5) * 1.2);
const smooth = (low, high, x) => { const t = clamp((x - low) / (high - low)); return t * t * (3 - 2 * t); }, luma = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
const mix = (a, b, t) => a.map((value, k) => value + (b[k] - value) * t);
const NIGHT = [16, 24, 39], DARK = [.005182, .009134, .020289]; // the background of a scene that asks for none, #101827, and its light
const HAZE = [.25, .4, .6], SKY = [.1, .2, .5], LOW = [.7, .6, .4], GLOW = [.6, .6, .6];
const times = (matrix, v) => matrix.map(row => row.reduce((sum, value, k) => sum + value * v[k], 0));

const reinhard = rgb => encode(rgb.map(value => 3 * value / (1 + 3 * value)));
// S. Hill's fit of the reference transform, for a screen seen in a lit room.
function aces(rgb) {
  const seen = times([[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]], rgb.map(value => 2 * value));
  return encode(times([[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]], seen.map(v => (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .432951) + .238081))));
}
// Khronos PBR neutral: colours as they are up to .76, then drawn in towards white.
function neutral(rgb) {
  const lit = rgb.map(value => 3 * value), least = Math.min(...lit), offset = least < .08 ? least - 6.25 * least * least : .04, body = lit.map(value => value - offset), peak = Math.max(...body);
  if (peak < .76) return encode(body);
  const next = 1 - .0576 / (peak + .24 - .76), away = 1 - 1 / (.15 * (peak - next) + 1);
  return encode(mix(body.map(value => value * next / peak), [next, next, next], away));
}

/**
 * `drawn(pixel)` is the display colour of a surface where `pixel` has the
 * linear colour of the plain scene, its depth, its place in the picture (0 to
 * 1, from the bottom left), its material and the angle it is seen under;
 * `empty(pixel)` that of the background, from the direction one looks in.
 */
export function finishes() {
  const {base} = effectCases();
  const scene = extra => ({...structuredClone(base), ...extra});
  return [
    // What is empty goes through the exposure and the tones as what is not.
    {name: 'exposure', scene: scene({environment: {toneMapping: 'linear', exposure: 2}}), drawn: ({linear}) => encode(linear.map(value => 2 * value)), empty: () => encode(DARK.map(value => 2 * value))},
    {name: 'reinhard', scene: scene({environment: {toneMapping: 'reinhard', exposure: 3}}), drawn: ({linear}) => reinhard(linear), empty: () => reinhard(DARK)},
    {name: 'aces', scene: scene({environment: {toneMapping: 'aces', exposure: 1.2}}), drawn: ({linear}) => aces(linear), empty: () => aces(DARK)},
    {name: 'neutral', scene: scene({environment: {toneMapping: 'neutral', exposure: 3}}), drawn: ({linear}) => neutral(linear), empty: () => neutral(DARK)},
    // Fog is light: it is mixed before the transfer of the screen, whether a pass comes after it or not. It leaves what is empty.
    {name: 'fog', scene: scene({environment: {fog: {mode: 'linear', color: HAZE, near: 3, far: 9}}}), drawn: ({linear, depth}) => encode(mix(linear, HAZE, smooth(3, 9, depth))), empty: () => NIGHT},
    {name: 'fog-dense', scene: scene({environment: {fog: {mode: 'exp2', color: HAZE, density: .14}}}), drawn: ({linear, depth}) => encode(mix(linear, HAZE, 1 - Math.exp(-((.14 * depth) ** 2)))), empty: () => NIGHT},
    {name: 'fog-as-light', scene: scene({environment: {fog: {mode: 'linear', color: HAZE, near: 3, far: 9}}, post: {vignette: {strength: 0}}}), drawn: ({linear, depth}) => encode(mix(linear, HAZE, smooth(3, 9, depth))), empty: () => NIGHT},
    {name: 'sky', scene: scene({environment: {sky: {mode: 'color', zenith: SKY}}}), drawn: ({linear}) => encode(linear), empty: () => encode(SKY)},
    {name: 'sky-gradient', scene: scene({environment: {sky: {zenith: SKY, horizon: LOW, ground: [0, 0, 0]}}}), drawn: ({linear}) => encode(linear),
      empty: ({direction}) => { const up = Math.asin(direction[1]) * 2 / Math.PI; return up > .03 ? encode(mix(LOW, SKY, up ** .6)) : null; }},
    // Under a sky of one colour and no lamp, a surface sends back its body's share and its interface's.
    {name: 'sky-light', scene: scene({lights: [], environment: {sky: {mode: 'color', zenith: GLOW}, environmentLighting: {source: 'sky'}}}), empty: () => encode(GLOW),
      drawn: ({material, normal, eye}) => { const {around, kept} = matter(material, normal, eye); return encode(around.map((share, k) => GLOW[k] * (share * Math.PI + kept))); }},
    {name: 'grading', scene: scene({post: {grading: {saturation: .4, contrast: 1.3, brightness: .05, temperature: .5, tint: -.4}}}), drawn({linear}) {
      const display = encode(linear).map(value => value / 255), warm = [.05, -.02, -.05].map((shift, k) => display[k] + shift + .05), hard = warm.map(value => (value - .5) * 1.3 + .5), grey = luma(hard);
      return hard.map(value => 255 * clamp(grey + (value - grey) * .4));
    }},
    {name: 'vignette', scene: scene({post: {vignette: {strength: .8}}}), drawn: ({linear, at}) => encode(linear).map(value => value * dim(at)), empty: ({at}) => NIGHT.map(value => value * dim(at))},
    // A pass that does nothing: the same picture, edges included.
    {name: 'nothing', scene: scene({post: {vignette: {strength: 0}}})},
    // No formula for one pixel: what holds of the whole picture is checked by the witness.
    {name: 'agx', scene: scene({environment: {toneMapping: 'agx', exposure: 2.5}})},
    {name: 'grain', scene: scene({post: {grain: {strength: .2}}})},
    {name: 'outline', scene: scene({post: {outline: {width: 1, color: '#ff0000'}}})},
    {name: 'bloom', scene: scene({post: {bloom: {strength: .5, radius: .5, threshold: .3}}})},
    {name: 'ssao', scene: scene({post: {ssao: {radius: 1, intensity: 1, samples: 16}}})},
    {name: 'dof', scene: scene({post: {dof: {focus: 4.5, aperture: .01, maxBlur: .05}}})},
    {name: 'motionBlur', scene: scene({post: {motionBlur: {strength: 1}}})},
  ];
}
/** Capabilities the format does not have: a scene that asks for one is refused, not drawn without a word. */
export const absent = [{environment: {gi: {}}}, {environment: {probes: []}}, {post: {taa: {}}}, {post: {ssr: {}}}, {lights: [{kind: 'area'}]},
  {lights: [{kind: 'directional', direction: [0, -1, 0], castsShadow: true, shadow: {virtual: true}}]}, {clusters: {}}, {materials: [{id: 'm', graph: {}}]}];
