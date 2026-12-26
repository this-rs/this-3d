import {createFreeSurface, FREE_SURFACE_FORMAT} from '../../src/free-surface.js';

// A 36 cm cube. The drop is launched down into a shallow pool, the
// reservoir in the other experiment starts at rest behind a removed gate.
export function tank(kind, n) {
  if (kind!=='drop' && kind!=='dam') throw new RangeError('Unknown water experiment');
  if (!Number.isInteger(n) || n<4 || n>100) throw new RangeError('Invalid grid size');
  const fill = new Float64Array(n ** 3), down = new Float64Array(n ** 3);
  const clamp = f => Math.max(0, Math.min(1, f));
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + .5)/n, y = (j + .5)/n, z = (k + .5)/n;
    const c = i + n*(j+n*k);
    if (kind === 'drop') {
      const r = Math.hypot(x-.5,y-.69,z-.5);
      fill[c] = clamp(.27*n-j) + clamp((.157-r)*n+.5);
      if (r < .157 + 1/n) down[c] = -1.6;
    } else {
      fill[c] = Math.max(clamp(.10*n-j), clamp(.43*n-i)*clamp(.78*n-j)*clamp(.77*n-k));
    }
  }
  return createFreeSurface({format: FREE_SURFACE_FORMAT, nx:n, ny:n, nz:n,
    cell: .36/n, slip: true, tension: .072, liquid: {density:1000, viscosity:.001},
    fill, flow: kind === 'drop' ? {y:down} : undefined});
}

// The GPU consumes a byte for each cell. Never advance the simulation from
// these rounded values or from the filtered normals used in the shader.
export function capture(water) {
  return Uint8Array.from(water.fraction(), v => Math.round(v*255));
}
