// The scene of `scene.mjs` through a World, on a page or under Node: nothing here draws, and nothing here is of either.
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createWorld} from '@this-rs/3d/world';
import {ASSET} from './scene.mjs';

/** The catalogue of who runs it, from the bytes that it was handed. */
export const approve = bytes => createAssetCatalog([{...ASSET, bytes}]);
/** A world of the fixture, from its first tick or from a checkpoint. */
export const open = (fixture, assetCatalog, snapshot) => createWorld(fixture.world, {assetCatalog, ...(snapshot ? {snapshot} : {})});

/** A checkpoint as text, and back. */
export const write = checkpoint => JSON.stringify(checkpoint, (_, value) => value instanceof Uint8Array ? {bytes: Array.from(value)} : value);
export const readBack = text => JSON.parse(text, (_, value) => Array.isArray(value?.bytes) ? Uint8Array.from(value.bytes) : value);

/** The commands and the orders of one tick of a fixture. */
export function asked({intents = [], wrenches = [], spawns = [], despawns = []}, now) {
  const at = list => list.filter(({atTick}) => atTick === now), orders = {wrenches: at(wrenches), spawns: at(spawns), despawns: at(despawns)};
  return [intents.filter(({tick, ticks = 1}) => tick <= now && now < tick + ticks).map(({actor, move, jump}) => ({actor, observedAt: now, move, ...(jump === undefined ? {} : {jump})})),
    Object.fromEntries(Object.entries(orders).filter(([, list]) => list.length))];
}
/** What a receipt and the poses that follow it say, as the native runner says it. */
export const frameOf = (world, nodes, {tick, despawned, events}, refused) => ({tick, ...(refused ? {refused: true} : {}), poses: nodes.map(({id, parent}) => parent === undefined ? world.pose(id) ?? null : undefined).filter(pose => pose !== undefined), despawned, ...(events.length ? {events} : {})});

/**
 * One tick of the fixture. A batch that the world refuses is not taken at all: what `untouched` reads before it and after it
 * is the same, and the tick goes on with the walk and the push alone.
 */
export function step(world, fixture, {untouched} = {}) {
  const [commands, orders] = asked(fixture, world.tick), {spawns, despawns, ...others} = orders;
  if (fixture.refusals !== 'told') return {receipt: world.step(commands, orders), refused: null};
  const before = untouched?.();
  try { return {receipt: world.step(commands, orders), refused: null}; }
  catch (error) { return {refused: {why: error.message, tick: world.tick, before, after: untouched?.()}, receipt: world.step(commands, others)}; }
}

/** What the rays of this tick meet. */
export const raysOf = (world, {rays = []}) => rays.filter(({tick}) => tick === world.tick).map(({id, tick, ...query}) => ({id, tick, hit: world.raycast(query) ?? null}));

/** The run as it is, or up to a tick: a frame for each tick, what the rays met, and what was refused. */
export function play(world, fixture, {until = fixture.ticks} = {}) {
  const frames = [], refusals = [], rays = raysOf(world, fixture);
  while (world.tick < until) {
    const {receipt, refused} = step(world, fixture, {untouched: () => JSON.stringify([world.tick, world.journal().length, world.checkpoint()])});
    if (refused) refusals.push(refused);
    frames.push(frameOf(world, fixture.world.scene.nodes, receipt, refused)); rays.push(...raysOf(world, fixture));
  }
  return {frames, rays, refusals};
}
