// What is loaded, one axis at a time, at one, two and four times: the rest of a scene stays as it is, so that a curve is that of
// one thing. Nothing is drawn here and nothing is random at run time: a server opens these as a page does. Public entry points of
// the package only.
import {createCellStreams} from '@this-rs/3d/cell-publication';
import {decodeTile, encodeTile} from '@this-rs/3d/cell-tiles';
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, initialGraphState, poseOf} from '@this-rs/3d/pose-graph';
import {createWorld} from '@this-rs/3d/world';
import {SCALES, loadCorpus} from './corpus.mjs';

/** What each axis multiplies, and how many of them there are at one time. `drawn` ones have nothing to do without a picture. */
export const AXES = Object.freeze({
  bodies: {of: 'falling crates and balls', count: 24}, instances: {of: 'instanced solids of four kinds that cast shadows', count: 1024, drawn: true}, rigs: {of: 'characters of 64 bones in a blend of two clips', count: 8},
  cells: {of: 'cells of 32 × 32 around travellers at 32 m/s', count: 25}, worlds: {of: 'worlds of 24 falling bodies at a time', count: 1}});
export const COUNT = (axis, scale) => AXES[axis].count * scale;

const walk = (world, ids) => ids.map((id, n) => world.actor(id).intent([Math.cos(world.tick / 40 + n), Math.sin(world.tick / 40 + n)].map(v => v * .99), world.tick));
/** A world that is stepped with whoever walks in it. */
async function peopled(source, make) {
  const world = await make(source), ids = source.simulation.actors.map(({id}) => id);
  return {world, tick: () => world.step(walk(world, ids)), dispose: () => world.dispose()};
}

// Characters: a chain of bones, three clips that move every one of them, and a pace that changes as time goes.
const BONES = 64, about = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
export function character(bones = BONES) {
  const names = Array.from({length: bones}, (_, i) => 'bone' + i);
  const clip = (length, swing) => ({length, loop: true, keys: [0, .25, .5, .75, 1].map(phase => ({tick: Math.round(phase * length), pose: Object.fromEntries(names.map((name, i) => [name, {rotation: about(swing * Math.sin(2 * Math.PI * phase + i * .37))}]))}))});
  return admitPoseGraph({format: GRAPH_FORMAT, rig: {bones: names.map((name, i) => ({name, ...(i && {parent: names[i - 1]}), rest: {position: [0, i ? -.1 : 1, 0]}}))},
    clips: {idle: clip(48, .05), walk: clip(40, .5), run: clip(24, .9)}, parameters: {speed: {default: 0, min: 0, max: 8}},
    states: {idle: {clip: 'idle'}, move: {blend: {parameter: 'speed', samples: [{at: 1, clip: 'walk'}, {at: 5, clip: 'run'}]}}}, initial: 'idle',
    transitions: [{from: 'idle', to: 'move', ticks: 40, when: [{parameter: 'speed', above: .5}]}, {from: 'move', to: 'idle', ticks: 40, when: [{parameter: 'speed', below: .5}]}]});
}
export function crowd(count) {
  const graph = character(), all = Array.from({length: count}, (_, k) => ({state: initialGraphState(graph), pace: k * .7, pose: null}));
  let tick = 0;
  return {all, tick() {
    for (const one of all) { const speed = {speed: 3 + 3 * Math.sin(tick / 90 + one.pace)}; one.state = advanceGraph(graph, one.state, speed); one.pose = poseOf(graph, one.state, speed); }
    tick++;
  }};
}

// A country read by cells: a function of where one is, written as files are, and decoded as they come.
export const SIZE = 64;
export const heightAt = (x, z) => 9 * Math.sin(x / 97) * Math.cos(z / 83) + 2.2 * Math.sin(x / 23 + z / 31) + .35 * Math.sin(x / 4.7) * Math.sin(z / 5.9) + 4;
const named = cell => 'cell' + cell.map(v => (v < 0 ? '-n' : '-') + Math.abs(v)).join('');
export function countryFiles() {
  const held = new Map(), cells = 32, step = SIZE / cells;
  return cell => {
    const name = named(cell);
    if (!held.has(name)) {
      const heights = [];
      for (let i = -1; i <= cells + 1; i++) for (let j = -1; j <= cells + 1; j++) heights.push(heightAt((cell[0] - .5) * SIZE + i * step, (cell[1] - .5) * SIZE + j * step));
      held.set(name, encodeTile({cells: [cells, cells], size: [SIZE, SIZE], apron: 1, heights}));
    }
    return held.get(name);
  };
}
// The first is in the middle: the frame of the world goes with it, and nobody is a kilometre away.
const LANE = 7 * SIZE, START = 10, SPEED = 32, lane = k => [0, 1, -1, 2][k] * LANE;
export function countryOf(travellers) {
  const ids = Array.from({length: travellers}, (_, k) => 'traveller-' + k), tile = {id: 'tile', mode: 'fixed', activation: 'streamed', friction: .9, shape: {kind: 'surface', surface: 'flat'}};
  return {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'tile', primitive: {kind: 'box'}}, ...ids.map((id, k) => ({id, position: [START, heightAt(START, lane(k)) + .7, lane(k)], primitive: {kind: 'sphere', radius: .6}}))]},
    simulation: {belowWorld: -100, surfaces: [{id: 'flat', kind: 'heights', cells: [1, 1], size: [SIZE, SIZE], heights: [0, 0, 0, 0]}], bodies: [tile, ...ids.map(id => ({id, mode: 'dynamic', shape: {kind: 'sphere', radius: .6}, friction: .9}))]}};
}
/** Travellers a lane apart, each over a square of five cells that comes with them. `view` is what else is told of a cell that comes and goes. */
async function country(travellers, make, {files = countryFiles(), view} = {}) {
  const world = await make(countryOf(travellers)), ids = Array.from({length: travellers}, (_, k) => 'traveller-' + k), held = {tiles: 0}, before = new Map();
  const streams = createCellStreams({cellSize: SIZE, recentre: {beyond: 256}, ...(view ? {view} : {}), ground: {loadRadius: 2, keepRadius: 2, maxResident: 64 * travellers, maxLoading: 12 * travellers, async prepare(cell) {
    const {cells, size, apron, heights} = decodeTile(files(cell));
    held.tiles++;
    return {spawn: {body: named(cell), like: 'tile', position: [cell[0] * SIZE, 0, cell[1] * SIZE], surface: {kind: 'heights', cells, size, apron, heights}}, bytes: {ram: 4 * heights.length}, dispose() { held.tiles--; }};
  }}});
  const places = () => ids.map(id => world.pose(id).position.map((v, k) => v + world.origin[k]));
  const look = () => { const now = places(); streams.focus(now.map(([x, , z]) => [x, z])); return now; };
  // Nobody is born over nothing.
  look();
  for (let round = 0; round < 60 && (round < 2 || streams.missing().length); round++) { streams.pump(); await streams.settled(); if (streams.stats().ground.ready) streams.step(world, []); }
  return {world, streams, held, dispose() { streams.close(); world.dispose(); }, tick() {
    const wrenches = look().map((here, k) => {
      const id = ids[k], was = before.get(id) ?? here, speed = here.map((v, axis) => (v - was[axis]) * 60), push = (wanted, axis) => Math.max(-60, Math.min(60, 4 * (wanted - speed[axis])));
      before.set(id, here);
      return {body: id, atTick: world.tick, force: [push(SPEED, 0), 0, push(.5 * (lane(k) - here[2]), 2)]};
    });
    streams.pump();
    return streams.step(world, [], {wrenches});
  }};
}

/**
 * Opens a load: `{tick, dispose, world, …}`, where `tick` is what one sixtieth of a second asks of a processor. `make` stands
 * for `createWorld`, for who counts worlds.
 */
export async function openLoad(axis, scale, {make = createWorld, ...more} = {}) {
  if (!Object.hasOwn(AXES, axis) || !SCALES.includes(scale)) throw new RangeError('load: an axis, at 1, 2 or 4 times');
  if (axis === 'bodies') return peopled(loadCorpus(scale), make);
  if (axis === 'cells') return country(scale, make, more);
  if (axis === 'rigs') { const people = crowd(COUNT(axis, scale)); return {people, tick: people.tick, dispose() {}}; }
  if (axis === 'instances') return {tick() {}, dispose() {}};
  const worlds = [];
  for (let k = 0; k < COUNT(axis, scale); k++) worlds.push(await peopled(loadCorpus(1, 0x10ad + k), make));
  return {worlds, tick() { for (const {tick} of worlds) tick(); }, dispose() { for (const one of worlds) one.dispose(); }};
}
