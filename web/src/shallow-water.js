import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {createWaterScheme,exchangeWater,readRub} from './water-scheme.js';

const MAX_CELLS = 4096;
const MAX_SUBSTEPS = 256;
const MIN_DEPTH = 1e-6;
const MAX_DEPTH = 1e4;
const MAX_SPEED = 1e3;
const MAX_BED_ELEVATION = 1e4;
const CFL = 0.45;
const MAX_CELL_IMPULSE = 1e9;
const CHECKPOINT_FORMAT = 'this-3d.shallow-water/1';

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
  const { cellWidth, gravity = 9.81, boundary = 'periodic', allowDry = false, order = 1, friction, pull = 0,
    bedElevation, bedMotion, depth: initialDepth, discharge: initialDischarge, snapshot, checkpointMigration } = options ?? {};
  const n = initialDepth?.length;
  requireRange(Number.isInteger(n) && bounded(n, 3, MAX_CELLS), 'cell count');
  requireRange(bounded(cellWidth, .001, 1e4), 'cellWidth');
  requireRange(bounded(gravity, .001, 100), 'gravity');
  requireRange(boundary === 'periodic' || boundary === 'reflecting', 'boundary');
  requireRange(typeof allowDry === 'boolean', 'allowDry');
  requireRange(order === 1 || order === 2, 'order');
  requireRange(friction === undefined || order === 2, 'friction without the second-order scheme');
  requireRange(bedMotion === undefined || order === 1, 'bedMotion with the second-order scheme');
  requireRange(bounded(pull, -100, 100) && (pull === 0 || order === 2), 'pull');
  const rub = readRub(friction, n, requireRange);
  const reflecting = boundary === 'reflecting';
  const authoredBed = bedElevation === undefined ? undefined : readCells(bedElevation, n, 'bedElevation');
  if (authoredBed) for (const z of authoredBed) {
    requireRange(bounded(z, -MAX_BED_ELEVATION, MAX_BED_ELEVATION), 'bed elevation bounds');
  }
  let stroke, rampSeconds, hydrostaticDensity;
  if (bedMotion !== undefined) {
    requireRange(reflecting && !allowDry, 'bedMotion requires a closed strictly wet reach');
    requireRange(bedMotion && typeof bedMotion === 'object' && !Array.isArray(bedMotion) &&
      Object.keys(bedMotion).every(key => ['offsets','duration','hydrostaticDensity'].includes(key)), 'bedMotion');
    rampSeconds = bedMotion.duration;
    requireRange(bounded(rampSeconds, .001, 600), 'bedMotion duration');
    hydrostaticDensity = bedMotion.hydrostaticDensity;
    if (hydrostaticDensity !== undefined) {
      requireRange(bounded(hydrostaticDensity, 1, 25_000), 'bedMotion hydrostaticDensity');
    }
    stroke = readCells(bedMotion.offsets, n, 'bedMotion offsets');
    for (let i = 0; i < n; i++) {
      requireRange(bounded(stroke[i], -1, 1) && Math.abs(stroke[i]) <= rampSeconds &&
        bounded((authoredBed?.[i] ?? 0) + stroke[i], -MAX_BED_ELEVATION, MAX_BED_ELEVATION),
      'bedMotion stroke bounds');
    }
  }
  // An omitted or constant datum takes exactly the same homogeneous path.
  const staticBed = authoredBed?.some(z => z !== authoredBed[0]) ? authoredBed : undefined;
  const moves = stroke?.some(z => z !== 0) ?? false;
  const rampFraction = time => moves ? Math.min(time / rampSeconds, 1) : 0;
  const elevation = (i,fraction) => (authoredBed?.[i] ?? 0) + (stroke?.[i] ?? 0) * fraction;
  function fillElevation(target, atTime) {
    const fraction = rampFraction(atTime);
    for (let i = 0; i < n; i++) target[i] = elevation(i,fraction);
    return target;
  }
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
  const trackHydrostatics = hydrostaticDensity !== undefined;
  const densityArea = trackHydrostatics ? hydrostaticDensity*cellWidth : 0; // 1 m span
  const loadFactor = gravity*densityArea;
  let workOnWater = 0, initialMechanicalEnergy = 0;

  function hydrostaticState() {
    const fraction = rampFraction(time);
    let load = 0, actuated = 0, kinetic = 0, potential = 0;
    for (let i = 0; i < n; i++) {
      const h = depth[i], q = discharge[i];
      load += h;
      if (stroke[i] !== 0) actuated += h;
      kinetic += (q/h)*q/2;
      potential += h*(elevation(i,fraction)+h/2);
    }
    const kineticEnergy = densityArea*kinetic, potentialEnergy = loadFactor*potential;
    return { time, totalDownwardLoad: loadFactor*load, actuatedDownwardLoad: loadFactor*actuated,
      workOnWater, kineticEnergy, potentialEnergy,
      energyResidual: kineticEnergy + potentialEnergy - initialMechanicalEnergy - workOnWater };
  }
  if (trackHydrostatics) {
    const {kineticEnergy,potentialEnergy} = hydrostaticState();
    initialMechanicalEnergy = kineticEnergy + potentialEnergy;
  }
  // Build lazily, so callers that never checkpoint retain the flat fast path.
  // Bind the equation/configuration, not arbitrary future author mutations.
  const configuration = () => JSON.stringify([cellWidth, gravity, boundary, allowDry, n,
    authoredBed ? [...authoredBed] : null, stroke ? [rampSeconds, [...stroke]] : null, hydrostaticDensity ?? null,
    ...(order === 2 ? [{ order, pull, rub: rub ? [rub.kind, typeof rub.of === 'number' ? rub.of : [...rub.of]] : null }] : [])]);
  if (snapshot !== undefined) {
    admitNumericCheckpoint(snapshot,CHECKPOINT_FORMAT,checkpointMigration);
    requireRange(
      snapshot.config === configuration() && Number.isFinite(snapshot.time) && snapshot.time >= 0, 'checkpoint');
    const h = readCells(snapshot.depth, n, 'checkpoint depth');
    const q = readCells(snapshot.discharge, n, 'checkpoint discharge');
    for (let i = 0; i < n; i++) validateCell(h[i], q[i]);
    depth = h;
    discharge = q;
    time = snapshot.time;
    const ledger = snapshot.bedHydrostatics;
    requireRange(trackHydrostatics
      ? Number.isFinite(ledger?.workOnWater) && Number.isFinite(ledger?.initialMechanicalEnergy)
      : ledger === undefined, 'checkpoint hydrostatic ledger');
    if (trackHydrostatics) {
      workOnWater = ledger.workOnWater;
      initialMechanicalEnergy = ledger.initialMechanicalEnergy;
    }
  }

  function state() {
    return { time, depth: depth.slice(), discharge: discharge.slice() };
  }

  function checkpoint() {
    return { format: CHECKPOINT_FORMAT, producer: CHECKPOINT_PRODUCER, stateCodec:numericStateCodec(CHECKPOINT_FORMAT), config: configuration(), ...state(),
      ...(trackHydrostatics ? {bedHydrostatics:{workOnWater,initialMechanicalEnergy}} : {}) };
  }

  // What comes into cells or goes from them before the rest: an impulse, or water.
  function stage(source) {
    if(source===undefined||source.exchange===undefined)return {h:depth,q:stageImpulses(source),brought:0};
    const {exchange,...rest}=source, h=depth.slice(), q=stageImpulses(Object.keys(rest).length?rest:undefined).slice();
    const [brought]=exchangeWater(exchange,{h,x:q},cellWidth,MAX_DEPTH,requireRange);
    for(let i=0;i<n;i++)validateCell(h[i],q[i]);
    return {h,q,brought};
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
    requireRange(Number.isInteger(count)&&count>=1&&count<=n,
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

  let given = { walls: 0, bed: 0, friction: 0, pull: 0, exchange: 0 };
  const scheme = order === 2 ? createWaterScheme({ nx: n, nz: 1, dx: cellWidth, dz: 1, gravity, reflect: reflecting, bed: staticBed, ports: [],
    sides: { '-x': new Map(), '+x': new Map(), '-z': new Map(), '+z': new Map() }, rub, pull: [pull, 0], validate: (h, q) => validateCell(h, q), need: requireRange }) : undefined;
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
    requireRange(source === undefined || (source && typeof source === 'object' && !Array.isArray(source)), 'impulse options');
    requireRange(!stroke || source === undefined, 'bedMotion cannot be combined with a horizontal impulse');
    const staged = stage(source);
    if (scheme) {
      const { h, x, substeps, walls, bed, drag, pull: drawn } = scheme.advance({ h: staged.h, x: staged.q, z: new Float64Array(n) }, seconds);
      depth = h; discharge = x; time = end;
      given = { walls: walls[0], bed: bed[0], friction: drag[0], pull: drawn[0], exchange: staged.brought };
      return { time, substeps };
    }
    let { h, q } = staged;
    let hNext = new Float64Array(n), qNext = new Float64Array(n);
    let hOther = new Float64Array(n), qOther = new Float64Array(n);
    const c = new Float64Array(n), f = new Float64Array(n);
    const hf = new Float64Array(n), qf = new Float64Array(n);
    const bed = moves ? new Float64Array(n) : staticBed;
    const velocity = bed ? new Float64Array(n) : undefined;
    // The momentum flux has one pressure correction for each adjacent cell.
    const qfRight = bed ? new Float64Array(n) : qf;
    // What walls and a bed that is not level give the water in momentum, over density, for a metre of width.
    let elapsed = 0, substeps = 0, stagedWork = workOnWater, fromWalls = 0, fromBed = 0;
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
      // Freeze the prescribed geometry at each CFL interval midpoint.
      // No bed increment is added to h or q.
      if (moves) fillElevation(bed, time + elapsed + dt / 2);
      const nextElapsed = dt === remaining ? seconds : elapsed + dt;
      const strokeFraction = trackHydrostatics
        ? rampFraction(time+nextElapsed)-rampFraction(time+elapsed) : 0;
      let workIntegral = 0;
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
      if (reflecting) fromWalls += dt * (leftWallMomentum - qf[n - 1]);
      if (bed) {
        let push = 0;
        for (let i = 0; i < (reflecting ? n - 1 : n); i++) push += qfRight[i] - qf[i];
        fromBed += dt * push;
      }
      for (let i = 0; i < n; i++) {
        const left = (i + n - 1) % n;
        const wallOnLeft = reflecting && i === 0;
        hNext[i] = h[i] - ratio * (hf[i] - (wallOnLeft ? 0 : hf[left]));
        qNext[i] = q[i] - ratio * (qf[i] - (wallOnLeft ? leftWallMomentum : qfRight[left]));
        validateCell(hNext[i], qNext[i]);
        if (strokeFraction !== 0) workIntegral += (h[i]+hNext[i])*.5*stroke[i];
      }
      if (strokeFraction !== 0) {
        stagedWork += loadFactor*strokeFraction*workIntegral;
        requireRange(Number.isFinite(stagedWork), 'computed hydrostatic work');
      }
      h = hNext; q = qNext;
      [hNext, hOther] = [hOther, hNext];
      [qNext, qOther] = [qOther, qNext];
      elapsed = nextElapsed;
      substeps++;
    }
    depth = h;
    discharge = q;
    workOnWater = stagedWork;
    time = end;
    given = { walls: fromWalls, bed: fromBed, friction: 0, pull: 0, exchange: staged.brought };
    return { time, substeps };
  }

  return Object.freeze({ state, advance, checkpoint,
    // Of the last advance: the momentum that walls and the bed gave the water, over its density, in m³/s for a metre of width.
    momentumGiven: () => ({ ...given }),
    bedElevation: () => fillElevation(new Float64Array(n), time),
    bedHydrostatics: () => trackHydrostatics ? hydrostaticState() : undefined });
}
