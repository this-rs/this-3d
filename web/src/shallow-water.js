const MAX_CELLS = 4096;
const MAX_SUBSTEPS = 256;
const MIN_DEPTH = 1e-6;
const MAX_DEPTH = 1e4;
const MAX_SPEED = 1e3;
const MAX_BED_ELEVATION = 1e4;
const CFL = 0.45;
const MAX_CELL_IMPULSES = 256;
const MAX_CELL_IMPULSE = 1e9;

function requireRange(valid, field) {
  if (!valid) throw new RangeError('Invalid shallow-water ' + field);
}

function bounded(value, lo, hi) {
  return Number.isFinite(value) && value >= lo && value <= hi;
}

function readCells(input, n, field) {
  requireRange((Array.isArray(input) || input instanceof Float64Array) && input.length === n, field);
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const value = input[i];
    requireRange(Number.isFinite(value), field + '[' + i + ']');
    values[i] = value;
  }
  return values;
}

// One unit-width Saint-Venant reach. Conservative
// finite volumes, local Lax–Friedrichs flux, globally limited substep.
export function createShallowWater1D(options) {
  const { cellWidth, gravity = 9.81, boundary = 'periodic', allowDry = false,
    bedElevation, depth: initialDepth, discharge: initialDischarge } = options ?? {};
  const n = initialDepth?.length;
  requireRange(Number.isInteger(n) && bounded(n, 3, MAX_CELLS), 'cell count');
  requireRange(bounded(cellWidth, .001, 1e4), 'cellWidth');
  requireRange(bounded(gravity, .001, 100), 'gravity');
  requireRange(boundary === 'periodic' || boundary === 'reflecting', 'boundary');
  requireRange(typeof allowDry === 'boolean', 'allowDry');
  const reflecting = boundary === 'reflecting';
  const authoredBed = bedElevation === undefined ? undefined : readCells(bedElevation, n, 'bedElevation');
  if (authoredBed) for (const z of authoredBed) {
    requireRange(bounded(z, -MAX_BED_ELEVATION, MAX_BED_ELEVATION), 'bed elevation bounds');
  }
  // An omitted or constant datum takes exactly the same homogeneous path.
  const bed = authoredBed?.some(z => z !== authoredBed[0]) ? authoredBed : undefined;
  const pressure = h => .5 * gravity * h ** 2;

  let depth = readCells(initialDepth, n, 'depth');
  let discharge = initialDischarge === undefined ? new Float64Array(n) : readCells(initialDischarge, n, 'discharge');
  const validateCell = allowDry
    ? (h, q) => requireRange(bounded(h, 0, MAX_DEPTH) && (h === 0 ? q === 0 :
      bounded(q / h, -MAX_SPEED, MAX_SPEED)), 'state bounds (nonnegative depth and admissible discharge)')
    : (h, q) => requireRange(bounded(h, MIN_DEPTH, MAX_DEPTH) &&
      bounded(q / h, -MAX_SPEED, MAX_SPEED), 'state bounds (wet depth and speed)');
  for (let i = 0; i < n; i++) validateCell(depth[i], discharge[i]);
  let time = 0, advancing = false;

  function state() {
    return { time, depth: depth.slice(), discharge: discharge.slice() };
  }

  function stageImpulses(source) {
    if(source===undefined)return discharge;
    requireRange(source&&typeof source==='object'&&!Array.isArray(source)&&
      Object.keys(source).every(key=>['atTime','density','impulses'].includes(key)), 'impulse options');
    const {atTime,density,impulses}=source;
    requireRange(atTime===time, 'impulse time (stale or invalid)');
    requireRange(bounded(density,1,25_000), 'impulse density');
    requireRange(Array.isArray(impulses), 'cell impulse count');
    const count=impulses.length;
    requireRange(Number.isInteger(count)&&count>=1&&count<=Math.min(n,MAX_CELL_IMPULSES),
      'cell impulse count');
    const staged=discharge.slice(), seen=new Set(), massFactor=density*cellWidth;
    // Inspect exactly the declared slots, never an overridable iterator or a
    // length that can grow while a host-supplied property is being read.
    for(let i=0;i<count;i++){
      const entry=impulses[i];
      requireRange(entry&&typeof entry==='object'&&!Array.isArray(entry)&&
        Object.keys(entry).every(key=>key==='cell'||key==='impulse'), 'cell impulse');
      const {cell,impulse}=entry;
      requireRange(Number.isInteger(cell)&&cell>=0&&cell<n&&!seen.has(cell), 'cell impulse index');
      requireRange(bounded(impulse,-MAX_CELL_IMPULSE,MAX_CELL_IMPULSE), 'cell impulse magnitude');
      requireRange(depth[cell]>=MIN_DEPTH, 'cell impulse requires a wet cell');
      const candidate=staged[cell]+impulse/massFactor;
      validateCell(depth[cell],candidate);
      staged[cell]=candidate;
      seen.add(cell);
    }
    return staged;
  }

  function advance(seconds,source) {
    requireRange(!advancing,'reentrant advance');
    advancing=true;
    try{return advanceStep(seconds,source);}
    finally{advancing=false;}
  }

  function advanceStep(seconds,source) {
    requireRange(bounded(seconds, 1e-9, 60), 'duration');
    const end = time + seconds;
    requireRange(Number.isFinite(end) && end > time, 'clock');
    let h = depth, q = stageImpulses(source);
    let hNext = new Float64Array(n), qNext = new Float64Array(n);
    let hOther = new Float64Array(n), qOther = new Float64Array(n);
    const c = new Float64Array(n), f = new Float64Array(n);
    const hf = new Float64Array(n), qf = new Float64Array(n);
    const velocity = bed ? new Float64Array(n) : undefined;
    // The momentum flux has one pressure correction for each adjacent cell.
    const qfRight = bed ? new Float64Array(n) : qf;
    let elapsed = 0, substeps = 0;
    while (elapsed < seconds) {
      requireRange(substeps < MAX_SUBSTEPS, 'CFL substep budget');
      let fastest = 0;
      for (let i = 0; i < n; i++) {
        const u = allowDry && h[i] === 0 ? 0 : q[i] / h[i];
        if (velocity) velocity[i] = u;
        c[i] = Math.abs(u) + Math.sqrt(gravity * h[i]);
        f[i] = q[i] * u + .5 * gravity * h[i] ** 2;
        fastest = Math.max(fastest, c[i]);
      }
      const remaining = seconds - elapsed;
      const dt = fastest === 0 ? remaining : Math.min(remaining, CFL * cellWidth / fastest);
      const ratio = dt / cellWidth;
      for (let i = 0; i < (reflecting ? n - 1 : n); i++) {
        const j = (i + 1) % n;
        if (!bed) {
          const a = Math.max(c[i], c[j]);
          hf[i] = .5 * (q[i] + q[j] - a * (h[j] - h[i]));
          qf[i] = .5 * (f[i] + f[j] - a * (q[j] - q[i]));
        } else {
          // Reconstruct against the higher face bed (Audusse et al. 2004).
          // Subtract the nonnegative bed rise first to avoid datum cancellation.
          const rise = bed[j] - bed[i];
          const hL = Math.max(0, h[i] - Math.max(0, rise));
          const hR = Math.max(0, h[j] - Math.max(0, -rise));
          const qL = hL * velocity[i], qR = hR * velocity[j];
          const a = Math.max(Math.abs(velocity[i]) + Math.sqrt(gravity * hL),
            Math.abs(velocity[j]) + Math.sqrt(gravity * hR));
          hf[i] = .5 * (qL + qR - a * (hR - hL));
          const pL = pressure(hL), pR = pressure(hR);
          const momentum = .5 * (qL * velocity[i] + pL + qR * velocity[j] + pR - a * (qR - qL));
          qf[i] = momentum - pL + pressure(h[i]);
          qfRight[i] = momentum - pR + pressure(h[j]);
        }
      }
      // A wall has a ghost cell with the adjacent depth and opposite
      // discharge. Its mass flux is zero; momentum flux is not zero.
      const leftWallMomentum = reflecting ? f[0] - c[0] * q[0] : 0;
      if (reflecting) {
        hf[n - 1] = 0;
        qf[n - 1] = f[n - 1] + c[n - 1] * q[n - 1];
      }
      for (let i = 0; i < n; i++) {
        const left = (i + n - 1) % n;
        const wallOnLeft = reflecting && i === 0;
        hNext[i] = h[i] - ratio * (hf[i] - (wallOnLeft ? 0 : hf[left]));
        qNext[i] = q[i] - ratio * (qf[i] - (wallOnLeft ? leftWallMomentum : qfRight[left]));
        validateCell(hNext[i], qNext[i]);
      }
      h = hNext; q = qNext;
      [hNext, hOther] = [hOther, hNext];
      [qNext, qOther] = [qOther, qNext];
      elapsed = dt === remaining ? seconds : elapsed + dt;
      substeps++;
    }
    depth = h;
    discharge = q;
    time = end;
    return { time, substeps };
  }

  return Object.freeze({ state, advance });
}
