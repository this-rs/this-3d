// Grains in a layer over a bed: sand, gravel, corn, snow that does not stick. They weigh on one another, and that is all that holds
// them: they stay as long as their surface is no steeper than `friction`, the tangent of their angle of repose, and slide beyond
// it (Savage and Hutter 1989). Depth is told in the middle of each cell and speed on the faces between two cells: where nothing
// moves nothing is carried, and a heap at rest is the same heap to the last bit, whatever its shape and that of its bed.
//
// Only what moves is worked on: a layer at rest costs nothing. Sums, products, quotients and square roots only are used, for the
// same bits in every engine.
import {admitNumericCheckpoint, numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

const FORMAT = 'this.granular-layer/1', SIDES = ['-x', '+x', '-z', '+z'];
/** Metres: thinner than this, grains have no speed. They are still there. */
const LEAST = 1e-9;
// A cell is under a lid when there is less room than this.
const CLOSE = 1e-9;
// A slope that is steeper than it may be by less than a millionth holds: a heap comes to rest, and does not go on for ever by less and less.
const HOLDS = 1 + 1e-6, COURANT = .45, MAX_SUBSTEPS = 4096, MAX_CELLS = 65536;

function need(condition, what) { if (!condition) throw new RangeError('Invalid granular layer: ' + what); }
const finite = (value, least, most) => typeof value === 'number' && value >= least && value <= most;
const sided = values => Object.fromEntries(SIDES.map((side, k) => [side, values[k]]));
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, names, what) => need(plain(value) && Object.keys(value).every(name => names.includes(name)), what);

/**
 * What a layer is, without the state that it is in: `initial` is that state, `next(state, seconds, given)` another one. A state is
 * not written to once it is there; two of them may share what did not change.
 */
export function granularCore(options) {
  only(options, ['nx', 'nz', 'dx', 'dz', 'depth', 'friction', 'bedElevation', 'gravity', 'pull', 'open', 'snapshot', 'checkpointMigration'], 'options');
  const {nx, nz, dx, dz = dx, friction, gravity = 9.81, pull = [0, 0], open = [], snapshot, checkpointMigration} = options;
  need([nx, nz].every(count => Number.isInteger(count) && count >= 1 && count <= 4096) && nx > 1 && nx * nz <= MAX_CELLS, 'grid');
  need(finite(dx, .001, 1000) && finite(dz, .001, 1000) && finite(gravity, .001, 100), 'units');
  const n = nx * nz, area = dx * dz;
  need(Array.isArray(pull) && pull.length === 2 && pull.every(value => finite(value, -100, 100)), 'pull');
  need(Array.isArray(open) && open.every(side => SIDES.includes(side)) && new Set(open).size === open.length, 'open sides');
  const list = (given, name, least, most) => {
    if (typeof given === 'number') { need(finite(given, least, most), name); return new Float64Array(n).fill(given); }
    need((Array.isArray(given) || given instanceof Float64Array || given instanceof Float32Array) && given.length === n && Array.from(given).every(value => finite(value, least, most)), name);
    return Float64Array.from(given);
  };
  const bed = options.bedElevation === undefined ? new Float64Array(n) : list(options.bedElevation, 'bedElevation', -1e4, 1e4), rough = list(friction, 'friction', 0, 10);
  // On the faces: `x` has nx + 1 of them in each row, from wall to wall; `z` has nz + 1 rows of nx.
  const row = nx + 1, facesX = row * nz, facesZ = nx * (nz + 1), falls = SIDES.map(side => open.includes(side));
  const config = JSON.stringify([nx, nz, dx, dz, gravity, [...pull], Array.from(bed), Array.from(rough), SIDES.filter((_, k) => falls[k])]);
  // Speeds are in m/s, those of the faces; `closed` tells the cells that were under a lid; `awake` those that are worked on, from
  // [i0, k0] to [i1, k1]: nothing outside them moves, or can. It is null when all is at rest.
  const first = {time: 0, h: list(options.depth, 'depth', 0, 1e4), u: new Float64Array(facesX), w: new Float64Array(facesZ), left: [0, 0, 0, 0], closed: new Uint8Array(n), awake: [0, 0, nx - 1, nz - 1]};
  const encode = ({time, h, u, w, left, closed, awake}) => ({format: FORMAT, producer: CHECKPOINT_PRODUCER, stateCodec: numericStateCodec(FORMAT), config, time, depth: h.slice(), speedX: u.slice(), speedZ: w.slice(), left: [...left], closed: Array.from(closed), awake: awake === null ? null : [...awake]});
  function decode(saved, mode) {
    admitNumericCheckpoint(saved, FORMAT, mode);
    need(saved.config === config && finite(saved.time, 0, Number.MAX_SAFE_INTEGER), 'checkpoint');
    const read = (name, count, least, most) => { const given = saved[name]; need((Array.isArray(given) || ArrayBuffer.isView(given)) && given.length === count && Array.from(given).every(value => finite(value, least, most)), 'checkpoint ' + name); return Float64Array.from(given); };
    const {awake} = saved;
    need(awake === null || Array.isArray(awake) && awake.length === 4 && awake.every(Number.isInteger) && awake[0] >= 0 && awake[1] >= 0 && awake[2] < nx && awake[3] < nz && awake[0] <= awake[2] && awake[1] <= awake[3], 'checkpoint awake');
    return {time: saved.time, h: read('depth', n, 0, 1e4), u: read('speedX', facesX, -1000, 1000), w: read('speedZ', facesZ, -1000, 1000), left: [...read('left', 4, 0, 1e18)], closed: Uint8Array.from(read('closed', n, 0, 1)), awake: awake === null ? null : [...awake]};
  }

  const was = new Float64Array(n), carryX = new Float64Array(facesX), carryZ = new Float64Array(facesZ), urgeX = new Float64Array(facesX), urgeZ = new Float64Array(facesZ);
  const thickX = new Float64Array(facesX), thickZ = new Float64Array(facesZ), flat = nz === 1 && !falls[2] && !falls[3], leanX = pull[0] / gravity, leanZ = pull[1] / gravity;
  // How deep are the grains of `from` that can go over to a cell whose bed is at `other`.
  const over = (h, from, other) => { const top = bed[from] + h[from] - other; return top <= 0 ? 0 : Math.min(h[from], top); };
  // By how much the surface rises from one cell to the next. Dry ground that is higher is a wall, and draws nobody.
  const rise = (h, a, b) => {
    const below = bed[a] + h[a], above = bed[b] + h[b];
    return h[b] === 0 && above >= below || h[a] === 0 && below >= above ? 0 : above - below;
  };

  /**
   * One small step of `tau` seconds, on the arrays that it is given. First the grains go where their speed takes them, and take
   * their momentum along; then weight draws them down their own slope, and what rubs holds them back, or holds them altogether.
   * Returns the cells beside a face that moves, or null.
   */
  function small([i0, k0, i1, k1], tau, h, u, w, gone, shut, stopped) {
    const a0 = Math.max(0, i0 - 2), a1 = Math.min(nx - 1, i1 + 2), c0 = Math.max(0, k0 - 2), c1 = Math.min(nz - 1, k1 + 2);
    for (let k = c0; k <= c1; k++) for (let c = k * nx + a0, end = k * nx + a1; c <= end; c++) was[c] = h[c];
    // What goes through each face, in metres of depth of a cell.
    for (let k = c0; k <= c1; k++) for (let i = a0; i <= a1 + 1; i++) {
      const f = k * row + i, speed = u[f], cell = k * nx + i;
      carryX[f] = speed === 0 ? 0 : tau / dx * speed * (i === 0 || i === nx ? was[i === 0 ? cell : cell - 1] : speed > 0 ? over(was, cell - 1, bed[cell]) : over(was, cell, bed[cell - 1]));
    }
    for (let k = c0; k <= c1 + 1; k++) for (let i = a0; i <= a1; i++) {
      const f = k * nx + i, speed = w[f];
      carryZ[f] = speed === 0 ? 0 : tau / dz * speed * (k === 0 || k === nz ? was[k === 0 ? f : f - nx] : speed > 0 ? over(was, f - nx, bed[f]) : over(was, f, bed[f - nx]));
    }
    for (let k = c0; k <= c1; k++) for (let i = a0; i <= a1; i++) {
      const c = k * nx + i, f = k * row + i, west = carryX[f], east = carryX[f + 1], south = carryZ[c], north = carryZ[c + nx];
      // Nobody gives more than there is.
      const out = (west < 0 ? -west : 0) + (east > 0 ? east : 0) + (south < 0 ? -south : 0) + (north > 0 ? north : 0);
      if (out > was[c]) {
        const share = was[c] / out;
        if (west < 0) carryX[f] *= share; if (east > 0) carryX[f + 1] *= share; if (south < 0) carryZ[c] *= share; if (north > 0) carryZ[c + nx] *= share;
      }
    }
    for (let k = c0; k <= c1; k++) for (let i = a0; i <= a1; i++) {
      const c = k * nx + i, f = k * row + i, has = was[c] + carryX[f] - carryX[f + 1] + carryZ[c] - carryZ[c + nx];
      h[c] = has > 0 ? has : 0;
    }
    if (falls[0] && a0 === 0) for (let k = c0; k <= c1; k++) gone[0] -= carryX[k * row];
    if (falls[1] && a1 === nx - 1) for (let k = c0; k <= c1; k++) gone[1] += carryX[k * row + nx];
    if (falls[2] && c0 === 0) for (let i = a0; i <= a1; i++) gone[2] -= carryZ[i];
    if (falls[3] && c1 === nz - 1) for (let i = a0; i <= a1; i++) gone[3] += carryZ[nz * nx + i];

    // What would draw the grains at each face if nothing rubbed, as a slope: what is left of their speed, and the slope there is.
    // Beyond an open side there is the same ground, without anybody on it.
    const per = 1 / (tau * gravity), f0 = a0 === 0 ? 0 : a0 + 1, f1 = a1 === nx - 1 ? nx : a1, r0 = c0 === 0 ? 0 : c0 + 1, r1 = c1 === nz - 1 ? nz : c1;
    for (let k = c0; k <= c1; k++) for (let i = f0; i <= f1; i++) {
      const f = k * row + i, b = k * nx + i, a = b - 1, first = i === 0, last = i === nx;
      thickX[f] = 0; urgeX[f] = 0;
      if (first ? !falls[0] : last && !falls[1]) continue;
      const thick = ((first ? 0 : h[a]) + (last ? 0 : h[b])) / 2;
      if (!(thick > LEAST)) continue;
      const before = ((first ? 0 : was[a]) + (last ? 0 : was[b])) / 2, speed = u[f];
      const east = last ? carryX[f] : (carryX[f] + carryX[f + 1]) / 2, west = first ? carryX[f] : (carryX[f - 1] + carryX[f]) / 2;
      let has = before * speed - east * (east > 0 || last ? speed : u[f + 1]) + west * (west > 0 && !first ? u[f - 1] : speed);
      if (!flat) {
        const north = ((first ? 0 : carryZ[a + nx]) + (last ? 0 : carryZ[b + nx])) / 2, south = ((first ? 0 : carryZ[a]) + (last ? 0 : carryZ[b])) / 2;
        if (north !== 0) has -= north * (north > 0 || k === nz - 1 ? speed : u[f + row]);
        if (south !== 0) has += south * (south > 0 && k > 0 ? u[f - row] : speed);
      }
      const urge = has / thick * per + leanX - (first ? h[b] : last ? -h[a] : rise(h, a, b)) / dx;
      // A cell under a lid lets grains out, and none in: it is a wall for those who come, and what they had is told.
      if (shut && !first && !last && shut[urge > 0 ? b : a]) { stopped[2 * (urge > 0 ? b : a)] += has; continue; }
      thickX[f] = thick; urgeX[f] = urge;
    }
    for (let k = r0; k <= r1; k++) for (let i = a0; i <= a1; i++) {
      const b = k * nx + i, a = b - nx, first = k === 0, last = k === nz;
      thickZ[b] = 0; urgeZ[b] = 0;
      if (first ? !falls[2] : last && !falls[3]) continue;
      const thick = ((first ? 0 : h[a]) + (last ? 0 : h[b])) / 2;
      if (!(thick > LEAST)) continue;
      const before = ((first ? 0 : was[a]) + (last ? 0 : was[b])) / 2, speed = w[b], fa = (k - 1) * row + i, fb = k * row + i;
      const north = last ? carryZ[b] : (carryZ[b] + carryZ[b + nx]) / 2, south = first ? carryZ[b] : (carryZ[a] + carryZ[b]) / 2;
      let has = before * speed - north * (north > 0 || last ? speed : w[b + nx]) + south * (south > 0 && !first ? w[a] : speed);
      const east = ((first ? 0 : carryX[fa + 1]) + (last ? 0 : carryX[fb + 1])) / 2, west = ((first ? 0 : carryX[fa]) + (last ? 0 : carryX[fb])) / 2;
      if (east !== 0) has -= east * (east > 0 || i === nx - 1 ? speed : w[b + 1]);
      if (west !== 0) has += west * (west > 0 && i > 0 ? w[b - 1] : speed);
      const urge = has / thick * per + leanZ - (first ? h[b] : last ? -h[a] : rise(h, a, b)) / dz;
      if (shut && !first && !last && shut[urge > 0 ? b : a]) { stopped[2 * (urge > 0 ? b : a) + 1] += has; continue; }
      thickZ[b] = thick; urgeZ[b] = urge;
    }

    // What rubs takes away as much of it as the grains can bear, against the way they go: all of it, and they stay.
    let e0 = nx, g0 = nz, e1 = -1, g1 = -1;
    const near = (f, thick, urge, g, r, s) => {
      let sum = 0, count = 0;
      if (f >= 0 && thick[f] > 0) { sum += urge[f]; count++; } if (g >= 0 && thick[g] > 0) { sum += urge[g]; count++; }
      if (r >= 0 && thick[r] > 0) { sum += urge[r]; count++; } if (s >= 0 && thick[s] > 0) { sum += urge[s]; count++; }
      return count ? sum / count : 0;
    };
    const o0 = Math.max(0, i0 - 1), o1 = Math.min(nx - 1, i1 + 1), q0 = Math.max(0, k0 - 1), q1 = Math.min(nz - 1, k1 + 1);
    for (let k = q0; k <= q1; k++) for (let i = o0; i <= o1 + 1; i++) {
      const f = k * row + i;
      if (!(thickX[f] > 0)) { u[f] = 0; continue; }
      const b = k * nx + i, a = b - 1, first = i === 0, last = i === nx, along = urgeX[f], hold = first ? rough[b] : last ? rough[a] : (rough[a] + rough[b]) / 2;
      const across = flat ? 0 : near(first ? -1 : a, thickZ, urgeZ, last ? -1 : b, first ? -1 : a + nx, last ? -1 : b + nx), all = Math.sqrt(along * along + across * across);
      let speed = all <= hold * HOLDS ? 0 : tau * gravity * along * (1 - hold / all);
      if (speed > 0 ? first || !last && !(bed[a] + h[a] > bed[b] && h[a] > 0) : speed < 0 && (last || !first && !(bed[b] + h[b] > bed[a] && h[b] > 0))) speed = 0;
      u[f] = speed;
      if (speed !== 0) { const from = Math.max(0, i - 1), to = Math.min(nx - 1, i); if (from < e0) e0 = from; if (to > e1) e1 = to; if (k < g0) g0 = k; if (k > g1) g1 = k; }
    }
    if (!flat) for (let k = q0; k <= q1 + 1; k++) for (let i = o0; i <= o1; i++) {
      const b = k * nx + i;
      if (!(thickZ[b] > 0)) { w[b] = 0; continue; }
      const a = b - nx, first = k === 0, last = k === nz, along = urgeZ[b], hold = first ? rough[b] : last ? rough[a] : (rough[a] + rough[b]) / 2, fa = first ? -1 : (k - 1) * row + i, fb = last ? -1 : k * row + i;
      const across = near(fa, thickX, urgeX, first ? -1 : fa + 1, fb, last ? -1 : fb + 1), all = Math.sqrt(along * along + across * across);
      let speed = all <= hold * HOLDS ? 0 : tau * gravity * along * (1 - hold / all);
      if (speed > 0 ? first || !last && !(bed[a] + h[a] > bed[b] && h[a] > 0) : speed < 0 && (last || !first && !(bed[b] + h[b] > bed[a] && h[b] > 0))) speed = 0;
      w[b] = speed;
      if (speed !== 0) { const from = Math.max(0, k - 1), to = Math.min(nz - 1, k); if (from < g0) g0 = from; if (to > g1) g1 = to; if (i < e0) e0 = i; if (i > e1) e1 = i; }
    }
    return e1 < 0 ? null : [e0, g0, e1, g1];
  }

  const join = (a, b) => a === null ? b : b === null ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const beside = cell => { const i = cell % nx, k = (cell - i) / nx; return [i, k, i, k]; };
  // Grains that come into cells, or go from them, all at once. What comes has no speed; what goes takes its own along.
  function trade(rows, h, u, w) {
    need(Array.isArray(rows) && rows.length <= n, 'exchange');
    let around = null; const seen = new Set(), had = h.slice();
    for (const each of rows) {
      need(plain(each) && Object.keys(each).every(name => name === 'cell' || name === 'volume') && Number.isInteger(each.cell) && each.cell >= 0 && each.cell < n && !seen.has(each.cell) && Number.isFinite(each.volume), 'exchange');
      const {cell, volume} = each, has = h[cell] + volume / area;
      // All that a cell holds may come out as a rounding below nothing; more is what it has not got.
      need(has >= -4 * Number.EPSILON * h[cell] && has <= 1e4, 'exchange: cell ' + cell + ' has not got that much, or room for it');
      seen.add(cell); h[cell] = has > 0 ? has : 0;
      if (volume !== 0) around = join(around, beside(cell));
    }
    if (around === null) return null;
    const slowed = (speeds, f, a, b) => { if (speeds[f] === 0) return; const before = (a < 0 ? 0 : had[a]) + (b < 0 ? 0 : had[b]), after = (a < 0 ? 0 : h[a]) + (b < 0 ? 0 : h[b]); if (after > before) speeds[f] *= before / after; else if (!(after > 0)) speeds[f] = 0; };
    const [i0, k0, i1, k1] = around;
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1 + 1; i++) slowed(u, k * row + i, i === 0 ? -1 : k * nx + i - 1, i === nx ? -1 : k * nx + i);
    for (let k = k0; k <= k1 + 1; k++) for (let i = i0; i <= i1; i++) slowed(w, k * nx + i, k === 0 ? -1 : (k - 1) * nx + i, k === nz ? -1 : k * nx + i);
    return around;
  }

  function next(state, seconds, given = {}) {
    need(finite(seconds, 1e-6, 60) && state.time + seconds > state.time, 'duration');
    only(given, ['exchange', 'lids'], 'what an advance is given');
    const {exchange, lids} = given, time = state.time + seconds;
    need(lids === undefined || lids instanceof Float64Array && lids.length === n && !lids.some(Number.isNaN), 'lids');
    let work = state.awake, substeps = 0, rest = seconds, {h, u, w} = state, covered = false, shut = null;
    if (exchange !== undefined) { h = h.slice(); u = u.slice(); w = w.slice(); work = join(work, trade(exchange, h, u, w)); }
    if (lids || state.closed.includes(1)) {
      shut = new Uint8Array(n);
      if (lids) for (let c = 0; c < n; c++) if (lids[c] <= bed[c] + h[c] + CLOSE) { shut[c] = 1; covered = true; }
      for (let c = 0; c < n; c++) if (shut[c] !== state.closed[c]) work = join(work, beside(c));
    }
    const closed = shut ?? state.closed, stopped = covered ? new Float64Array(2 * n) : null, gone = [0, 0, 0, 0];
    if (work !== null && h === state.h) { h = h.slice(); u = u.slice(); w = w.slice(); }
    // Those who were on their way under a lid when it came down are stopped before they are there.
    if (covered) for (let c = 0; c < n; c++) if (shut[c]) {
      const i = c % nx, k = (c - i) / nx, f = k * row + i;
      if (i > 0 && u[f] > 0) { stopped[2 * c] += (h[c - 1] + h[c]) / 2 * u[f]; u[f] = 0; } if (i < nx - 1 && u[f + 1] < 0) { stopped[2 * c] += (h[c] + h[c + 1]) / 2 * u[f + 1]; u[f + 1] = 0; }
      if (k > 0 && w[c] > 0) { stopped[2 * c + 1] += (h[c - nx] + h[c]) / 2 * w[c]; w[c] = 0; } if (k < nz - 1 && w[c + nx] < 0) { stopped[2 * c + 1] += (h[c] + h[c + nx]) / 2 * w[c + nx]; w[c + nx] = 0; }
    }
    while (work !== null && rest > 0) {
      let fastest = 0;
      const [i0, k0, i1, k1] = work;
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        const c = k * nx + i;
        if (h[c] === 0) continue;
        const wave = Math.sqrt(gravity * h[c]), f = k * row + i;
        let crossed = (Math.max(Math.abs(u[f]), Math.abs(u[f + 1])) + wave) / dx;
        if (!flat) crossed += (Math.max(Math.abs(w[c]), Math.abs(w[c + nx])) + wave) / dz;
        if (crossed > fastest) fastest = crossed;
      }
      const parts = Math.max(1, Math.ceil(rest * fastest / COURANT));
      need(substeps + parts <= MAX_SUBSTEPS, 'it goes too fast for its cells: more than ' + MAX_SUBSTEPS + ' small steps');
      const tau = rest / parts;
      work = small(work, tau, h, u, w, gone, covered ? shut : null, stopped);
      rest = parts === 1 ? 0 : rest - tau; substeps++;
    }
    const went = gone.map(depth => depth * area);
    if (covered) for (let c = 0; c < 2 * n; c++) if (stopped[c] !== 0) stopped[c] *= area;
    return {state: {time, h, u, w, left: state.left.map((sum, k) => sum + went[k]), closed, awake: work},
      told: {time, substeps, moving: work !== null, left: sided(went), ...(covered ? {stopped} : {})}};
  }
  return {n, nx, nz, dx, dz, area, gravity, bed, rough, config, initial: snapshot === undefined ? first : decode(snapshot, checkpointMigration), next, encode, decode};
}

/** Grains over a bed, on a grid of `nx` by `nz` cells: `docs/granular.md`. */
export function createGranularLayer(options) {
  const core = granularCore(options), {n, area, bed} = core;
  let state = core.initial;
  return Object.freeze({
    advance(seconds, given) { const {state: after, told} = core.next(state, seconds, given); state = after; return told; },
    state: () => ({time: state.time, depth: state.h.slice(), speedX: state.u.slice(), speedZ: state.w.slice()}),
    bedElevation: () => bed.slice(),
    volume() { let sum = 0; for (let c = 0; c < n; c++) sum += state.h[c]; return sum * area; },
    left: () => sided(state.left), moving: () => state.awake !== null,
    checkpoint: () => core.encode(state),
  });
}
