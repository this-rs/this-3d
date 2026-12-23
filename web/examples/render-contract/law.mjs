// The law of matter and light of the render contract, worked out by hand:
// what a surface sends to the eye for the light that reaches it. Neither
// renderer is asked, and nothing is fitted: where the law needs an integral
// over a rough surface, it is summed here.
//
// A rough interface (GGX facets, Smith's shadowing, Schlick's Fresnel) lies
// over a body that scatters what the interface lets through:
//   f = D V F(f0) (1 + f0 (1/E - 1)) + (1 - metallic) baseColor/pi (1 - F(clear))
// with alpha = roughness², clear = ((ior-1)/(ior+1))², f0 = clear mixed with
// baseColor by metallic, and E what one bounce on white facets sends back.
const {PI, max, min, sqrt, pow, hypot, cos, sin} = Math;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const unit = a => { const n = hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; }, clamp = (x, low = 0, high = 1) => min(high, max(low, x));
export const vector = {dot, add, unit};
/** A mirror would show no light that is a point: roughness starts here. */
export const SMOOTHEST = .045;
// What a bounce loses is read in a table of so many steps, between their middles and constant beyond, as Three does.
const STEPS = 16;

/** E, and the part of it that Schlick's grazing term weighs: facets sampled in proportion to their number, evenly in both directions. */
export function summed(roughness, nv, n = 48, m = 64) {
  const a2 = pow(clamp(roughness, SMOOTHEST), 4), vx = sqrt(1 - nv * nv);
  let whole = 0, grazing = 0;
  for (let i = 0; i < n; i++) {
    const u = (i + .5) / n, c = sqrt((1 - u) / (1 + (a2 - 1) * u)), s = sqrt(1 - c * c);
    for (let j = 0; j < m; j++) {
      const vh = s * cos(2 * PI * (j + .5) / m) * vx + c * nv, nl = 2 * vh * c - nv;
      if (nl <= 0 || vh <= 0) continue;
      const open = .5 / (nl * sqrt(a2 + (1 - a2) * nv * nv) + nv * sqrt(a2 + (1 - a2) * nl * nl)), one = 4 * open * nl * vh / c;
      whole += one; grazing += one * pow(1 - vh, 5);
    }
  }
  return {whole: whole / (n * m), grazing: grazing / (n * m)};
}
const known = new Map();
function albedo(roughness, cosine) {
  const read = (i, k) => { const key = i * STEPS + k; if (!known.has(key)) known.set(key, summed((i + .5) / STEPS, (k + .5) / STEPS, 256, 48)); return known.get(key); };
  const place = value => { const at = clamp(value * STEPS - .5, 0, STEPS - 1), k = min(STEPS - 2, at | 0); return [k, at - k]; }, [i, s] = place(roughness), [k, t] = place(cosine);
  const between = name => { const row = j => read(j, k)[name] * (1 - t) + read(j, k + 1)[name] * t; return row(i) * (1 - s) + row(i + 1) * s; };
  return {whole: between('whole'), grazing: between('grazing')};
}
const fresnel = (f0, vh) => { const g = pow(1 - clamp(vh), 5); return f0.map(f => f + (1 - f) * g); };

/**
 * A surface looked at from `eye`. `mutate` breaks one term on purpose:
 * `noAgain`, `noFresnel` (the body gets all the light), `sharper` (alpha is
 * roughness³).
 */
export function matter({baseColor = [1, 1, 1], metallic = 0, roughness = .65, ior = 1.5}, normal, eye, mutate = {}) {
  const nv = clamp(dot(normal, eye)), clear = pow((ior - 1) / (ior + 1), 2), f0 = baseColor.map(base => clear + metallic * (base - clear));
  const {whole, grazing} = albedo(roughness, nv), lost = 1 - whole, rough = clamp(roughness, SMOOTHEST), a2 = mutate.sharper ? pow(rough, 6) : pow(rough, 4);
  const again = f0.map(f => mutate.noAgain ? 1 : 1 + f * (1 / whole - 1)), body = baseColor.map(base => base * (1 - metallic) / PI);
  // Even light: the interface keeps what it reflects, once and after more bounces.
  const once = clear * (whole - grazing) + grazing, mean = clear + (1 - clear) / 21, kept = once + once * mean / (1 - lost * mean) * lost;
  return {
    /** Share of even light that the body sends back, over pi, and that the interface of a clear body reflects. */
    around: body.map(value => mutate.noFresnel ? value : value * (1 - kept)), kept,
    towards(light) {
      const half = unit(add(light, eye)), nl = clamp(dot(normal, light)), nh = clamp(dot(normal, half)), vh = dot(eye, half);
      const facets = a2 / (PI * pow(nh * nh * (a2 - 1) + 1, 2));
      const open = .5 / max(1e-6, nl * sqrt(a2 + (1 - a2) * nv * nv) + nv * sqrt(a2 + (1 - a2) * nl * nl));
      const shine = fresnel(f0, vh), through = mutate.noFresnel ? 1 : 1 - fresnel([clear], vh)[0];
      return body.map((value, k) => shine[k] * again[k] * facets * open + value * through);
    },
  };
}

/** What a light sends to a point: its direction and colour there, or `null` when nothing arrives. Even light has no direction. */
export function arriving(light, point, mutate = {}) {
  const tint = (light.color ?? [1, 1, 1]).map(value => value * (light.intensity ?? 1));
  if (light.kind === 'ambient') return {power: tint};
  if (light.kind === 'directional') return {direction: unit(light.direction.map(value => value * (mutate.lightReversed ? 1 : -1))), power: tint};
  const to = add(light.position ?? [0, 3, 0], point, -1), length = hypot(...to), direction = unit(to), reach = light.distance ?? 0;
  let share = 1 / max(.01, pow(length, mutate.noDecay ? 0 : light.decay ?? 2));
  if (reach > 0) share *= length >= reach ? 0 : pow(1 - pow(length / reach, 4), 2);
  if (light.kind === 'spot') {
    // Full within the inner cone, nothing beyond the outer one, a smooth step between.
    const angle = (light.angle ?? 45) * PI / 180, outer = cos(angle), inner = cos(angle * (1 - (light.penumbra ?? 0)));
    const along = -dot(direction, unit(light.direction)), x = inner > outer ? clamp((along - outer) / (inner - outer)) : along >= outer ? 1 : 0;
    share *= mutate.hardEdge ? (along >= outer ? 1 : 0) : x * x * (3 - 2 * x);
  }
  return share > 0 ? {direction, power: tint.map(value => value * share)} : null;
}
