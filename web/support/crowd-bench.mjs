// A field of walkers, each with a connection of its own: either every receipt
// goes to everyone, or everyone is told what lies around them.
import {createSessionHost, createViewClient, decodeMessage, documentDigest, encodeMessage} from '@this-rs/3d/session';
import {createWorld} from '@this-rs/3d/world';

const crate = {kind: 'box', width: .5, height: .5, depth: .5};
/** `count` walkers and as many crates, one of each every `spacing` metres. */
export function field(count, {spacing = 16, crates = count} = {}) {
  const side = Math.ceil(Math.sqrt(count)), at = (k, shift) => [((k % side) - (side - 1) / 2) * spacing + shift, 0, (Math.floor(k / side) - (side - 1) / 2) * spacing + shift];
  const walkers = Array.from({length: count}, (_, k) => 'a' + k), boxes = Array.from({length: crates}, (_, k) => 'c' + k);
  return {format: 'this.world/1', seed: 3, scene: {version: '2', nodes: [
    ...walkers.map((id, k) => ({id, position: at(k, 0), primitive: {kind: 'sphere', radius: .3}})),
    ...boxes.map((id, k) => { const [x, , z] = at(k, 1.2); return {id, position: [x, .25, z], primitive: crate}; }),
  ]}, simulation: {actors: walkers.map(id => ({id, radius: .3, speed: 3})), bodies: boxes.map(id => ({id, mode: 'dynamic', shape: {kind: 'box', halfExtents: [.25, .25, .25]}, density: 30}))}};
}
export const entitiesOf = document => [...document.simulation.actors, ...document.simulation.bodies].map(({id}) => id);
/** Walks that cross cells: each its own, round and forward. */
export const wander = (k, tick) => { const a = k * 2.4 + Math.sin(tick / 90 + k) * 2.5; return [Math.cos(a), Math.sin(a)]; };

const direct = {link: () => { const queue = []; return {send(_, bytes) { queue.push(bytes); }, deliver: () => queue.splice(0)}; }};
/**
 * One authority and a connection for each of its actors. `told(viewer, tick)`
 * is called each time a view was applied, with the world of the authority as
 * it was at the tick of that view, copied out by the caller through `keep`.
 */
export async function crowd({document, views, codec = 'compact', areas = {}, net = direct, ticks = 120, quiet = 0, keep, told, during, spawnable = []}) {
  const actors = document.simulation.actors.map(({id}) => id), digest = await documentDigest(document), world = await createWorld(document);
  const host = createSessionHost(world, {actors, run: 'field', document: digest, maxPeers: 256, ...(views ? {areas, entities: () => [...entitiesOf(document), ...spawnable]} : {})});
  const peers = actors.map((actor, k) => {
    const up = net.link(actor + ':up'), down = net.link(actor + ':down'), peer = {actor, k, up, down, bytes: {up: 0, down: 0}, messages: 0};
    const send = bytes => { peer.bytes.up += bytes.length; up.send(peer.now, bytes); };
    peer.client = views ? createViewClient({document: digest, codec, send}) : {
      // Only what a client of receipts says: a greeting, and commands.
      status: 'connecting', tick() { if (!this.said) { this.said = true; send(encodeMessage({k: 'hello', document: digest, from: 0}, {codec})); } },
      receive(bytes) { this.status = 'live'; return decodeMessage(bytes, {maxReceiptBytes: 1 << 20}).ok ? 'receipt' : 'malformed'; },
      command(command) { send(encodeMessage({k: 'cmd', run: 'field', command}, {codec})); return true; },
    };
    peer.connection = host.connect(actor, {actor, ...(views ? {view: true} : {}), send(bytes) { peer.bytes.down += bytes.length; peer.messages++; down.send(peer.now, bytes); }});
    return peer;
  });
  const spent = [], sizes = [];
  let warm;
  for (let now = 0; now < ticks + quiet; now++) {
    for (const peer of peers) {
      peer.now = now;
      for (const bytes of peer.down.deliver(now)) {
        const verdict = peer.client.receive(bytes, now);
        if (verdict === 'view') told?.(peer, peer.client);
      }
      peer.client.tick(now);
      if (now < ticks && peer.client.status === 'live') peer.client.command({actor: peer.actor, tick: world.tick + 6, move: wander(peer.k, world.tick)});
      for (const bytes of peer.up.deliver(now)) peer.connection.receive(bytes);
    }
    const before = host.stats().bytesOut, started = performance.now();
    host.step(during?.(world));
    spent.push(performance.now() - started); sizes.push(host.stats().bytesOut - before);
    keep?.(world);
    if (now === 19) warm = peers.map(({bytes}) => ({...bytes}));
  }
  const steady = key => warm ? peers.reduce((sum, {bytes}, k) => sum + bytes[key] - warm[k][key], 0) / (ticks + quiet - 20) : 0;
  const result = {host: host.stats(), peers, world, tick: world.tick, down: steady('down'), up: steady('up'), spent: spent.slice(20)};
  return result;
}
