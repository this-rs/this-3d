// What a rough film lets through and what a wavy one gathers, worked out from the laws of light alone: Snell, Fresnel,
// Beer-Lambert, and for the facets the density of their slopes. No renderer is asked, and none of them has this code.
import {fresnelReflectance} from '../../presentation/film-scene.js';

export const LIQUID = Object.freeze({ior: 1.333, attenuationColor: Object.freeze([.25, .55, .9]), attenuationDistance: 6e-3});
const RADIANS = Math.PI / 180;
/** What each metre of the liquid takes from each channel, as an exponent. */
export const keeps = ({attenuationColor, attenuationDistance}) => attenuationColor.map(left => -Math.log(left) / attenuationDistance);
/** The way of a ray `d` bent by a face that looks towards where it comes from, and the cosine it comes at. `ratio` is one index over the next. */
function bend(d, face, ratio) {
  const near = -d.reduce((sum, v, k) => sum + v * face[k], 0), left = 1 - ratio * ratio * (1 - near * near);
  return {near, way: left > 0 ? d.map((v, k) => ratio * v + (ratio * near - Math.sqrt(left)) * face[k]) : null};
}

/**
 * Light that comes up through a rough face from what a film rests on, seen at `incidence` degrees. The facets are those of
 * the renderers (GGX, roughness squared), each seen by its own cosine; the sum over them is by the midpoint rule, `steps` by
 * half as many. Says how much comes up in all, channel by channel, and how much of it from less than `x` metres further on.
 */
export function roughFace({roughness, incidence, depth, liquid = LIQUID, steps = 1000}) {
  const alpha = roughness ** 2, turn = incidence * RADIANS, d = [Math.sin(turn), -Math.cos(turn), 0], takes = keeps(liquid), rays = [];
  let whole = 0;
  for (let a = 0; a < steps; a++) {
    const lean = (a + .5) / steps * Math.PI / 2, sine = Math.sin(lean), cosine = Math.cos(lean), density = (alpha / (cosine * cosine * (alpha * alpha - 1) + 1)) ** 2 * sine;
    for (let b = 0; b < steps / 2; b++) {
      const round = 4 * Math.PI * (b + .5) / steps, facet = [sine * Math.cos(round), cosine, sine * Math.sin(round)];
      let {near, way} = bend(d, facet, 1 / liquid.ior);
      if (near <= 0) continue;
      const weight = density * near;
      whole += weight;
      // A facet that would send the light back up stands for the face itself.
      if (way[1] >= 0) ({near, way} = bend(d, [0, 1, 0], 1 / liquid.ior));
      const long = depth / -way[1];
      rays.push([way[0] * long, ...takes.map(k => weight * (1 - fresnelReflectance(near, 1, liquid.ior)) * Math.exp(-k * long))]);
    }
  }
  rays.sort((p, q) => p[0] - q[0]);
  const at = Float64Array.from(rays, ray => ray[0]), sums = [1, 2, 3].map(c => { let sum = 0; return Float64Array.from([0, ...rays.map(ray => sum += ray[c] / whole)]); });
  return {all: sums.map(sum => sum[rays.length]), before(x) {
    let low = 0, high = at.length;
    while (low < high) { const middle = low + high >> 1; if (at[middle] <= x) low = middle + 1; else high = middle; }
    return sums.map(sum => sum[low]);
  }};
}

/**
 * The light of a lamp `slant` degrees off the vertical, gathered on a level floor `high` metres under a film whose surface is
 * `deep + amplitude cos(2π x / length)`; without `high`, on what the film rests on. Every ray that comes to `x` is found, and
 * what it holds is spread by how much further two neighbours are there than they were before the film. For a unit of light
 * that falls straight on the floor.
 */
export function gathered({deep, amplitude, length, high = null, slant = 0, liquid = LIQUID, from = -.02, to = .26, steps = 20000}) {
  const wave = 2 * Math.PI / length, turn = slant * RADIANS, d = [Math.sin(turn), -Math.cos(turn)], takes = keeps(liquid);
  const follow = x => {
    const thick = deep + amplitude * Math.cos(wave * x), slope = -amplitude * wave * Math.sin(wave * x), long = Math.hypot(slope, 1);
    const top = bend(d, [-slope / long, 1 / long], 1 / liquid.ior), way = thick / -top.way[1];
    let lands = x + top.way[0] * way, kept = 1 - fresnelReflectance(top.near, 1, liquid.ior);
    if (high !== null) {
      const under = bend(top.way, [0, 1], liquid.ior);
      lands += under.way[0] / -under.way[1] * high; kept *= 1 - fresnelReflectance(under.near, liquid.ior, 1);
    }
    return {lands, falls: Math.abs(d[1] - slope * d[0]), light: takes.map(k => kept * Math.exp(-k * way))};
  };
  const place = k => from + (to - from) * k / steps, ends = Float64Array.from({length: steps + 1}, (_, k) => follow(place(k)).lands);
  return target => {
    const sum = [0, 0, 0];
    for (let k = 0; k < steps; k++) {
      const before = ends[k] < target;
      if (before === ends[k + 1] < target) continue;
      let low = place(k), high = place(k + 1);
      for (let turn = 0; turn < 50; turn++) { const middle = (low + high) / 2; if (follow(middle).lands < target === before) low = middle; else high = middle; }
      const x = (low + high) / 2, step = 1e-6, {falls, light} = follow(x), spread = Math.abs(follow(x + step).lands - follow(x - step).lands) / (2 * step);
      light.forEach((value, c) => { sum[c] += value * falls / spread; });
    }
    return sum;
  };
}
