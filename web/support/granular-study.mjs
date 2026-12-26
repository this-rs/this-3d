// What grains do in a few cases that somebody else has worked out, or measured: the tables of docs/granular.md.
//   node support/granular-study.mjs [dam|cone|column|speed]
import {createGranularLayer} from '@this-rs/3d/granular';

const g = 9.81;
/** A dam of `behind` metres that breaks on a dry slope steeper than the grains can hold (Mangeney, Heinrich and Roche 2000). */
export function dam({cells, theta = Math.PI / 6, friction = Math.tan(Math.PI / 9), behind = .1, seconds = .5, against = friction}) {
  const from = -1.5, to = 2.5, dx = (to - from) / cells, gravity = g * Math.cos(theta), pull = g * Math.sin(theta), wave = Math.sqrt(gravity * behind), m = pull - gravity * against, t = seconds;
  const exact = x => x <= -wave * t + m * t * t / 2 ? behind : x >= 2 * wave * t + m * t * t / 2 ? 0 : (2 * wave - x / t + m * t / 2) ** 2 / (9 * gravity);
  const layer = createGranularLayer({nx: cells, nz: 1, dx, dz: 1, gravity, pull: [pull, 0], friction, depth: Array.from({length: cells}, (_, i) => from + (i + .5) * dx < 0 ? behind : 0)}), {substeps} = layer.advance(seconds), {depth} = layer.state();
  // Away from the wall behind, whose own wave goes no further than this.
  const clear = from + wave * t + m * t * t / 2 + .05; let sum = 0, count = 0, front = 0;
  depth.forEach((h, i) => { const x = from + (i + .5) * dx; if (h > .001 * behind) front = x; if (x >= clear) { sum += Math.abs(h - exact(x)); count++; } });
  return {error: sum / count / behind, front, exactFront: 2 * wave * t + m * t * t / 2 - 3 * t * Math.sqrt(gravity * .001 * behind), substeps};
}
/** Grains poured over the middle of a floor of 2 m, a little at each step, until `given` cubic metres are there. */
export function poured({cells, friction = .6, given = .03, ticks = 2400}) {
  const dx = 2 / cells, layer = createGranularLayer({nx: cells, nz: cells, dx, depth: 0, friction}), mid = cells / 2, under = [mid - 1 + cells * (mid - 1), mid + cells * (mid - 1), mid - 1 + cells * mid, mid + cells * mid];
  for (let k = 0; k < ticks; k++) layer.advance(1 / 60, {exchange: under.map(cell => ({cell, volume: given / ticks / 4}))});
  let after = 0; while (layer.moving() && after < 3000) { layer.advance(1 / 60); after++; }
  const {depth} = layer.state(); let covered = 0, top = 0, symmetry = 0;
  for (let k = 0; k < cells; k++) for (let i = 0; i < cells; i++) { const h = depth[k * cells + i]; if (h > 0) covered += dx * dx; top = Math.max(top, h); symmetry = Math.max(symmetry, Math.abs(h - depth[k * cells + cells - 1 - i]), Math.abs(h - depth[i * cells + k])); }
  // How far there are grains, along the cells and across them: where the surface would reach the floor.
  const reach = (x, z) => { let last = 0; for (let r = 0; r < 1; r += dx / 16) { const h = depth[Math.floor(cells / 2 + z * r / dx) * cells + Math.floor(cells / 2 + x * r / dx)]; if (h > 0) last = r + h / friction / 2; } return last; };
  const height = Math.cbrt(3 * given * friction * friction / Math.PI);
  return {layer, radius: Math.sqrt(covered / Math.PI), expected: height / friction, top, height, along: reach(1, 0), across: reach(Math.SQRT1_2, Math.SQRT1_2), volume: layer.volume(), given, after, symmetry};
}
/**
 * A column `ratio` times as high as its radius, let go on a flat floor (Lube, Huppert, Sparks and Hallworth 2004): a quarter of it,
 * between two walls that nothing rubs on. Its foot is where a hundredth of the radius is left.
 */
export function collapse({ratio, cells = 20, radius = .1, friction = .6}) {
  const dx = radius / cells, n = Math.ceil((1.6 + 2.2 * ratio) * cells), depth = new Float64Array(n * n), parts = 4;
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) { let inside = 0; for (let p = 0; p < parts; p++) for (let q = 0; q < parts; q++) if (Math.hypot(i + (p + .5) / parts, k + (q + .5) / parts) < cells) inside++; depth[k * n + i] = ratio * radius * inside / (parts * parts); }
  const step = Math.sqrt(radius / g) / 25, layer = createGranularLayer({nx: n, nz: n, dx, depth, friction}), before = layer.volume(); let steps = 0;
  while (layer.moving() && steps < 4000) { layer.advance(step); steps++; }
  const after = layer.state().depth; let covered = 0, top = 0; for (const h of after) { if (h > .01 * radius) covered += 4 * dx * dx; top = Math.max(top, h); }
  return {spread: Math.sqrt(covered / Math.PI) / radius - 1, top: top / radius, seconds: steps * step, lost: (layer.volume() - before) / before};
}
/** A layer with a lid that lies on one of its cells. */
export function closed({at, ...options}) {
  const layer = createGranularLayer(options), {depth} = layer.state(), lids = new Float64Array(depth.length).fill(Infinity); lids[at] = depth[at];
  return {layer, lids};
}

if (process.argv[1]?.endsWith('granular-study.mjs')) {
  const asked = process.argv[2];
  if (!asked || asked === 'dam') for (const cells of [100, 200, 400, 800, 1600]) console.log('dam', cells, JSON.stringify(dam({cells})));
  if (!asked || asked === 'cone') for (const cells of [40, 80, 160]) { const {layer, ...row} = poured({cells}); console.log('cone', cells, JSON.stringify(row)); }
  if (!asked || asked === 'column') for (const friction of [.6, .8]) for (const ratio of [.25, .5, .75, 1, 1.5]) { const rows = [10, 20, 40].map(cells => collapse({ratio, cells, friction})); console.log('column', friction, ratio, JSON.stringify(rows.map(({spread}) => spread / ratio)), 'top', rows[2].top); }
  if (!asked || asked === 'speed') for (const cells of [64, 128, 256]) {
    const dx = 3.2 / cells, layer = createGranularLayer({nx: cells, nz: cells, dx, friction: .6, depth: Array.from({length: cells * cells}, (_, c) => Math.hypot((c % cells) * dx - 1.6, Math.floor(c / cells) * dx - 1.6) < .6 ? .5 : .05)}), took = []; let parts = 0;
    for (let k = 0; k < 40; k++) { const since = performance.now(); parts += layer.advance(1 / 60).substeps; took.push(performance.now() - since); }
    took.sort((a, b) => a - b); console.log('speed', cells * cells, 'cells', JSON.stringify({middle: took[20], most: took[39], substeps: parts / 40}));
  }
}
