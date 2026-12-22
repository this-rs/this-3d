// A session with no physics in it: what the links do to the messages, over
// long runs and many links. The world only counts its ticks; the client
// confirms receipts in order within its window, as a predicted client does.
import {createSessionClient, createSessionHost, decodeMessage} from '@this-rs/3d/session';

const DOCUMENT = '5e'.repeat(32);
export function countingWorld() {
  let tick = 0;
  return {
    get tick() { return tick; },
    actor: id => ({intent: (move, observedAt, extra = {}) => ({actor: id, move, observedAt, ...extra})}),
    step: commands => ({tick: ++tick, commands: commands.map(row => ({...row})), events: commands.map(({actor}) => ({id: actor, position: [tick, 0, 0]}))}),
  };
}
export function countingClient(actor, window) {
  let confirmed = 0, tick = 0;
  const held = new Set();
  return {
    status: 'live', refused: 0,
    get confirmedTick() { return confirmed; }, get tick() { return tick; },
    input(move) {
      if (tick - confirmed >= window) { this.refused++; return undefined; }
      return {actor, tick: tick++, move};
    },
    async receive({tick: at}) {
      if (at > confirmed && at <= confirmed + window) held.add(at);
      while (held.delete(confirmed + 1)) confirmed++;
      tick = Math.max(tick, confirmed);
    },
  };
}
/** One client over `net`, for `ticks`, `lead` ticks ahead of the authority. What came of it. */
export async function follow({net, ticks = 2000, lead, window = 32, client: options = {}, name = 'alpha'}) {
  const world = countingWorld(), host = createSessionHost(world, {actors: ['alpha'], run: 'r', document: DOCUMENT, window, history: 1024});
  const client = countingClient('alpha', window), up = net.link(name + ':up'), down = net.link(name + ':down');
  const lost = new Set(), sent = new Map(), behind = [];
  let now = 0;
  const session = createSessionClient({client, document: DOCUMENT, window, ...options, send: bytes => up.send(now, bytes)});
  const connection = host.connect('alpha', {actor: 'alpha', send(bytes) {
    const {message} = decodeMessage(bytes), fate = down.send(now, bytes);
    if (message.k !== 'rcpt') return;
    const {tick} = message.receipt;
    if (!sent.has(tick) && fate === -1) lost.add(tick);
    sent.set(tick, (sent.get(tick) ?? 0) + 1);
  }});
  for (; now < ticks; now++) {
    for (const bytes of down.deliver(now)) await session.receive(bytes, now);
    while (session.status !== 'connecting' && client.tick < now + lead && session.input([1, 0]));
    session.tick(now);
    for (const bytes of up.deliver(now)) connection.receive(bytes);
    host.step();
    behind.push(host.tick - client.confirmedTick);
  }
  let settled = 0;
  for (; client.confirmedTick < host.tick && settled < 2000; now++, settled++) {
    for (const bytes of down.deliver(now)) await session.receive(bytes, now);
    session.tick(now);
    for (const bytes of up.deliver(now)) connection.receive(bytes);
  }
  const steady = behind.slice(50).sort((a, b) => a - b), extra = [...sent.values()].reduce((sum, times) => sum + times - 1, 0);
  return {ticks, lost: lost.size, resent: extra, perLost: extra / lost.size, behind: steady.reduce((a, b) => a + b, 0) / steady.length,
    late: steady[Math.floor(steady.length * .95)], refused: client.refused, settled, caughtUp: client.confirmedTick === host.tick,
    up: session.stats().bytesOut / ticks, down: session.stats().bytesIn / ticks, roundTrip: session.roundTrip, patience: session.patience, applied: host.stats().input.accepted, repaired: host.stats().input.repaired, sent: client.tick};
}
