// Bodies of a World on grains. The ground gives way under them: they sink until it bears them, leave their mark, push up a rim,
// plough, and are pushed along by what slides against them. The grains are a layer (`granular.js`); the bodies are those of the
// World, whatever else holds them; between the two pass momentum and angular momentum, through a coupling network.
//
// What the ground bears at a place is what the grains above it weigh, times how strong they are (`bearing`): so much straight
// down, less sideways, less still on the way up. Whatever it can bear it holds, without a spring: what rests on it is at rest.
import {createCouplingNetwork} from './coupling-network.js';
import {digest} from './digest.js';
import {granularCore} from './granular.js';
import {LATTICE_QUANTITIES, worldSide} from './lattice-world.js';
import {MOTION_STEP} from './motion.js';
import {placeOf, rowsOf, skinOf, through} from './skins.js';

const fail = message => { throw new RangeError('soft ground: ' + message); };
const finite = (value, least, most) => typeof value === 'number' && value >= least && value <= most, plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, names, label) => { if (!plain(value)) fail('expected ' + label); for (const name of Object.keys(value)) if (!names.includes(name)) fail('unknown field ' + label + '.' + name); };
const vec3 = value => Array.isArray(value) && value.length === 3 && value.every(v => finite(v, -1e7, 1e7));
const LAYER = ['nx', 'nz', 'dx', 'dz', 'depth', 'friction', 'bedElevation', 'open'], NAMES = LATTICE_QUANTITIES.map(({name}) => name);
// What the ground bears sideways, and on the way up, of what it bears straight down: thin plates pushed through five beds of grains
// (Li, Zhang and Goldman 2013, the fit that stands for all of them).
const SIDEWAYS = .37, UPWARDS = .25;
// The search for what the ground pushes with: a few rounds find what holds a body still, to `STILL` of the speed that it would
// have; turns find what slows one that goes on, to `NEAR`.
const ROUNDS = 4, STILL = 1e-7, TURNS = 50, NEAR = 2e-5;

/** The grains, and the hollows that solids make in them, as a side of a network: `given.solids` are those of `World.around`. */
export function groundSide(ground, options = {}) {
  only(options, ['id', 'period'], 'ground side options');
  const {id = 'ground', period = MOTION_STEP} = options, {origin = [0, 0, 0], density = 1600, packing = 0, gravity = 9.81, pull = [0, 0], ...rest} = ground;
  only(rest, LAYER, 'ground');
  if (!vec3(origin) || !finite(density, 1, 25000) || !finite(packing, 0, 1)) fail('invalid origin, density or packing');
  const core = granularCore({...rest, gravity, pull}), {n, nx, nz, dx, dz, area, bed} = core, none = new Float64Array(n);
  // How far below the ground around it each cell has been pressed; what was stopped there, in m³·m/s along x and z; and how much
  // less room the grains take for having been packed closer, in m³.
  const first = {grains: core.initial, pressed: none, stopped: null, packed: 0};

  // Where the solids are in the grains, and where the grains go that were there. A solid that comes down squeezes them out all
  // round it; one that goes along pushes them before it; one that does both, some of each.
  function meet({grains, pressed}, {solids = [], frame = [0, 0, 0], exchange = []}) {
    const lids = new Float64Array(n).fill(Infinity), whose = new Int32Array(n).fill(-1), at = origin.map((v, k) => v - frame[k]);
    let touched = false, packed = 0;
    solids.forEach((solid, s) => {
      if (!solid.shape) return;
      const place = placeOf(solid), {low, high} = place, i0 = Math.max(0, Math.floor((low[0] - at[0]) / dx)), i1 = Math.min(nx - 1, Math.floor((high[0] - at[0]) / dx)), k0 = Math.max(0, Math.floor((low[2] - at[2]) / dz)), k1 = Math.min(nz - 1, Math.floor((high[2] - at[2]) / dz));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        const met = through(place, at[0] + (i + .5) * dx, at[2] + (k + .5) * dz), c = k * nx + i;
        // Ground that is above all of it has closed over it.
        if (met === null || met[1] - at[1] < bed[c] + grains.h[c] + pressed[c] || met[0] - at[1] >= lids[c]) continue;
        lids[c] = met[0] - at[1]; whose[c] = s; touched = true;
      }
    });
    const more = new Float64Array(n), sunk = pressed.slice();
    for (const row of exchange) { if (!plain(row) || !Number.isInteger(row.cell) || row.cell < 0 || row.cell >= n || !Number.isFinite(row.volume)) fail('invalid exchange'); more[row.cell] += row.volume / area; }
    if (touched) {
      const filled = c => lids[c] <= bed[c] + grains.h[c] + 1e-9, foot = new Map();
      for (let c = 0; c < n; c++) if (whose[c] >= 0 && filled(c)) { const {kind, id} = solids[whose[c]], name = kind + ' ' + id; let cells = foot.get(name); if (!cells) foot.set(name, cells = []); cells.push(c); }
      for (const cells of foot.values()) {
        const rim = new Set(); let round = 0;
        for (const c of cells) { const i = c % nx; for (const o of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (o >= 0 && o < n && !filled(o)) rim.add(o); }
        for (const c of cells) {
          const all = bed[c] + grains.h[c] - Math.max(lids[c], bed[c]), out = all * (1 - packing);
          // Nowhere to go: the grains stay where they are, in the solid.
          if (!(all > 0) || rim.size === 0) continue;
          more[c] -= all; sunk[c] += all; packed += (all - out) * area;
          const {velocity: v, spin: w, center: o} = solids[whose[c]], i = c % nx, k = (c - i) / nx;
          let ahead = -1, share = 0;
          if (v) {
            const x = at[0] + (i + .5) * dx - o[0], y = at[1] + lids[c] - o[1], z = at[2] + (k + .5) * dz - o[2], goes = [v[0] + w[1] * z - w[2] * y, v[1] + w[2] * x - w[0] * z, v[2] + w[0] * y - w[1] * x], along = Math.sqrt(goes[0] * goes[0] + goes[2] * goes[2]);
            if (along > 1e-6) {
              // The first open cell on its way.
              share = along / (along + Math.max(0, -goes[1]));
              const stride = .5 / Math.max(Math.abs(goes[0]) / dx, Math.abs(goes[2]) / dz);
              for (let q = 1; ahead < 0; q++) { const a = Math.floor(i + .5 + goes[0] * stride * q / dx), b = Math.floor(k + .5 + goes[2] * stride * q / dz); if (a < 0 || a >= nx || b < 0 || b >= nz) break; if (!filled(b * nx + a)) ahead = b * nx + a; }
            }
          }
          if (ahead >= 0) more[ahead] += out * share; else share = 0;
          round += out * (1 - share);
        }
        if (round > 0) for (const c of rim) more[c] += round / rim.size;
      }
    }
    // Ground that comes back to where it had been pressed out of.
    for (let c = 0; c < n; c++) if (more[c] > 0 && sunk[c] > 0) sunk[c] = Math.max(0, sunk[c] - more[c]);
    const rows = [], level = new Float64Array(n);
    for (let c = 0; c < n; c++) { if (more[c] !== 0) rows.push({cell: c, volume: more[c] * area}); level[c] = bed[c] + Math.max(0, grains.h[c] + more[c]) + sunk[c]; }
    return {nx, nz, dx, dz, at, bed, density, gravity, solids, lids, whose, level, sunk, rows, touched, packed};
  }
  let shown = null;
  function show(state, given = {}) {
    only(given, ['solids', 'frame', 'exchange'], 'what is given to ' + id);
    if (shown?.state !== state || shown.given !== given) {
      const met = meet(state, given), {stopped} = state, swept = [];
      if (stopped) for (let c = 0; c < n; c++) if (met.whose[c] >= 0 && (stopped[2 * c] !== 0 || stopped[2 * c + 1] !== 0)) swept.push(c);
      shown = {state, given, view: {...met, stopped, swept, period, skins: new Map(), borne: new Map()}};
    }
    return shown.view;
  }
  return {
    id, observes: 'ground', period, exchanges: Object.fromEntries(NAMES.map(name => [name, 1])), resolution: {period, nx, nz, dx, dz}, identity: digest(JSON.stringify([core.config, origin, density, packing])),
    initial: () => first, view: show,
    // It is read as it was when the step began: what moves in it does so once in a step.
    foresee: (state, _, since, given) => show(state, given),
    advance(state, _, given) {
      const {rows, lids, sunk, touched, packed} = show(state, given), {state: grains, told} = core.next(state.grains, period, {...(rows.length ? {exchange: rows} : {}), ...(touched ? {lids} : {})});
      const pressed = sunk.slice();
      if (grains.h !== state.grains.h) {
        // What flowed back into a hollow is not pressed any more.
        const before = state.grains.h, more = new Float64Array(n); for (const {cell, volume} of rows) more[cell] = volume / area;
        for (let c = 0; c < n; c++) if (pressed[c] > 0) { const came = grains.h[c] - (before[c] + more[c]); if (came > 0) pressed[c] = Math.max(0, pressed[c] - came); }
      }
      return {grains, pressed, stopped: told.stopped ?? null, packed: state.packed + packed, told};
    },
    told: state => state.told,
    encode: ({grains, pressed, stopped, packed}) => ({grains: Object.fromEntries(Object.entries(core.encode(grains)).map(([name, value]) => [name, ArrayBuffer.isView(value) ? Array.from(value) : value])), pressed: Array.from(pressed), stopped: stopped && Array.from(stopped), packed}),
    decode(saved, mode) {
      only(saved, ['grains', 'pressed', 'stopped', 'packed'], 'checkpoint of ' + id);
      if (!finite(saved.packed, 0, 1e18)) fail('invalid checkpoint');
      const read = (list, count, least, most) => { if (!Array.isArray(list) || list.length !== count || !list.every(value => finite(value, least, most))) fail('invalid checkpoint'); return Float64Array.from(list); };
      return {grains: core.decode(saved.grains, mode), pressed: read(saved.pressed, n, 0, 1e4), stopped: saved.stopped === null ? null : read(saved.stopped, 2 * n, -1e9, 1e9), packed: saved.packed};
    },
    core,
  };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const apply = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
const m67 = new Float64Array(42), used6 = new Int8Array(6);
/** `y` such that `a y = b`, for six numbers and `a` by its lines, put into `y`; what cannot be told is nothing. */
function solve6(a, b, y) {
  let largest = 0;
  for (let l = 0; l < 6; l++) { for (let c = 0; c < 6; c++) { const value = a[6 * l + c]; m67[7 * l + c] = value; largest = Math.max(largest, Math.abs(value)); } m67[7 * l + 6] = b[l]; }
  let taken = 0;
  for (let c = 0; c < 6; c++) {
    let best = -1; for (let l = 0; l < 6; l++) if (!(taken & 1 << l) && (best < 0 || Math.abs(m67[7 * l + c]) > Math.abs(m67[7 * best + c]))) best = l;
    if (!(Math.abs(m67[7 * best + c]) > 1e-9 * largest)) { used6[c] = -1; continue; }
    used6[c] = best; taken |= 1 << best;
    for (let l = 0; l < 6; l++) if (l !== best && m67[7 * l + c] !== 0) { const by = m67[7 * l + c] / m67[7 * best + c]; for (let k = c; k < 7; k++) m67[7 * l + k] -= by * m67[7 * best + k]; }
  }
  for (let c = 0; c < 6; c++) { const l = used6[c]; y[c] = l < 0 ? 0 : m67[7 * l + 6] / m67[7 * l + c]; }
}

/**
 * What the ground does to the bodies that are in it, as a law of a network. The skin of a body is cut in pieces. On each, the
 * ground can push with no more than it bears there, and rub with no more than `grip` times what it pushes with; it gives what is
 * needed, all pieces together, for the body to stop there, or all that it can. It is no spring: nothing is thrown back.
 */
export function bodiesOnGround(options = {}) {
  only(options, ['bearing', 'grip', 'friction'], 'ground contact');
  const {bearing = 40, grip = .5, friction = .6} = options;
  if (!finite(bearing, 1, 1000) || !finite(grip, 0, 10) || !finite(friction, 0, 10)) fail('invalid bearing or grip');
  // What leans on a wall that does not move, of what the grains weigh (Rankine): (1 − sin φ) / (1 + sin φ).
  const lean = (() => { const sine = friction / Math.sqrt(1 + friction * friction); return (1 - sine) / (1 + sine); })();

  // The pieces that are in the ground, so many numbers each: place, way out, what the ground pushes with at least and at most, what
  // it does push with, two rows to work with, and which piece it is.
  let R = new Float64Array(0), count = 0;
  const WAY = 3, LEAST = 6, MOST = 7, PUSH = 8, TRY = 11, WAS = 14, PIECE = 17, WIDE = 18;
  // Numbers that are always there as numbers: a list that is all noughts for a while is another kind of list to an engine.
  const twist6 = new Float64Array(6), sums6 = new Float64Array(6), start6 = new Float64Array(6), before6 = new Float64Array(6), by6 = new Float64Array(6), was6 = new Float64Array(6), at6 = new Float64Array(6), next6 = new Float64Array(6), extra6 = new Float64Array(6);
  const matrix = new Float64Array(36), spinUp = new Float64Array(9);
  // The body in hand: how light it is, how far its skin reaches, and where its pieces end in `R`. What is done many times over is in
  // functions of its own: an engine makes a small one fast long before a large one.
  let light = 0, reach = 0, end = 0;

  // How the body goes after pushes that sum up to this.
  const told = (x, y, z, a, b, c) => {
    sums6[0] = x; sums6[1] = y; sums6[2] = z; sums6[3] = a; sums6[4] = b; sums6[5] = c;
    twist6[0] = start6[0] + x * light; twist6[1] = start6[1] + y * light; twist6[2] = start6[2] + z * light;
    twist6[3] = start6[3] + spinUp[0] * a + spinUp[1] * b + spinUp[2] * c; twist6[4] = start6[4] + spinUp[3] * a + spinUp[4] * b + spinUp[5] * c; twist6[5] = start6[5] + spinUp[6] * a + spinUp[7] * b + spinUp[8] * c;
  };
  const after = () => {
    let x = 0, y = 0, z = 0, a = 0, b = 0, c = 0;
    for (let o = 0; o < end; o += WIDE) { const px = R[o + PUSH], py = R[o + PUSH + 1], pz = R[o + PUSH + 2], rx = R[o], ry = R[o + 1], rz = R[o + 2]; x += px; y += py; z += pz; a += ry * pz - rz * py; b += rz * px - rx * pz; c += rx * py - ry * px; }
    told(x, y, z, a, b, c);
  };
  const size = v => Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]) + reach * (Math.abs(v[3]) + Math.abs(v[4]) + Math.abs(v[5]));
  // No more than it bears along the way out, and no more than grip lets it rub across.
  const within = (o, px, py, pz) => {
    const nx = R[o + WAY], ny = R[o + WAY + 1], nz = R[o + WAY + 2], along = -(px * nx + py * ny + pz * nz), press = Math.min(R[o + MOST], Math.max(R[o + LEAST], along)), tx = px + along * nx, ty = py + along * ny, tz = pz + along * nz, rub = Math.sqrt(tx * tx + ty * ty + tz * tz), keep = rub > grip * press ? grip * press / rub : 1;
    R[o + PUSH] = tx * keep - press * nx; R[o + PUSH + 1] = ty * keep - press * ny; R[o + PUSH + 2] = tz * keep - press * nz;
  };

  /** Finds the pieces of a skin that are in the ground, and what it bears on each. Returns how deep the deepest is. */
  function gather({nx, nz, dx, dz, at, level, lids, density, gravity}, {places, ways, areas, bends}, now, dt) {
    const [qx, qy, qz, qw] = now.rotation, r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy - qw * qz), r02 = 2 * (qx * qz + qw * qy), r10 = 2 * (qx * qy + qw * qz), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qw * qx), r20 = 2 * (qx * qz - qw * qy), r21 = 2 * (qy * qz + qw * qx), r22 = 1 - 2 * (qx * qx + qy * qy);
    const weight = density * gravity * dt, [cx, cy, cz] = now.center, [vx, vy, vz] = now.velocity, [sx, sy, sz] = now.spin, [gx0, gy0, gz0] = at;
    let deepest = 0, stirred = 0; count = 0;
    for (let e = 0; e < areas.length; e++) {
      const a = places[3 * e], b = places[3 * e + 1], c = places[3 * e + 2], ry = r10 * a + r11 * b + r12 * c, rx = r00 * a + r01 * b + r02 * c, rz = r20 * a + r21 * b + r22 * c, falls = vy + sz * rx - sx * rz, y = cy + ry - gy0 + falls * dt / 2, gx = (cx + rx - gx0) / dx, gz = (cz + rz - gz0) / dz;
      if (!(gx >= 0 && gx <= nx && gz >= 0 && gz <= nz)) continue;
      const u = Math.max(0, Math.min(nx - 1, gx - .5)), v = Math.max(0, Math.min(nz - 1, gz - .5)), i0 = Math.floor(u), k0 = Math.floor(v), i1 = Math.min(nx - 1, i0 + 1), k1 = Math.min(nz - 1, k0 + 1), fu = u - i0, fv = v - k0;
      const top = (level[k0 * nx + i0] * (1 - fu) + level[k0 * nx + i1] * fu) * (1 - fv) + (level[k1 * nx + i0] * (1 - fu) + level[k1 * nx + i1] * fu) * fv, d = ways[3 * e], f = ways[3 * e + 1], g = ways[3 * e + 2], ny = r10 * d + r11 * f + r12 * g;
      // As it is in the middle of the step. A piece that is half in counts for the half that is: `tall` is half of its height.
      const deep = top - y, tall = .5 * Math.sqrt(areas[e] * Math.max(0, 1 - ny * ny)) + bends[e] * Math.abs(ny);
      if (deep <= -tall || deep <= 0 && tall === 0) continue;
      const wet = deep >= tall ? 1 : (deep + tall) / (2 * tall), over = ny > 1e-9;
      // Nothing lies on what looks up, unless the ground has closed over it.
      if (over && lids[Math.min(nz - 1, Math.floor(gz)) * nx + Math.min(nx - 1, Math.floor(gx))] !== Infinity) continue;
      const wayX = r00 * d + r01 * f + r02 * g, wayZ = r20 * d + r21 * f + r22 * g, load = weight * areas[e] * wet * (wet === 1 ? deep : (deep + tall) / 2);
      if (deep + tall > deepest) deepest = deep + tall;
      // The way that it goes, as it would without the ground; and how fast it goes into it now.
      const wx = start6[4] * rz - start6[5] * ry + start6[0], wy = start6[5] * rx - start6[3] * rz + start6[1], wz = start6[3] * ry - start6[4] * rx + start6[2], fast = wx * wx + wy * wy + wz * wz, steep = fast > 0 ? wy * wy / fast : 1;
      const share = wy <= 0 ? SIDEWAYS + (1 - SIDEWAYS) * steep : SIDEWAYS + (UPWARDS - SIDEWAYS) * steep, into = Math.max(0, wayX * (vx + sy * rz - sz * ry) + ny * falls + wayZ * (vz + sx * ry - sy * rx)), stir = density * areas[e] * wet * into;
      const o = WIDE * count++, least = load * (over ? 1 : lean);
      R[o] = rx; R[o + 1] = ry; R[o + 2] = rz; R[o + WAY] = wayX; R[o + WAY + 1] = ny; R[o + WAY + 2] = wayZ; R[o + LEAST] = least; R[o + MOST] = share * bearing * load; R[o + TRY] = stir * into * dt; stirred += stir;
      R[o + PIECE] = e;
    }
    // The grains in its way have to be set going, and slow it down by as much as they get: less and less in the course of the step.
    for (let o = 0, slower = 1 / (1 + stirred * dt * light); o < WIDE * count; o += WIDE) R[o + MOST] = Math.max(R[o + LEAST], R[o + MOST] + R[o + TRY] * slower);
    return deepest;
  }

  /**
   * Those pieces that can still give more, or less, share what is left of the motion, each as much as it can bear; what this asks
   * too much of is held to what it can, and does not count in the next round. A piece that slides rubs with all that its grip
   * allows, against the way it goes, and so the more, the more it is pressed.
   */
  function share() {
    const before = before6; before.set(twist6); matrix.fill(0); let any = false, slid = false;
    for (let o = 0; o < end; o += WIDE) {
      const rx = R[o], ry = R[o + 1], rz = R[o + 2], nx = R[o + WAY], ny = R[o + WAY + 1], nz = R[o + WAY + 2], low = R[o + LEAST], most = R[o + MOST], px = R[o + PUSH], py = R[o + PUSH + 1], pz = R[o + PUSH + 2];
      const x = before[4] * rz - before[5] * ry + before[0], y = before[5] * rx - before[3] * rz + before[1], z = before[3] * ry - before[4] * rx + before[2], inward = x * nx + y * ny + z * nz, press = -(px * nx + py * ny + pz * nz);
      const free = inward > 0 ? press < most * (1 - 1e-12) : inward < 0 && press > low * (1 + 1e-12), tx = x - inward * nx, ty = y - inward * ny, tz = z - inward * nz, across = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const ux = px + press * nx, uy = py + press * ny, uz = pz + press * nz, slides = across > 0 && Math.sqrt(ux * ux + uy * uy + uz * uz) >= grip * press * (1 - 1e-9) && ux * tx + uy * ty + uz * tz <= 0;
      const hard = R[o + TRY] = free ? most - low : 0; let soft = 0, sx = 0, sy = 0, sz = 0;
      if (slides) {
        sx = grip * tx / across; sy = grip * ty / across; sz = grip * tz / across; slid = true;
        R[o + PUSH] = -press * (nx + sx); R[o + PUSH + 1] = -press * (ny + sy); R[o + PUSH + 2] = -press * (nz + sz);
      } else soft = .9 * grip * (free ? hard * (across > inward ? Math.max(0, inward) / across : 1) : press);
      R[o + TRY + 1] = soft; R[o + WAS] = sx; R[o + WAS + 1] = sy; R[o + WAS + 2] = sz;
      if (!(hard > 0 || soft > 0)) continue;
      any = true;
      for (let c = 0; c < 6; c++) {
        // The speed at this place when the body has nothing but its `c`th, and what the piece answers.
        const vx = c === 0 ? 1 : c === 4 ? rz : c === 5 ? -ry : 0, vy = c === 1 ? 1 : c === 5 ? rx : c === 3 ? -rz : 0, vz = c === 2 ? 1 : c === 3 ? ry : c === 4 ? -rx : 0, along = vx * nx + vy * ny + vz * nz, more = (hard - soft) * along, by = hard * along, fx = soft * vx + more * nx + by * sx, fy = soft * vy + more * ny + by * sy, fz = soft * vz + more * nz + by * sz;
        matrix[c] += fx; matrix[6 + c] += fy; matrix[12 + c] += fz; matrix[18 + c] += ry * fz - rz * fy; matrix[24 + c] += rz * fx - rx * fz; matrix[30 + c] += rx * fy - ry * fx;
      }
    }
    if (slid) after();
    if (any) {
      for (let c = 0; c < 6; c++) {
        const a = matrix[18 + c], b = matrix[24 + c], d = matrix[30 + c];
        for (let k = 0; k < 3; k++) { matrix[6 * k + c] *= light; matrix[6 * (k + 3) + c] = spinUp[3 * k] * a + spinUp[3 * k + 1] * b + spinUp[3 * k + 2] * d; }
      }
      const by = by6; solve6(matrix, twist6, by);
      for (let o = 0; o < end; o += WIDE) {
        const hard = R[o + TRY], soft = R[o + TRY + 1]; if (!(hard > 0 || soft > 0)) continue;
        const rx = R[o], ry = R[o + 1], rz = R[o + 2], nx = R[o + WAY], ny = R[o + WAY + 1], nz = R[o + WAY + 2], x = by[4] * rz - by[5] * ry + by[0], y = by[5] * rx - by[3] * rz + by[1], z = by[3] * ry - by[4] * rx + by[2], along = x * nx + y * ny + z * nz, more = (hard - soft) * along;
        const sx = R[o + WAS], sy = R[o + WAS + 1], sz = R[o + WAS + 2], px = R[o + PUSH], py = R[o + PUSH + 1], pz = R[o + PUSH + 2];
        if (sx !== 0 || sy !== 0 || sz !== 0) { const press = Math.min(R[o + MOST], Math.max(R[o + LEAST], hard * along - (px * nx + py * ny + pz * nz))); R[o + PUSH] = -press * (nx + sx); R[o + PUSH + 1] = -press * (ny + sy); R[o + PUSH + 2] = -press * (nz + sz); }
        else within(o, px - soft * x - more * nx, py - soft * y - more * ny, pz - soft * z - more * nz);
      }
      after();
    }
  }

  /** How much of a speed comes back when each piece pushes against it with all that it bears: the most, by a few powers. */
  function stiffness() {
    const v = was6, next = next6; let stiff = 0;
    v[0] = 1; v[1] = .8; v[2] = .6; v[3] = .5 / reach; v[4] = .7 / reach; v[5] = .3 / reach;
    for (let k = 0; k < 16; k++) {
      let x = 0, y = 0, z = 0, a = 0, b = 0, c = 0;
      for (let o = 0; o < end; o += WIDE) { const rx = R[o], ry = R[o + 1], rz = R[o + 2], most = R[o + MOST], p = most * (v[4] * rz - v[5] * ry + v[0]), q = most * (v[5] * rx - v[3] * rz + v[1]), r = most * (v[3] * ry - v[4] * rx + v[2]); x += p; y += q; z += r; a += ry * r - rz * q; b += rz * p - rx * r; c += rx * q - ry * p; }
      next[0] = x * light; next[1] = y * light; next[2] = z * light;
      for (let k = 0; k < 3; k++) next[3 + k] = spinUp[3 * k] * a + spinUp[3 * k + 1] * b + spinUp[3 * k + 2] * c;
      const long = size(next) / size(v), less = 1 / size(next);
      if (long > stiff) stiff = long;
      for (let k = 0; k < 6; k++) v[k] = next[k] * less;
    }
    return stiff;
  }

  /** Each piece against the speed that is left at its place, all of them at once. Returns by how much that went too far, if it did. */
  function turnAll(step, on) {
    const v0 = at6[0], v1 = at6[1], v2 = at6[2], v3 = at6[3], v4 = at6[4], v5 = at6[5]; let against = 0, sx = 0, sy = 0, sz = 0, sa = 0, sb = 0, sc = 0;
    for (let o = 0; o < end; o += WIDE) {
      const rx = R[o], ry = R[o + 1], rz = R[o + 2], nx = R[o + WAY], ny = R[o + WAY + 1], nz = R[o + WAY + 2], low = R[o + LEAST], most = R[o + MOST], by = step * most, ox = R[o + PUSH], oy = R[o + PUSH + 1], oz = R[o + PUSH + 2];
      const x = ox + on * (ox - R[o + TRY]), y = oy + on * (oy - R[o + TRY + 1]), z = oz + on * (oz - R[o + TRY + 2]), ax = x - by * (v4 * rz - v5 * ry + v0), ay = y - by * (v5 * rx - v3 * rz + v1), az = z - by * (v3 * ry - v4 * rx + v2);
      const along = -(ax * nx + ay * ny + az * nz), press = along < low ? low : along > most ? most : along, tx = ax + along * nx, ty = ay + along * ny, tz = az + along * nz, rub = tx * tx + ty * ty + tz * tz, rough = grip * press, keep = rub > rough * rough ? rough / Math.sqrt(rub) : 1;
      const px = tx * keep - press * nx, py = ty * keep - press * ny, pz = tz * keep - press * nz;
      if (by > 0) against += ((x - px) * (px - ox) + (y - py) * (py - oy) + (z - pz) * (pz - oz)) / by;
      R[o + TRY] = ox; R[o + TRY + 1] = oy; R[o + TRY + 2] = oz; R[o + PUSH] = px; R[o + PUSH + 1] = py; R[o + PUSH + 2] = pz;
      sx += px; sy += py; sz += pz; sa += ry * pz - rz * py; sb += rz * px - rx * pz; sc += rx * py - ry * px;
    }
    sums6[0] = sx; sums6[1] = sy; sums6[2] = sz; sums6[3] = sa; sums6[4] = sb; sums6[5] = sc;
    return against;
  }
  /** The push of the ground on one body in `dt` seconds and its turn about the middle, or null if none of it is in the ground. */
  function pushes(ground, body, skin, dt, extra) {
    const {mass, inverse, now, drift, twist} = body, {areas, pushed} = skin;
    light = 1 / mass; reach = skin.reach;
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) spinUp[3 * k + c] = inverse[k][c];
    const turnUp = apply(inverse, [extra[3], extra[4], extra[5]]);
    for (let k = 0; k < 3; k++) { start6[k] = now.velocity[k] + drift[k] * dt + extra[k] * light; start6[k + 3] = now.spin[k] + twist[k] * dt + turnUp[k]; }
    if (R.length < WIDE * areas.length) R = new Float64Array(WIDE * areas.length);
    const deepest = gather(ground, skin, now, dt);
    if (count === 0) return null;
    // It begins with what each was pushed with a moment ago, in the same step of the World.
    const fast = size(start6) + ground.gravity * dt, enough = STILL * fast;
    end = WIDE * count;
    for (let o = 0; o < end; o += WIDE) { const e = 3 * R[o + PIECE]; within(o, pushed[e], pushed[e + 1], pushed[e + 2]); }
    after();
    let turns = 0, done = size(twist6) <= enough, last = Infinity;
    for (let round = 0; round < ROUNDS && !done; round++) {
      share(); turns++;
      let moved = 0; for (let k = 0; k < 6; k++) moved += Math.abs(twist6[k] - before6[k]) * (k < 3 ? 1 : reach);
      done = size(twist6) <= enough || moved <= enough;
      if (moved > .1 * last) break;
      last = moved;
    }
    // What that does not settle, a piece that is held one time and free the next, is settled turn after turn: each piece against the
    // speed that is left at its place, until nothing changes (Nesterov's descent, begun anew whenever it goes too far).
    if (!done) {
      // `TRY` is what each was pushed with a turn ago. What is tried next goes on as it went, by `on`: so does the speed that comes of it.
      const step = 1 / (1.2 * stiffness()), was = was6; was.set(twist6);
      for (let o = 0; o < end; o += WIDE) for (let k = 0; k < 3; k++) R[o + TRY + k] = R[o + PUSH + k];
      for (let turn = 0, pace = 1, on = 0; turn < TURNS; turn++) {
        for (let k = 0; k < 6; k++) at6[k] = twist6[k] + on * (twist6[k] - was[k]);
        const against = turnAll(step, on);
        for (let k = 0; k < 6; k++) was[k] = twist6[k];
        told(sums6[0], sums6[1], sums6[2], sums6[3], sums6[4], sums6[5]); turns++;
        let moved = 0; for (let k = 0; k < 6; k++) moved += Math.abs(twist6[k] - was[k]) * (k < 3 ? 1 : reach);
        if (moved <= NEAR * fast) break;
        if (against > 0) { pace = 1; on = 0; } else { const next = (1 + Math.sqrt(1 + 4 * pace * pace)) / 2; on = (pace - 1) / next; pace = next; }
      }
    }
    pushed.fill(0);
    for (let o = 0; o < end; o += WIDE) for (let k = 0; k < 3; k++) pushed[3 * R[o + PIECE] + k] = R[o + PUSH + k];
    return {push: [sums6[0], sums6[1], sums6[2]], turn: [sums6[3], sums6[4], sums6[5]], deepest, turns, pieces: count};
  }

  /** The skin of all the parts of a body, about its middle and as it was turned when the step began. */
  function skinAbout(parts, center, rotation) {
    const cut = parts.map(({shape}) => skinOf(shape)), one = parts[0];
    // One solid that is all of the body, and turns about its own middle: nothing is to be moved.
    if (parts.length === 1 && one.position.every((v, k) => v === center[k]) && one.rotation.every((v, k) => v === rotation[k])) {
      const {places, areas} = cut[0]; let reach = 0;
      for (let e = 0; e < areas.length; e++) reach = Math.max(reach, places[3 * e] * places[3 * e] + places[3 * e + 1] * places[3 * e + 1] + places[3 * e + 2] * places[3 * e + 2]);
      return {...cut[0], reach: Math.sqrt(reach), pushed: new Float64Array(3 * areas.length)};
    }
    const count = cut.reduce((sum, {areas}) => sum + areas.length, 0), places = new Float64Array(3 * count), ways = new Float64Array(3 * count), areas = new Float64Array(count), bends = new Float64Array(count), mine = rowsOf(rotation);
    let e = 0, reach = 0;
    cut.forEach((skin, p) => {
      const {position, rotation: turn} = parts[p], its = rowsOf(turn), far = minus(position, center), [m00, m01, m02, m10, m11, m12, m20, m21, m22] = [0, 1, 2].flatMap(a => [0, 1, 2].map(b => mine[0][a] * its[0][b] + mine[1][a] * its[1][b] + mine[2][a] * its[2][b])), [tx, ty, tz] = [0, 1, 2].map(a => mine[0][a] * far[0] + mine[1][a] * far[1] + mine[2][a] * far[2]);
      areas.set(skin.areas, e); bends.set(skin.bends, e);
      for (let q = 0, all = skin.areas.length; q < all; q++, e++) {
        const a = skin.places[3 * q], b = skin.places[3 * q + 1], c = skin.places[3 * q + 2], x = m00 * a + m01 * b + m02 * c + tx, y = m10 * a + m11 * b + m12 * c + ty, z = m20 * a + m21 * b + m22 * c + tz, d = skin.ways[3 * q], f = skin.ways[3 * q + 1], g = skin.ways[3 * q + 2], long = x * x + y * y + z * z;
        places[3 * e] = x; places[3 * e + 1] = y; places[3 * e + 2] = z; ways[3 * e] = m00 * d + m01 * f + m02 * g; ways[3 * e + 1] = m10 * d + m11 * f + m12 * g; ways[3 * e + 2] = m20 * d + m21 * f + m22 * g;
        if (long > reach) reach = long;
      }
    });
    return {places, ways, areas, bends, reach: Math.sqrt(reach), pushed: new Float64Array(3 * count)};
  }

  return {
    id: 'bodies-on-ground/1/' + digest(JSON.stringify([bearing, grip, friction])), reads: ['ground', 'bodies'],
    exchange(ground, bodies, dt, intoGround, intoBodies) {
      const {solids, skins, borne, stopped, swept, whose, nx, dx, dz, at, bed, level, lids, density, period} = ground, names = new Map();
      solids.forEach((solid, s) => { if (solid.kind === 'body' && solid.shape) names.set(solid.id, [...names.get(solid.id) ?? [], s]); });
      const given = new Map();
      // What slid against a solid and was stopped there in the last step goes over to it in this one, bit by bit.
      for (const c of swept) {
        const {id, kind} = solids[whose[c]]; if (kind !== 'body') continue;
        const push = [density * stopped[2 * c] * dt / period, 0, density * stopped[2 * c + 1] * dt / period], i = c % nx, place = [at[0] + (i + .5) * dx, at[1] + (Math.max(lids[c], bed[c]) + level[c]) / 2, at[2] + ((c - i) / nx + .5) * dz], sum = given.get(id) ?? {push: [0, 0, 0], round: [0, 0, 0]};
        given.set(id, {push: plus(sum.push, push), round: plus(sum.round, cross(place, push))});
      }
      for (const [id, parts] of names) {
        const k = bodies.find(id);
        if (k < 0) continue;
        const body = bodies.home(k), {center, rotation, now} = body;
        if (!skins.has(id)) skins.set(id, skinAbout(parts.map(s => solids[s]), center, rotation));
        const slid = given.get(id), extra = extra6;
        if (slid) { extra.set(slid.push); extra.set(minus(slid.round, cross(now.center, slid.push)), 3); } else extra.fill(0);
        const found = pushes(ground, body, skins.get(id), dt, extra);
        if (!found && !slid) continue;
        const push = plus(found?.push ?? [0, 0, 0], extra), round = plus(plus(found?.turn ?? [0, 0, 0], extra.subarray(3)), cross(now.center, push));
        for (let c = 0; c < 3; c++) { intoBodies.momentum[3 * k + c] += push[c]; intoGround.momentum[c] -= push[c]; intoBodies['angular momentum'][3 * k + c] += round[c]; intoGround['angular momentum'][c] -= round[c]; }
        const sum = borne.get(id) ?? {push: [0, 0, 0], round: [0, 0, 0], deepest: 0, turns: 0, pieces: 0};
        borne.set(id, {push: plus(sum.push, push), round: plus(sum.round, minus(round, cross(center, push))), deepest: Math.max(sum.deepest, found?.deepest ?? 0), turns: sum.turns + (found?.turns ?? 0), pieces: Math.max(sum.pieces, found?.pieces ?? 0)});
      }
    },
  };
}

/** Grains under the bodies of a World: `docs/granular.md`. Only it steps the World, and both go on together or not at all. */
export function createSoftGround(world, config, options = {}) {
  only(config, [...LAYER, 'origin', 'density', 'packing', 'bearing', 'grip', 'steps', 'targets', 'excludeBodyIds'], 'ground');
  const {bearing, grip, steps = 8, targets = ['bodies', 'actors'], excludeBodyIds = [], ...rest} = config, [pullX, down, pullZ] = world.gravity;
  if (!Number.isInteger(steps) || steps < 1 || steps > 64) fail('a step of the World has 1 to 64 of the ground');
  if (!(down < 0)) fail('a World whose weight goes down');
  if (!Array.isArray(targets) || !targets.length || !targets.every(name => ['bodies', 'actors'].includes(name))) fail('targets are bodies, actors or both');
  if (typeof rest.friction !== 'number') fail('one friction for all the ground');
  const side = groundSide({...rest, gravity: -down, pull: [pullX, pullZ]}), {core} = side, {n, nx, nz, dx, dz, area, bed} = core, origin = rest.origin ?? [0, 0, 0];
  const network = createCouplingNetwork({dt: MOTION_STEP / steps, quantities: LATTICE_QUANTITIES, scheme: 'foreseen', sides: [side, worldSide(world, {pace: steps, foretold: true})],
    links: [{between: ['ground', 'world'], quantities: NAMES, law: bodiesOnGround({...(bearing === undefined ? {} : {bearing}), ...(grip === undefined ? {} : {grip}), friction: rest.friction})}]}, options);
  const low = bed.reduce((least, value) => Math.min(least, value), Infinity), highest = () => { const {grains, pressed} = network.peek('ground'); let most = -Infinity; for (let c = 0; c < n; c++) most = Math.max(most, bed[c] + grains.h[c] + pressed[c]); return most; };
  const sums = depths => { let sum = 0; for (let c = 0; c < n; c++) sum += depths[c]; return sum * area; };
  return Object.freeze({
    manifest: network.manifest,
    get tick() { return network.tick; },
    /** One step of the World on its ground. `commands` and `options` are those of `World.step`; `exchange` pours grains, or digs. */
    step(commands = [], options = {}, given = {}) {
      only(given, ['exchange'], 'what the ground is given');
      const frame = world.origin, top = highest(), half = [nx * dx / 2, (top - low) / 2 + .01, nz * dz / 2], center = [origin[0] + half[0] - frame[0], origin[1] + (top + low) / 2 - frame[1], origin[2] + half[2] - frame[2]];
      const {solids} = world.around({center, halfExtents: half, within: MOTION_STEP, targets, ...(excludeBodyIds.length ? {excludeBodyIds} : {})}), hands = {ground: {solids, frame, ...(given.exchange ? {exchange: given.exchange} : {})}, world: {commands, options}};
      const {borne} = side.view(network.peek('ground'), hands.ground), {told} = network.advance(network.tick, {given: hands});
      return {tick: network.tick, receipt: told.world, ground: told.ground,
        bodies: Object.fromEntries(Array.from(borne, ([id, {push, round, deepest, turns, pieces}]) => [id, {force: push.map(v => v / MOTION_STEP), torque: round.map(v => v / MOTION_STEP), depth: deepest, turns, pieces}]))};
    },
    /** m, cell by cell: the depth of the grains, and how far each cell has been pressed below the ground around it. */
    state() { const {grains, pressed} = network.peek('ground'); return {time: grains.time, depth: grains.h.slice(), pressed: pressed.slice(), speedX: grains.u.slice(), speedZ: grains.w.slice()}; },
    bedElevation: () => bed.slice(), volume: () => sums(network.peek('ground').grains.h), packed: () => network.peek('ground').packed, moving: () => network.peek('ground').grains.awake !== null,
    report: () => network.report(), checkpoint: () => network.checkpoint(), dispose: () => network.dispose(),
  });
}
