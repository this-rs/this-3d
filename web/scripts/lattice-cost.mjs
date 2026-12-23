// What ropes and cloth cost, on the machine that runs this, named in the
// report: a tick of a sheet and what each thing it can do adds, what it takes
// to draw it, a step of a World with cloth in it, of water with a net in it,
// and an exchange found by iteration. `--budget` compares it with the
// thresholds written below before the run they judge: over one of them, the
// exit code is 1. The same sheets natively:
//   cargo run --release -p this-3d-lattice --example lattice_cost
import {createWorld} from '@this-rs/3d/world';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {createLatticeSkin} from '@this-rs/3d/lattice-skin';
import {createLatticeWorld, latticeSide} from '@this-rs/3d/lattice-world';
import {createSpringLattice, ropeLattice, sheetLattice} from '@this-rs/3d/spring-lattice';
import {basinSide, waterOnLattice} from '@this-rs/3d/water-sides';
import {pointSide, tether} from '../support/coupling-points.mjs';
import {drapery} from '../support/drapery.mjs';
import {machine} from '../support/machine.mjs';

// Median milliseconds, fixed on 2026-12-23 for the profile "GitHub-hosted ubuntu-latest, Node 24" before it ever ran
// this: about four times what a two-core virtual machine (Node 22) had taken.
const BUDGET = {plain: 2, all: 7, draw: .8, cloth: 80, story: 150, float: 6, iterated: 1.5};
const rounded = value => Math.round(1000 * value) / 1000, quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))];
/** Median and 95th centile in milliseconds; the first `warm` also compile, or are not what is asked about. */
function each(ticks, warm, work) {
  const took = [];
  for (let tick = 0; tick < ticks; tick++) { const started = performance.now(); work(tick); took.push(performance.now() - started); }
  const kept = took.slice(warm);
  return {p50: rounded(quantile(kept, .5)), p95: rounded(quantile(kept, .95))};
}
const G = 9.81, dt = 1 / 480, gravity = [0, -G, 0];
const hung = (side, {bends, air, contact} = {}) => sheetLattice({dt, gravity, columns: side, rows: side, spacing: .1, mass: .02, stiffness: 800, shear: 300, damping: .6, along: [0, -1, 0], pinned: [0, side - 1],
  ...(bends && {bend: .001}), ...(air && {air: {density: 1.2, pressure: 1.2, friction: .05}}), ...(contact && {contact: {radius: .03, friction: .3}})});
const ticks = [];
for (const [side, what] of [[8, {}], [16, {}], [32, {}], [64, {}], [32, {bends: true}], [32, {air: true}], [32, {contact: true}], [32, {bends: true, air: true, contact: true}]]) {
  const spec = hung(side, what), lattice = createSpringLattice(spec);
  ticks.push({sheet: side + ' × ' + side, with: Object.keys(what).join(', ') || 'springs and dampers', nodes: spec.nodes.length, links: spec.links.length, milliseconds: each(side > 32 ? 500 : 900, 300, () => lattice.step())});
}
// Drawn: whole, then with one link in ten broken, each time others.
const spec = hung(32, {air: true}), lattice = createSpringLattice(spec), skin = createLatticeSkin(spec, {thickness: .01});
for (let k = 0; k < 200; k++) lattice.step();
const {positions, intact} = lattice.checkpoint(), torn = [0, 1].map(turn => intact.map((_, l) => (l + turn) % 10 > 0));
const drawing = [{sheet: 'whole', milliseconds: each(600, 200, () => skin.update(positions, {intact})), triangles: skin.indices.length / 3}];
drawing.push({sheet: 'torn, the same as before', milliseconds: each(600, 200, () => skin.update(positions, {intact: torn[0]})), triangles: skin.indices.length / 3});
drawing.push({sheet: 'torn otherwise each time', milliseconds: each(120, 40, k => skin.update(positions, {intact: torn[k % 2]})), triangles: skin.indices.length / 3});

// A step of a World, a sixtieth of a second: what it takes with nothing in it, with cloth on a ball, and the story of the browser witness.
const ball = {kind: 'sphere', radius: .3}, documentOf = () => ({format: 'this.world/1', scene: {version: '2', nodes: [{id: 'ball', position: [0, 3, 0], primitive: ball}]}, simulation: {bodies: [{id: 'ball', mode: 'fixed', shape: ball}]}});
const worlds = [], bare = await createWorld(documentOf(), {journalLimit: 0});
worlds.push({world: 'without a lattice', milliseconds: each(300, 100, () => bare.step())});
bare.dispose();
for (const [side, steps] of [[17, 8], [33, 8], [33, 4]]) {
  const world = await createWorld(documentOf(), {journalLimit: 0}), spacing = .96 / (side - 1);
  const host = createLatticeWorld(world, {steps, lattices: [{id: 'sheet', radius: .6 * spacing, friction: .5, spec: sheetLattice({dt: 1 / 60 / steps, gravity, columns: side, rows: side, origin: [-.48, 3.4, -.48], spacing, mass: .0021, stiffness: steps === 8 ? 60 : 15, shear: steps === 8 ? 30 : 7, damping: .01, bend: 1e-5})}]});
  worlds.push({world: `a sheet of ${side} × ${side} on a ball`, steps, milliseconds: each(180, 60, () => host.step())});
  host.dispose(); world.dispose();
}
const spent = [];
await drapery({createWorld, createLatticeWorld, ticks: 240, each(state) { spent.push(state.spent); }});
worlds.push({world: 'a cloth, a curtain torn by a ball, a weight on a rope: 1,079 nodes', steps: 8, milliseconds: {p50: rounded(quantile(spent, .5)), p95: rounded(quantile(spent, .95))}});

// A net that floats in a basin of 32 × 32 cells: a hundredth of a second of both.
const float = sheetLattice({dt: 1 / 400, gravity, columns: 16, rows: 16, spacing: .25, origin: [2, 1, 2], mass: .05, stiffness: 200, damping: 1}), basin = {nx: 32, nz: 32, dx: .25, dz: .25, boundary: 'reflecting', depth: Array.from({length: 1024}, (_, i) => 1 + .05 * Math.cos(Math.PI * (i % 32 + .5) / 32))};
const momentum = {name: 'momentum', unit: 'kg·m/s', components: 3};
const afloat = createCouplingNetwork({dt: 1 / 400, quantities: [momentum], scheme: 'foreseen', sides: [latticeSide(float, {turns: false}), basinSide(basin, {period: 1 / 100, turns: false})],
  links: [{between: ['lattice', 'water'], quantities: ['momentum'], law: waterOnLattice({volume: 1e-4, drag: .5})}]});
const water = {net: '16 × 16 in 32 × 32 cells', milliseconds: each(400, 100, () => afloat.advance(afloat.tick))};
// A weight held to a rope by a spring far too stiff for the step.
const rope = ropeLattice({dt, gravity, segments: 32, spacing: .05, mass: .02, stiffness: 900, damping: .1, pinned: [0]}), tied = createCouplingNetwork({dt, quantities: [momentum], scheme: 'iterated',
  sides: [latticeSide(rope, {turns: false}), pointSide({id: 'weight', mass: 2, position: [1.6, 0, 0], velocity: [0, 0, 0], period: dt})], links: [{between: ['lattice', 'weight'], quantity: 'momentum', law: tether({node: 32, stiffness: 1e6})}]});
let tries = 0, windows = 0;
const iterated = {rope: '33 nodes and a weight', milliseconds: each(600, 200, () => { tries += tied.advance(tied.tick).iterations; windows++; }), tries: 0};
iterated.tries = rounded(tries / windows);

console.log(JSON.stringify({machine: machine(), ticks, drawing, worlds, water, iterated}, null, 1));
if (process.argv.includes('--budget')) {
  const seen = {plain: ticks[2].milliseconds.p50, all: ticks[7].milliseconds.p50, draw: drawing[0].milliseconds.p50, cloth: worlds[2].milliseconds.p50, story: worlds[4].milliseconds.p50, float: water.milliseconds.p50, iterated: iterated.milliseconds.p50};
  const over = Object.entries(BUDGET).filter(([name, limit]) => !(seen[name] <= limit)).map(([name, limit]) => `${name}: ${seen[name]} ms for ${limit}`);
  if (over.length) { console.error('Lattice budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Lattice budget: OK ' + JSON.stringify(seen));
}
