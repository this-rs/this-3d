// Feed both solvers identical binary64 inputs. Compare the whole field after
// every step, even when a step fails or is followed by a valid retry.
import {deepStrictEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createShallowWater1D} from '../web/src/shallow-water.js';
import {createShallowWater2D} from '../web/src/shallow-water-2d.js';
import {createViscousChannel1D} from '../web/src/viscous-channel.js';

let seed = 0xce117ed;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
const cells = (n, f) => Array.from({length: n}, (_, i) => f(i));
const cases = [];
const add = (spec, script = [{seconds: .01}]) => cases.push({spec, script});
const ports = ['+z', '-x', '-z', '+x'].map((side, index) =>
  ({side, index, crest: index / 16, coefficient: .85 - .1 * index}));

for (const reach of [true, false]) for (const order of [1, 2]) {
  for (let k = 0; k < 48; k++) {
    const nx = 5 + k % 7, nz = reach ? 1 : 4 + k % 4, n = nx * nz;
    const allowDry = !!(k & 1), boundary = k & 2 ? 'reflecting' : 'periodic';
    const depth = cells(n, i => allowDry && i > 0 && random() < .18 ? 0 : .3 + random());
    const discharge = () => depth.map(h => h * (random() - .5));
    const spec = {order, depth, boundary, allowDry, gravity: 3 + random() * 12,
      ...reach ? {cellWidth: .12, discharge: discharge()} :
        {nx, nz, dx: .16, dz: .25, dischargeX: discharge(), dischargeZ: discharge()}};
    if (k % 3) spec.bedElevation = cells(n, () => k % 3 === 1 ? .5 : random() / 4);
    if (!reach && allowDry && boundary === 'reflecting') spec.outlets = ports;
    if (order === 2) {
      spec.pull = reach ? -.05 : [.025, -.035];
      const kind = ['manning', 'darcy', 'laminar', null][(k >> 2) % 4];
      if (kind) spec.friction = {[kind]: k % 2 ? .03 : cells(n, () => random() / 10)};
    }
    const script = [{seconds: .007, exchange: [{cell: 0, volume: -.001}, {cell: n-1, volume: .001}],
      ...reach && {atTime: 0, density: 995, impulses: [{cell: 0, impulse: .32}]}},
      {seconds: .08}, {seconds: .04},
      {seconds: .05, exchange: [{cell: 1, volume: .001}, {cell: 1, volume: .001}]},
      {seconds: .05, exchange: [{cell: 0, volume: -1e6}]}, {seconds: .025}];
    add(spec, script);
  }
  const dam = {order, allowDry: true, boundary: 'reflecting',
    ...reach ? {cellWidth: .05, depth: cells(96, i => i < 48 ? 1 : 0)} :
      {nx: 16, nz: 8, dx: .05, dz: .075, depth: cells(128, i => i % 16 < 8 ? 1 : 0), outlets: ports}};
  add(dam, [{seconds: .03}, {seconds: 60}, ...cells(8, () => ({seconds: .015}))]);
  add({...dam, depth: dam.depth.map(() => 0)}, [{seconds: .02}, {seconds: .03, exchange: [{cell: 0, volume: .003}]}]);
  add({...dam, order: 0});
  add({...dam, gravity: -1});
  add({...dam, pull: reach ? 101 : [0, 101]});
  add({...dam, friction: {manning: -1}});
  add({...dam, bedElevation: dam.depth.map(() => 1e5)});
  if (!reach) {
    add({...dam, outlets: [ports[0], ports[0]]});
    add({...dam, boundary: 'periodic'});
    add({...dam, outlets: [{...ports[0], index: dam.nx}]});
  } else {
    const impulse = {seconds: .02, atTime: 0, density: 1000, impulses: [{cell: 0, impulse: 2}]};
    add(dam, [{...impulse, impulses: [{cell: 95, impulse: 2}]}, impulse, impulse, {seconds: .02}]);
  }
}

// A ramp that ends partway through a step, followed by a fixed bed.
for (let k = 0; k < 24; k++) {
  const n = 6 + k;
  const offsets = cells(n, i => i % 3 && k > 0 ? (random() - .5) / 8 : 0);
  add({cellWidth: .075, depth: cells(n, () => .5 + random()), boundary: 'reflecting',
    bedElevation: cells(n, () => random()/8),
    bedMotion: {offsets, duration: .1, ...k % 4 !== 1 && {hydrostaticDensity: 1000}}},
    [{seconds: .033}, {seconds: 60}, {seconds: .05, exchange: [{cell: 0, volume: .01}]},
      {seconds: .05}, {seconds: .03}, {seconds: .12}]);
}
const lift = {cellWidth: .2, depth: [1, 1, 1], boundary: 'reflecting',
  bedMotion: {offsets: [0, .1, 0], duration: .3, hydrostaticDensity: 997}};
add({...lift, order: 2});
add({...lift, allowDry: true});
add({...lift, bedMotion: {...lift.bedMotion, duration: .05}});
add({...lift, bedMotion: {...lift.bedMotion, hydrostaticDensity: 0}});

for (let k = 0; k < 48; k++) {
  const intervals = k + 3;
  const initialVelocity = cells(intervals+1, i => !i || i === intervals ? 0 : 2*random()-1);
  add({gap: .15, intervals, kinematicViscosity: .001 + .002*random(), acceleration: 3*random()-1, initialVelocity},
    [{seconds: .005}, {seconds: .2}, {seconds: 60}, {seconds: .025}]);
}
add({gap: .01, kinematicViscosity: 0});
add({gap: 1, kinematicViscosity: .001, intervals: 2, initialVelocity: [0,1,1]});
add({gap: 10, kinematicViscosity: 1e-8, intervals: 2, acceleration: 2, initialVelocity: [0,999999,0]},
  [{seconds: 1}, {seconds: .01}]);

function refusal(error) {
  if (!(error instanceof RangeError)) throw error;
  return {refused: error.message};
}

function web({spec, script}) {
  const channel = 'gap' in spec, reach = 'cellWidth' in spec;
  let model;
  try {
    model = (channel ? createViscousChannel1D : reach ? createShallowWater1D : createShallowWater2D)(spec);
  } catch (error) { return refusal(error); }
  return script.map(({seconds, ...source}) => {
    let receipt;
    try {
      const {substeps} = model.advance(seconds, Object.keys(source).length ? source : undefined);
      receipt = {substeps};
      if (!channel) {
        const given = model.momentumGiven();
        for (const key of ['walls', 'bed', 'film', 'friction', 'pull', 'exchange']) {
          receipt[key] = reach ? [given[key] ?? 0, 0] : given[key];
        }
      }
    } catch (error) { receipt = refusal(error); }
    const state = model.state(), {time} = state;
    if (channel) return {receipt, time, spacing: state.spacing, velocity: [...state.velocity]};
    return {receipt, time, depth: [...state.depth], x: [...(reach ? state.discharge : state.dischargeX)],
      bed: [...model.bedElevation()], load: reach ? model.bedHydrostatics() ?? null : null,
      z: reach ? Array(state.depth.length).fill(0) : [...state.dischargeZ],
      outlets: reach ? [] : model.outletLedger().map(p => p.volume)};
  });
}

const child = spawnSync('cargo', ['run', '--quiet', '--release', '--locked', '-p', 'this-3d-liquid', '--example', 'water_cases'],
  {cwd: fileURLToPath(new URL('../', import.meta.url)), input: JSON.stringify(cases), encoding: 'utf8', maxBuffer: 64*1024*1024});
if (child.error) throw child.error;
equal(child.status, 0, child.stderr);
const native = JSON.parse(child.stdout);
equal(native.length, cases.length);
let states = 0, refused = 0, substeps = 0;
for (const [i, fixture] of cases.entries()) {
  // JSON canonicalises signed zero. Other finite doubles must compare exactly.
  const expected = JSON.parse(JSON.stringify(web(fixture)));
  try { deepStrictEqual(native[i], expected); }
  catch (error) { console.error('Water parity case', i, JSON.stringify(fixture)); throw error; }
  if (expected.refused) { refused++; continue; }
  for (const {receipt} of expected) {
    states++;
    if (receipt.refused) refused++;
    else substeps += receipt.substeps;
  }
  ok(expected.at(-1).receipt.substeps > 0, 'missing successful continuation for case ' + i);
}
console.log('Water parity OK. %d cases, %d fields, %d substeps, %d matching refusals.', cases.length, states, substeps, refused);
