// Compare the native and Web solvers at every command, including retries.
// Check the chemistry independently so two identical errors cannot pass.
import {execFileSync} from 'node:child_process';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {AIR_OXYGEN, FUELS, combustion, createFire, fuelProperties} from '../web/presentation/combustion.js';

// Reference molecule, C/H/O atom counts and dry lower heating value (MJ/kg).
const references = [
  ['wood', 6, 10, 5, 16], ['charcoal', 1, 0, 0, 30], ['ethanol', 2, 6, 1, 26.8],
  ['methane', 1, 4, 0, 50], ['propane', 3, 8, 0, 46.35], ['wax', 25, 52, 0, 43],
];
deepEqual(FUELS, references.map(([name]) => name));
equal(AIR_OXYGEN, .232);
let seed = 0x375ad;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

const commands = [], expected = [];
let batches = 0, runs = 0, steps = 0, refused = 0;
function record(command, result) {
  commands.push(command.join(' '));
  expected.push(result);
}
function refuse(command, invoke, message) {
  throws(invoke, {name: 'RangeError', message});
  record(command, message);
  refused++;
}
function fields(b) {
  return [b.burnedKg, b.remainingKg, b.airKg, b.oxygenKg, b.excessOxygenKg, b.co2Kg,
    b.waterKg, b.evaporatedKg, b.releasedJ, b.dryingJ, b.netJ, +b.airLimited];
}
function near(actual, wanted, label) {
  const scale = Math.max(Math.abs(actual), Math.abs(wanted));
  ok(Math.abs(actual - wanted) <= 2e-12 * scale, label + ': ' + actual + ' vs ' + wanted);
}

for (const [index, [fuel, c, h, o, lhv]] of references.entries()) {
  const molar = 12.011 * c + 1.008 * h + 15.999 * o;
  const oxygen = 31.998 * (c + h / 4 - o / 2) / molar;
  const air = oxygen / AIR_OXYGEN;
  const p = fuelProperties(fuel);
  deepEqual([p.carbon, p.hydrogen, p.oxygen, p.lhvMJkg], [c, h, o, lhv]);
  near(p.molarMassG, molar, 'molar mass');
  near(p.oxygenKgPerKg, oxygen, 'O2 ratio');
  near(p.airKgPerKg, air, 'air ratio');
  record(['properties', index], [p.carbon, p.hydrogen, p.oxygen, p.molarMassG, p.lhvMJkg,
    p.oxygenKgPerKg, p.airKgPerKg]);

  function check(b, beforeKg, moisture, airKg, dryKg) {
    const wetKg = dryKg / (1 - moisture), evaporated = moisture * wetKg;
    for (const n of fields(b)) ok(Number.isFinite(n) && n >= 0);
    near(b.burnedKg, dryKg, 'dry fuel');
    near(b.remainingKg + wetKg, beforeKg, 'reservoir');
    near(b.airKg, airKg, 'incoming air');
    near(b.oxygenKg, oxygen * dryKg, 'consumed oxygen');
    near(b.oxygenKg + b.excessOxygenKg, AIR_OXYGEN * airKg, 'available oxygen');
    near(b.co2Kg, 44.009 * c * dryKg / molar, 'carbon dioxide');
    near(b.evaporatedKg, evaporated, 'evaporated moisture');
    near(b.waterKg, 18.015 * h / 2 * dryKg / molar + evaporated, 'water vapour');
    near(b.co2Kg + b.waterKg, wetKg + b.oxygenKg, 'reactants and products');
    near(b.releasedJ, dryKg * lhv * 1e6, 'combustion heat');
    near(b.dryingJ, evaporated * (4180 * 80 + 2257000), 'drying cost');
    near(b.netJ + b.dryingJ, b.releasedJ, 'heat balance');
  }

  // Twelve orders of magnitude, on either side of the oxygen threshold.
  for (let n = 0; n < 192; n++) {
    const massKg = n === 0 ? 1e6 : 10 ** (12 * random() - 6);
    const moisture = index >= 2 ? 0 : n % 3 === 0 ? .8 : random() * .8;
    const dryKg = massKg * (1 - moisture);
    const factor = [undefined, 0, .5, 1, 1 + 1e-10, 1 - 1e-10, random() * 3, 2][n % 8];
    const airKg = dryKg * air * (factor ?? 1);
    const spec = {fuel, massKg, moisture}, command = ['burn', index, massKg, moisture];
    if (factor !== undefined) {
      spec.airKg = airKg;
      command.push(airKg);
    }
    const b = combustion(spec);
    check(b, massKg, moisture, airKg, dryKg * Math.min(factor ?? 1, 1));
    equal(b.airLimited, (factor ?? 1) < 1);
    record(command, fields(b));
    batches++;
  }

  refuse(['burn', index, Number.MIN_VALUE, 0], () => combustion({fuel, massKg: Number.MIN_VALUE}), 'NumericalRange');
  for (const massKg of [-1, 0, NaN, 1e6 + 1]) {
    refuse(['burn', index, massKg, 0], () => combustion({fuel, massKg}), 'InvalidMass');
    refuse(['start', index, massKg, 0], () => createFire({fuel, massKg}), 'InvalidMass');
  }
  for (const moisture of [-.01, NaN, index < 2 ? .81 : .01]) {
    refuse(['burn', index, 1, moisture], () => combustion({fuel, massKg: 1, moisture}), 'InvalidMoisture');
    refuse(['start', index, 1, moisture], () => createFire({fuel, massKg: 1, moisture}), 'InvalidMoisture');
  }
  for (const airKg of [-1, Infinity, 1e9 + 1]) {
    refuse(['burn', index, 1, 0, airKg], () => combustion({fuel, massKg: 1, airKg}), 'InvalidAir');
  }

  for (let run = 0; run < 6; run++) {
    const massKg = .06 + .12 * random(), moisture = index < 2 ? .8 * run / 5 : 0;
    const fire = createFire({fuel, massKg, moisture});
    const state = () => [...fields(fire.totals()), fire.remainingKg, +fire.lit];
    record(['start', index, massKg, moisture], state());
    equal(fire.lit, false);
    let dryTotal = 0, airTotal = 0, everLimited = false;
    for (let tick = 0; tick < 162; tick++) {
      if ([2, 23, 47, 80, 161].includes(tick)) {
        equal(fire.ignite(), fire.remainingKg > 0);
        equal(fire.lit, fire.remainingKg > 0);
        record(['ignite'], state());
      }
      if (tick === 41) {
        fire.stop();
        equal(fire.lit, false);
        record(['stop'], state());
      }
      if (tick === 32) {
        // A rejected step must not touch the state, including the ignition flag.
        const previous = state();
        for (const [dt, feedKgS, airKgS, reason] of [[0, 1, 1, 'InvalidTime'], [61, 1, 1, 'InvalidTime'],
          [NaN, 1, 1, 'InvalidTime'], [1, -1, 1, 'InvalidFeed'], [1, Infinity, 1, 'InvalidFeed'],
          [1, 1, -1, 'InvalidAir'], [1, 1, 1e6 + 1, 'InvalidAir'],
          [Number.MIN_VALUE, 1, 1, 'NumericalRange']]) {
          refuse(['step', dt, feedKgS, airKgS], () => fire.step({dt, feedKgS, airKgS}), reason);
          deepEqual(state(), previous);
          record(['state'], previous);
        }
      }
      // From a cold start through oxygen and feed cutoffs to complete exhaustion.
      const dt = tick === 159 ? 4 : [1 / 120, 1 / 60, .025][tick % 3];
      const feedKgS = tick === 72 ? 0 : tick === 159 ? .1 : .0001 + .0024 * random();
      const airKgS = tick === 19 ? 0 : tick === 159 ? 1.5 : .05 * random();
      const before = fire.remainingKg, lit = fire.lit;
      const demand = lit ? Math.min(before * (1 - moisture), feedKgS * dt) : 0;
      const dryKg = Math.min(demand, airKgS * dt / air);
      const b = fire.step({dt, feedKgS, airKgS});
      check(b, before, moisture, airKgS * dt, dryKg);
      near(b.powerW * dt, b.netJ, 'power');
      equal(b.remainingKg, fire.remainingKg);
      equal(b.airLimited, dryKg < demand);
      equal(b.lit, lit && dryKg > 0 && b.remainingKg > 0);
      equal(fire.lit, b.lit);
      dryTotal += dryKg;
      airTotal += airKgS * dt;
      everLimited ||= b.airLimited;
      const totals = fire.totals();
      check(totals, massKg, moisture, airTotal, dryTotal);
      equal(totals.airLimited, everLimited);
      equal(totals.remainingKg, fire.remainingKg);
      record(['step', dt, feedKgS, airKgS], [...fields(b), b.powerW, +b.lit]);
      record(['state'], state());
      steps++;
    }
    equal(fire.remainingKg, 0);
    runs++;
  }
}

const native = execFileSync('cargo', ['run', '--quiet', '--locked', '--release', '-p', 'this-3d',
  '--example', 'combustion_trace'], {cwd: new URL('../', import.meta.url), encoding: 'utf8',
  input: commands.join('\n') + '\n', maxBuffer: 16 * 1024 * 1024, timeout: 240_000}).trim().split(/\r?\n/);
equal(native.length, expected.length);
let count = 0;
for (const [i, row] of expected.entries()) {
  const where = 'command ' + i + ': ' + commands[i];
  if (typeof row === 'string') equal(native[i], row, where);
  else {
    deepEqual(JSON.parse(native[i]), row, where);
    count += row.length;
  }
}
console.log('Combustion parity OK.', {fuels: references.length, batches, runs, steps, refused, identicalFields: count});
