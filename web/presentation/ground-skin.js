// The surface of a layer of grains, or of any depth over a bed told cell by cell, as numbers for whoever draws: its top, and at its
// edges a side down to the bed. It knows no renderer. The surface depends on the depths alone, not on what was drawn before.

function need(condition, what) { if (!condition) throw new RangeError('Invalid ground skin: ' + what); }
const finite = (value, least, most) => typeof value === 'number' && value >= least && value <= most;

export function createGroundSkin(options) {
  need(options !== null && typeof options === 'object' && Object.keys(options).every(name => ['nx', 'nz', 'dx', 'dz', 'bedElevation', 'origin', 'sides'].includes(name)), 'options');
  const {nx, nz, dx, dz = dx, bedElevation, origin = [0, 0, 0], sides = true} = options, n = nx * nz;
  need([nx, nz].every(count => Number.isInteger(count) && count >= 1 && count <= 4096) && n <= 65536 && finite(dx, 1e-6, 1e6) && finite(dz, 1e-6, 1e6), 'grid');
  need(bedElevation === undefined || typeof bedElevation === 'object' && bedElevation?.length === n && Array.from(bedElevation).every(value => finite(value, -1e6, 1e6)), 'bedElevation');
  need(Array.isArray(origin) && origin.length === 3 && origin.every(value => finite(value, -1e7, 1e7)) && typeof sides === 'boolean', 'origin or sides');
  // A point in the middle of each cell, and a row of them along each wall as high as the cells beside it.
  const wide = nx + 2, long = nz + 2, top = wide * long, round = sides ? 2 * (wide + long) - 4 : 0, count = top + 2 * round;
  const positions = new Float32Array(3 * count), normals = new Float32Array(3 * count), all = new Uint32Array(6 * (wide - 1) * (long - 1) + 6 * round), bed = Float64Array.from(bedElevation ?? new Float64Array(n)), level = new Float64Array(n);
  const place = (index, cells, step) => index === 0 ? 0 : index === cells + 1 ? cells * step : (index - .5) * step, cellOf = (i, k) => Math.min(nz - 1, Math.max(0, k - 1)) * nx + Math.min(nx - 1, Math.max(0, i - 1));
  const edge = []; if (sides) { for (let i = 0; i < wide - 1; i++) edge.push([i, 0, 0, -1]); for (let k = 0; k < long - 1; k++) edge.push([wide - 1, k, 1, 0]); for (let i = wide - 1; i > 0; i--) edge.push([i, long - 1, 0, 1]); for (let k = long - 1; k > 0; k--) edge.push([0, k, -1, 0]); }
  let indices = all.subarray(0, 0);
  const skin = {
    positions, normals, vertices: count,
    get indices() { return indices; },
    /** m of grains in each cell. True when there are other triangles than before: where nothing lies on the bed, none is drawn. */
    update(depth) {
      need(depth !== null && typeof depth === 'object' && depth.length === n, 'depth');
      for (let c = 0; c < n; c++) { need(finite(depth[c], 0, 1e6), 'depth'); level[c] = bed[c] + depth[c]; }
      for (let k = 0; k < long; k++) for (let i = 0; i < wide; i++) {
        const v = 3 * (k * wide + i), c = cellOf(i, k), a = c % nx, b = (c - a) / nx, w = Math.max(0, a - 1), e = Math.min(nx - 1, a + 1), s = Math.max(0, b - 1), t = Math.min(nz - 1, b + 1);
        positions[v] = origin[0] + place(i, nx, dx); positions[v + 1] = origin[1] + level[c]; positions[v + 2] = origin[2] + place(k, nz, dz);
        const x = e > w ? (level[b * nx + w] - level[b * nx + e]) / ((e - w) * dx) : 0, z = t > s ? (level[s * nx + a] - level[t * nx + a]) / ((t - s) * dz) : 0, size = Math.sqrt(x * x + 1 + z * z);
        normals[v] = x / size; normals[v + 1] = 1 / size; normals[v + 2] = z / size;
      }
      edge.forEach(([i, k, x, z], q) => {
        const from = 3 * (k * wide + i), v = 3 * (top + 2 * q), c = cellOf(i, k);
        for (const o of [0, 3]) { positions[v + o] = positions[from]; positions[v + o + 1] = o === 0 ? positions[from + 1] : origin[1] + bed[c]; positions[v + o + 2] = positions[from + 2]; normals[v + o] = x; normals[v + o + 1] = 0; normals[v + o + 2] = z; }
      });
      let used = 0, other = false;
      const put = (a, b, c) => { for (const v of [a, b, c]) { if (all[used] !== v) { all[used] = v; other = true; } used++; } };
      for (let k = 0; k < long - 1; k++) for (let i = 0; i < wide - 1; i++) {
        const a = k * wide + i, covered = depth[cellOf(i, k)] > 0 || depth[cellOf(i + 1, k)] > 0 || depth[cellOf(i, k + 1)] > 0 || depth[cellOf(i + 1, k + 1)] > 0;
        // Cut along the shorter way across, by height: a ridge stays a ridge.
        if (covered) if (Math.abs(positions[3 * a + 1] - positions[3 * (a + wide + 1) + 1]) <= Math.abs(positions[3 * (a + 1) + 1] - positions[3 * (a + wide) + 1])) { put(a, a + wide, a + wide + 1); put(a, a + wide + 1, a + 1); } else { put(a, a + wide, a + 1); put(a + 1, a + wide, a + wide + 1); }
      }
      for (let q = 0; q < edge.length; q++) { const [i, k] = edge[q], [j, l] = edge[(q + 1) % edge.length]; if (depth[cellOf(i, k)] > 0 || depth[cellOf(j, l)] > 0) { const a = top + 2 * q, b = top + 2 * ((q + 1) % edge.length); put(a, b, a + 1); put(b, b + 1, a + 1); } }
      other ||= used !== indices.length;
      if (other) indices = all.subarray(0, used);
      return other;
    },
  };
  return Object.freeze(Object.defineProperties({}, Object.getOwnPropertyDescriptors(skin)));
}
