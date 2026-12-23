// Rope, cloth and water in an installed package: a buoy on a tether in a basin, a banner that tears in a wind and hands
// its shred to the world, kept, brought back and drawn as numbers.
import assert from 'node:assert/strict';
import {createCouplingNetwork, type NetworkLaw, type NetworkSide} from '@this-rs/3d/coupling-network';
import {createLatticeSkin, latticeNode, type LatticePart, type LatticeSkin, type LatticeSurface} from '@this-rs/3d/lattice-skin';
import {createLatticeWorld, type LatticeAttachment, type LatticeGiven, type LatticeWorld} from '@this-rs/3d/lattice-world';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {createSpringLattice, ropeLattice, sheetFaces, sheetLattice, stableStep, type LatticeSpec, type SpringLattice} from '@this-rs/3d/spring-lattice';
import type {Basin, WaterOnLattice} from '@this-rs/3d/water-sides';
import {createWorld, type HostSpawn, type WorldDocument, type WorldSolidAround} from '@this-rs/3d/world';

const STEPS = 8, dt = 1 / 60 / STEPS, gravity = [0, -9.81, 0] as const;
const document: WorldDocument = {format: 'this.world/1',
  scene: {version: '2', nodes: [{id: 'buoy', position: [2, .9, 2], primitive: {kind: 'sphere', radius: .1}}, {id: 'shred', position: [30, 1, 0], primitive: {kind: 'box', width: 1, height: 1, depth: 1}}]},
  simulation: {bodies: [{id: 'buoy', mode: 'dynamic', shape: {kind: 'sphere', radius: .1}, density: 200}, {id: 'shred', mode: 'dynamic', activation: 'host', shape: {kind: 'box', halfExtents: [.5, .5, .5]}}]}};
const tether: LatticeSpec = ropeLattice({dt, gravity, segments: 8, spacing: .1, mass: .05, stiffness: 1500, damping: 1, from: [2, 0, 2], direction: [0, 1, 0], pinned: [0]});
const banner: LatticeSpec = sheetLattice({dt, gravity, columns: 9, rows: 6, origin: [-2, 2, 0], along: [0, -1, 0], spacing: .1, mass: .004, stiffness: 60, shear: 30, damping: .02, bend: 1e-5, air: {density: 1.2}, pinned: [0, 1, 2, 3, 4, 5, 6, 7, 8]});
// Weak below its third row.
const spec: LatticeSpec = {...banner, links: banner.links.map(link => Math.floor(link.a / 9) === 2 && Math.floor(link.b / 9) === 3 ? {...link, breakStrain: .02} : link)};
assert.ok(stableStep(spec) > dt);
const basin: Basin = {nx: 8, nz: 8, dx: .5, dz: .5, boundary: 'reflecting', depth: Array<number>(64).fill(1)}, feels: WaterOnLattice = {volume: 6e-4, drag: .5}, attach: LatticeAttachment[] = [{node: 8, body: 'buoy', point: [0, -.1, 0]}];

const lattices = [{id: 'tether', spec: tether, radius: .01, attach, water: {pond: feels}}, {id: 'banner', spec, radius: .03, friction: .3}], basins = [{id: 'pond', basin, every: STEPS}];
const world = await createWorld(document), host: LatticeWorld = createLatticeWorld(world, {steps: STEPS, lattices, basins}), skin: LatticeSkin = createLatticeSkin(spec, {thickness: .008});
let shred: {body: string; part: LatticePart} | undefined, spawns: HostSpawn[] = [], given: Record<string, LatticeGiven> = {banner: {wind: [0, 0, 6]}}, broken = 0;
for (let tick = 0; tick < 240; tick++) {
  const {lattices: told, receipt} = host.step([], {spawns}, given);
  broken += told['banner']?.broken.length ?? 0;
  assert.equal(receipt.spawns?.length ?? 0, spawns.length);
  spawns = []; given = {banner: {wind: [0, 0, 6]}};
  const banner: SpringLattice = host.lattice('banner'), pieces = banner.components();
  if (!shred && Math.max(...pieces) > 0) {
    const {spawn, energy, ...part} = host.piece('banner', 1);
    assert.ok(energy.is > 0);
    shred = {body: 'shred-1', part};
    spawns = [{body: shred.body, like: 'shred', ...spawn}];
    given = {banner: {wind: [0, 0, 6], retire: part.nodes}};
  }
}
assert.ok(shred && broken === 25 && world.pose(shred.body), `${broken} links are broken`);
// The buoy is held under by its tether, and the water bears both.
const buoy = world.pose('buoy'), passed = host.report().links.find(({between}) => between[1] === 'pond')?.passed['momentum'];
assert.ok(buoy && buoy.position[1] > .5 && passed && Math.abs(passed[1] ?? 0) > 1);

// Drawn as numbers: what is left, and the shred that a body carries.
assert.equal(skin.update(host.peek('banner').positions, host.peek('banner')), true);
const drawn: LatticeSurface = skin.part(JSON.parse(JSON.stringify(shred.part)) as LatticePart);
validateSceneV2({version: '2', nodes: [latticeNode('banner', skin), latticeNode('shred', drawn, {position: [0, 1, 0]})]});
assert.ok(skin.indices.length > 0 && drawn.indices.length > 0 && sheetFaces(9, 6).length === 80);

// What lies around a place, and all of it kept and brought back: it goes on the same.
const solids: WorldSolidAround[] = world.around({center: [2, .5, 2], halfExtents: [1, 1, 1]}).solids;
assert.ok(solids.some(solid => solid.kind === 'body' && solid.id === 'buoy'));
const snapshot = structuredClone(world.checkpoint()), checkpoint = JSON.parse(JSON.stringify(host.checkpoint())) as ReturnType<typeof host.checkpoint>;
const again = await createWorld(document, {snapshot}), beside = createLatticeWorld(again, {steps: STEPS, lattices, basins}, {checkpoint});
for (let tick = 0; tick < 30; tick++) { host.step(); beside.step(); }
assert.deepEqual(beside.peek('banner').positions, host.peek('banner').positions);
assert.deepEqual(again.pose('buoy'), world.pose('buoy'));

// A solver of one's own in a network, and a law of one's own between two: typed from end to end.
interface Tank { level: number }
const tank = (id: string, level: number): NetworkSide<Tank, Tank> => ({id, observes: 'tank', period: .1, exchanges: {volume: 1}, resolution: {period: .1}, identity: id, initial: () => ({level}), view: state => state,
  amount: ({level}) => ({volume: level}), supplied: () => ({volume: 0}), advance: ({level}, bank) => ({level: level + ((bank['volume'] as Float64Array)[0] ?? 0)}), encode: state => state, decode: saved => saved as Tank});
const pipe: NetworkLaw<Tank, Tank, Float64Array> = {id: 'pipe/1', reads: 'tank', exchange(a, b, h, intoA, intoB) { const flow = 2 * (b.level - a.level) * h; intoA[0]! += flow; intoB[0]! -= flow; return {volume: [Math.abs(flow)]}; }};
const pipes = createCouplingNetwork({dt: .1, scheme: 'iterated', quantities: [{name: 'volume', unit: 'm³'}], sides: [tank('left', 3), tank('right', 1)], links: [{between: ['left', 'right'], quantity: 'volume', law: pipe}]});
for (let n = 0; n < 60; n++) pipes.advance(n);
assert.ok(Math.abs((pipes.side('left') as Tank).level - 2) < 1e-6);
if (false) {
  // @ts-expect-error a bead of a rope is tied to a point of three numbers
  createLatticeWorld(world, {lattices: [{id: 'tether', spec: tether, attach: [{node: 8, body: 'buoy', point: [0, 0]}]}]});
  // @ts-expect-error a cord has 4, 8, 16 or 32 sides
  createLatticeSkin(tether, {radius: .01, sides: 6});
  // @ts-expect-error water is felt by a name of a basin
  createSpringLattice(tether, {water: 'pond'});
}
for (const each of [beside, host]) each.dispose();
for (const each of [again, world]) each.dispose();
console.log(`Installed ropes and cloth: ${broken} links broken, a shred of ${shred.part.nodes.length} beads carried by the world, drawn in ${drawn.indices.length / 3} triangles; brought back to the last bit.`);
