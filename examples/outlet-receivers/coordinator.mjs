import {createHash} from 'node:crypto';
import {createShallowWater2D} from '../../web/src/shallow-water-2d.js';

const FORMAT = 'this-3d.outlet-receivers/1';
const MAX_TICKS = 1e6;
const bounded = (x, low, high) => Number.isFinite(x) && x >= low && x <= high;
const faceKey = ({side, index}) => side + ':' + index;
function requireValue(condition, field) {
  if (!condition) throw new RangeError('Invalid outlet receiver ' + field);
}
function water(basin, area) {
  // Compensated sum: this inventory is measured from the finite-volume field,
  // not reconstructed from the outlet ledger being checked.
  let sum = 0, correction = 0;
  for (const height of basin.depth) {
    const next = height - correction;
    const updated = sum + next;
    correction = (updated - sum) - next;
    sum = updated;
  }
  return sum * area;
}
const close = (x, y) => Number.isFinite(x) && Number.isFinite(y) &&
  Math.abs(x - y) <= 128 * Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(y));

function plainCheckpoint(solver) {
  const c = solver.checkpoint();
  for (const key of ['depth', 'dischargeX', 'dischargeZ']) c[key] = Array.from(c[key]);
  return c;
}

export function createOutletReceivers({basin, vessels, stepSeconds}, snapshot) {
  // Clone the authored inputs: callers cannot mutate a live transition or its manifest.
  const source = structuredClone(basin);
  requireValue(source && source.snapshot === undefined && bounded(stepSeconds, 1e-9, 60), 'configuration');
  const initial = createShallowWater2D(source);
  const initialBasin = plainCheckpoint(initial);
  const cellArea = source.dx * source.dz;
  const faces = initial.outletLedger();
  requireValue(faces.length > 0 && Array.isArray(vessels) && vessels.length === faces.length &&
    vessels.every(v => v && typeof v === 'object'), 'face bindings');
  const byFace = new Map(vessels.map(v => [faceKey(v), v]));
  requireValue(byFace.size === faces.length, 'duplicate face binding');
  const ports = faces.map(face => {
    const v = byFace.get(faceKey(face));
    requireValue(v && bounded(v.area, 1e-6, 1e6) && bounded(v.capacityDepth, 0, 1e4) &&
      bounded(v.initialDepth, 0, v.capacityDepth), 'vessel dimensions at ' + faceKey(face));
    return {side:face.side, index:face.index, area:v.area,
      initialDepth:v.initialDepth, capacityDepth:v.capacityDepth};
  });

  const manifest = createHash('sha256')
    .update(JSON.stringify([FORMAT, initialBasin, ports, stepSeconds])).digest('hex');
  const initialInventory = water(initialBasin, cellArea) +
    ports.reduce((sum, p) => sum + p.initialDepth * p.area, 0);

  function validate(state) {
    const {basin: field, depths, tick} = state;
    requireValue(Number.isInteger(tick) && bounded(tick, 0, MAX_TICKS), 'tick');
    const exactTime = tick * stepSeconds;
    requireValue(Math.abs(field.time - exactTime) <=
      2 * Number.EPSILON * Math.max(1, tick) * Math.max(1, exactTime), 'clock');
    requireValue(Array.isArray(depths) && depths.length === ports.length, 'checkpoint depths');
    let held = 0;
    for (let i = 0; i < ports.length; i++) {
      const {area, initialDepth, capacityDepth} = ports[i];
      requireValue(bounded(depths[i], 0, capacityDepth), 'capacity at ' + faceKey(ports[i]));
      requireValue(close(area * depths[i], area * initialDepth + field.outletVolumes[i]), 'face ledger');
      held += area * depths[i];
    }
    const combined = water(field, cellArea) + held;
    requireValue(close(combined, initialInventory), 'combined inventory');
    return combined - initialInventory;
  }

  let committed = {tick:0, basin:initialBasin, depths:ports.map(p => p.initialDepth)};
  if (snapshot !== undefined) {
    requireValue(snapshot?.format === FORMAT && snapshot.manifest === manifest, 'checkpoint manifest');
    const restored = createShallowWater2D({...source, snapshot:snapshot.basin});
    committed = {tick:snapshot.tick, basin:plainCheckpoint(restored), depths:structuredClone(snapshot.depths)};
  }
  validate(committed);

  function advance(expectedTick) {
    requireValue(expectedTick === committed.tick && expectedTick < MAX_TICKS, 'stale or exhausted tick');
    const donor = createShallowWater2D({...source, snapshot:committed.basin});
    const {time, substeps} = donor.advance(stepSeconds);
    const field = plainCheckpoint(donor);
    const depths = ports.map(({area}, i) => {
      const packet = field.outletVolumes[i] - committed.basin.outletVolumes[i];
      requireValue(Number.isFinite(packet) && packet >= 0, 'backflow at ' + faceKey(ports[i]));
      return committed.depths[i] + packet / area;
    });
    requireValue(time === committed.basin.time + stepSeconds, 'step clock');
    const next = {tick:expectedTick+1, basin:field, depths};
    const residual = validate(next);
    // Sole publication point: all preceding state is staged, synchronous and local.
    committed = next;
    return {tick:next.tick, time, substeps, residual};
  }

  return Object.freeze({
    advance,
    checkpoint: () => ({format:FORMAT, manifest, ...structuredClone(committed)}),
    state: () => ({
      tick:committed.tick,
      time:committed.basin.time,
      basinVolume:water(committed.basin, cellArea),
      drainedVolume:committed.basin.drainedVolume,
      received:ports.map(({side, index, area}, i) => ({
        side, index, depth:committed.depths[i], volume:committed.depths[i]*area,
      })),
      residual:validate(committed),
    }),
  });
}
