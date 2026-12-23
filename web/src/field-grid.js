import {MOTION_STEP} from './motion.js';

// Local host adapter for the independent no_std kernel. Never load code from
// the authored document. Each world gets private, fixed-size staging banks.
const CAPACITY = 32768;
const finite = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const vector = (v, n, lo, hi) => Array.isArray(v) && v.length === n &&
  Array.from(v).every(x => finite(x, lo, hi));
const pair = v => vector(v, 2, 0, 1e12);
const position = v => vector(v, 3, -Number.MAX_VALUE, Number.MAX_VALUE);
export function record(value, keys, label) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).some(k => !keys.includes(k))) throw new TypeError('Invalid ' + label);
}
function list(items, max) {
  if (!Array.isArray(items) || items.length > max) throw new RangeError('Field list exceeds budget');
  return items;
}

async function kernel(wasm) {
  if (!(wasm instanceof Uint8Array)) throw new TypeError('Expected field WASM bytes');
  const bytes = new Uint8Array(wasm);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const {instance: {exports: api}} = await WebAssembly.instantiate(bytes);
  if (api.field_abi?.() !== 1 || api.field_capacity?.() !== CAPACITY ||
      typeof api.field_step !== 'function') throw new TypeError('Unsupported field WASM ABI');
  return {api, hash: Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')};
}

export async function createFieldGrid(field, entities, wasm, snapshot) {
  record(field, ['origin', 'size', 'spacing', 'diffusion', 'rates', 'seeds', 'sources'], 'field');
  const {origin, size, spacing: h, diffusion, rates, seeds = [], sources = []} = field;
  if (!vector(origin, 3, -1e6, 1e6) || !vector(size, 3, 1, CAPACITY) || !size.every(Number.isInteger) ||
      !finite(h, 1e-6, 1e4) || !pair(diffusion) || !pair(rates))
    throw new TypeError('Invalid field grid or coefficients');
  const [nx, ny, nz] = size;
  const n = nx * ny * nz;
  if (n > CAPACITY) throw new RangeError('Field cell budget exceeded');
  const inverseVolume = 1 / h ** 3;
  // Two banks: what was published, and what the next tick writes.
  const banks = [new Float64Array(2 * n), new Float64Array(2 * n)], first = banks[0];
  const upper = origin.map((lo, i) => lo + size[i] * h);

  // The domain starts at the lower corner. Cell values live half a cell in.
  // Use the same partition of unity to deposit and read, clamping the last
  // half-cell to its centre (no leakage across a closed face).
  function visit(point, process) {
    if (!point.every((p, i) => p >= origin[i] && p < upper[i])) return false;
    const coords = point.map((p, i) => (p - origin[i]) / h);
    const c = coords.map((v, i) => Math.min(size[i] - 1, Math.max(0, v - .5)));
    const [x, y, z] = c.map(Math.floor);
    const [u, v, w] = [c[0] - x, c[1] - y, c[2] - z];
    for (let k = 0; k <= (w > 0 ? 1 : 0); ++k) {
      for (let j = 0; j <= (v > 0 ? 1 : 0); ++j) {
        for (let i = 0; i <= (u > 0 ? 1 : 0); ++i) {
          const weight = (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w);
          process(x + i + nx * (y + j + ny * (z + k)), weight, x + i, y + j, z + k);
        }
      }
    }
    return true;
  }
  // What is given off at a point goes to the cells around it: so much of A, then of B.
  const deposit = (bank, point, amount, scale) => visit(point, (i, weight) => {
    bank[i] += amount[0] * weight * scale;
    bank[n + i] += amount[1] * weight * scale;
  });
  for (const seed of list(seeds, 4096)) {
    record(seed, ['position', 'amount'], 'field seed');
    if (!position(seed.position) || !pair(seed.amount) || !deposit(first, seed.position, seed.amount, inverseVolume))
      throw new TypeError('Invalid or out-of-domain field seed');
  }
  const ids = new Set();
  for (const source of list(sources, 256)) {
    record(source, ['id', 'perSecond'], 'field source');
    if (!entities.has(source.id) || ids.has(source.id) || !pair(source.perSecond))
      throw new TypeError('Expected distinct field sources attached to simulated entities');
    ids.add(source.id);
  }

  const {api, hash} = await kernel(wasm);
  if (snapshot !== undefined) {
    // All authoring budgets combined at the minimum cell volume and maximum
    // tick still put the sum of both species below 1e38.
    if (snapshot.kernel !== hash || !vector(snapshot.values, 2 * n, 0, 1e40))
      throw new TypeError('Incompatible field kernel or snapshot data');
    first.set(snapshot.values);
  }
  const input = new Float64Array(api.memory.buffer, api.field_buffer(), 2 * n);
  const next = new Float64Array(api.memory.buffer, api.field_buffer() + 16 * CAPACITY, 2 * n);
  function stage(from, received) {
    input.set(from);
    if (received) for (let i = 0; i < 2 * n; ++i) if (received[i] !== 0) input[i] += received[i] * inverseVolume;
    const result = api.field_step(nx, ny, nz, h, ...diffusion, ...rates, MOTION_STEP);
    if (result === 2) throw new RangeError('Unstable field diffusion at 60 Hz');
    if (result !== 0) throw new RangeError('Invalid field step');
  }
  stage(first); // Check coefficients in Rust at admission, without publishing a tick.

  function sample(point, current) {
    if (!position(point)) throw new TypeError('Invalid field sample position');
    const concentration = [0, 0], gradient = [0, 0, 0];
    const inside = visit(point, (i, weight, x, y, z) => {
      concentration[0] += weight * current[i];
      concentration[1] += weight * current[n + i];
      // Cell-centred derivative with zero-flux ghost cells, then interpolate.
      const derivative = (p, extent, stride) => weight / (2 * h) *
        (current[p + 1 < extent ? i + stride : i] - current[p > 0 ? i - stride : i]);
      gradient[0] += derivative(x, nx, 1);
      gradient[1] += derivative(y, ny, nx);
      gradient[2] += derivative(z, nz, nx * ny);
    });
    if (inside) return {concentration, gradient};
  }
  const total = bank => { let sum = 0; for (let i = 0; i < 2 * n; ++i) sum += bank[i]; return sum / inverseVolume; };
  return {
    hash, sample,
    totals(current) {
      let a = 0, b = 0;
      for (let i = 0; i < n; ++i) { a += current[i]; b += current[n + i]; }
      return [a / inverseVolume, b / inverseVolume];
    },
    /** What each source gives off in `dt` seconds, in the cells it is in; returns how much in all. */
    emit(pose, dt, into) {
      let given = 0;
      for (const {id, perSecond} of sources) {
        const entity = pose(id);
        if (entity && deposit(into, entity.position, perSecond, dt)) given += (perSecond[0] + perSecond[1]) * dt;
      }
      return given;
    },
    /**
     * The field as a side of a network. Its state is one of the two banks; the other is written to, and becomes the
     * state when all have agreed. A turns into B and back, so its account is of both together.
     */
    side: {
      id: 'field', observes: 'field', period: MOTION_STEP, exchanges: {substance: 2 * n, momentum: 1}, resolution: {period: MOTION_STEP, cells: n, spacing: h}, identity: hash,
      initial: () => first, view: bank => ({bank, sample: point => sample(point, bank)}),
      advance(bank, {substance}) {
        stage(bank, substance);
        const other = banks[bank === banks[0] ? 1 : 0];
        other.set(next);
        return other;
      },
      amount: bank => ({substance: total(bank)}), supplied: () => ({substance: 0}),
      encode: bank => Array.from(bank), decode(saved) { first.set(saved); return first; },
    },
  };
}
