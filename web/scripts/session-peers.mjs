// One authority in Node and three peers outside it, in real time: a page of a
// real browser that predicts its walker over a WebSocket, a second page that
// comes in when the first receipts are long gone, and a native client over TCP
// that is told what lies around its walker. The pages end on the checkpoint of
// the authority, the native client on its places.
//
// THIS_3D_SESSION_PEER=…/session-peer CHROME_PATH=… node scripts/session-peers.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {createSessionHost, decodeMessage, documentDigest} from '@this-rs/3d/session';
import {createWorld} from '@this-rs/3d/world';
import {checkpointDigest} from '../support/checkpoint-size.mjs';
import {entitiesOf, field} from '../support/crowd-bench.mjs';
import {acceptSocket} from '../support/websocket-server.mjs';

assert.ok(process.env.THIS_3D_SESSION_PEER, 'build the native client and set THIS_3D_SESSION_PEER');
const TICKS = 630, LATE = 330, HISTORY = 128, KEYFRAMES = 90;
const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/session-peer.html';
const allowed = path => path === fixture || (/^\/(?:src|support)\/[\w.-]+\.m?js$/.test(path) || /^\/node_modules\/@dimforge\/rapier3d-compat\/dist\/[\w./-]+\.m?js$/.test(path)) && !path.includes('..');

const source = field(6, {spacing: 7}), document = await documentDigest(source);
const host = createSessionHost(await createWorld(source), {actors: ['a0', 'a1', 'a2'], run: 'peers-' + process.pid, document, history: HISTORY, maxReceiptBytes: 1 << 18,
  rebuild: visible => createWorld(source, {visible}), areas: {cell: 8, reach: 1}, entities: entitiesOf(source)});
const verdicts = {}, traffic = {}, heard = (connection, bytes) => { const verdict = connection.receive(bytes); verdicts[verdict] = (verdicts[verdict] ?? 0) + 1; };
const metered = (name, send) => { const row = traffic[name] = {messages: 0, bytes: 0, kinds: {}}; return bytes => { row.messages++; row.bytes += bytes.length; const {k} = decodeMessage(bytes, {maxReceiptBytes: 1 << 18}).message; row.kinds[k] = (row.kinds[k] ?? 0) + 1; send(bytes); }; };

const server = createServer(async (req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
    res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(await readFile(resolve(root, '.' + pathname)));
  } catch { res.writeHead(404).end(); }
});
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://127.0.0.1'), actor = url.searchParams.get('actor');
  if (url.pathname !== '/session' || !['a0', 'a1'].includes(actor)) return socket.destroy();
  let connection;
  const web = acceptSocket(req, socket, {heard: bytes => heard(connection, bytes), closed: () => connection?.close()});
  if (web) connection = host.connect(actor, {actor, send: metered('page ' + actor, web.send)});
});
// Four bytes of length, then the message; the first one says who connects.
const wires = net.createServer(socket => {
  let buffer = Buffer.alloc(0), connection;
  const frame = bytes => { const head = Buffer.alloc(4); head.writeUInt32BE(bytes.length); socket.write(Buffer.concat([head, bytes])); };
  socket.setNoDelay(true); socket.on('error', () => {}); socket.on('close', () => connection?.close());
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
      const bytes = new Uint8Array(buffer.subarray(4, 4 + buffer.readUInt32BE(0)));
      buffer = buffer.subarray(4 + bytes.length);
      if (connection) heard(connection, bytes);
      else connection = host.connect('native', {actor: new TextDecoder().decode(bytes), view: true, send: metered('native a2', frame)});
    }
  });
});
const listening = each => new Promise((ok, fail) => each.once('error', fail).listen(0, '127.0.0.1', () => ok(each.address().port)));
const stage = await mkdtemp(join(tmpdir(), 'this-3d-session-'));
let browser, native;
try {
  const [port, wire] = [await listening(server), await listening(wires)];
  await writeFile(join(stage, 'world.json'), JSON.stringify(source));
  browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}), args: ['--no-proxy-server']});
  const errors = [], open = async () => {
    const page = await browser.newPage({serviceWorkers: 'block'});
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${port}${fixture}`);
    await page.waitForFunction(() => window.ready);
    return page;
  };
  const [first, second] = [await open(), await open()];
  const peers = [first.evaluate(options => window.play(options), {source, actor: 'a0', codec: 'compact', until: TICKS, lead: 8})];
  const native_ = new Promise((ok, fail) => {
    let out = '', wrong = '';
    native = spawn(process.env.THIS_3D_SESSION_PEER, ['follow', '127.0.0.1:' + wire, join(stage, 'world.json'), 'a2', String(TICKS)], {stdio: ['ignore', 'pipe', 'pipe']});
    native.stdout.on('data', chunk => { out += chunk; }); native.stderr.on('data', chunk => { wrong += chunk; });
    native.on('close', code => code === 0 ? ok(JSON.parse(out)) : fail(new Error(`native client: ${code} ${wrong}`)));
  });
  native_.catch(() => {});
  // The authority waits for the first two, then keeps sixty ticks a second.
  for (let k = 0; host.stats().peers < 2 && k < 500; k++) await new Promise(done => setTimeout(done, 10));
  const started = performance.now();
  while (host.tick < TICKS) {
    if (performance.now() - started < host.tick * 1000 / 60) { await new Promise(done => setTimeout(done, 2)); continue; }
    host.step();
    if (host.tick % KEYFRAMES === 0 && host.tick < TICKS) await host.keyframe();
    if (host.tick === LATE) peers.push(second.evaluate(options => window.play(options), {source, actor: 'a1', codec: 'json', until: TICKS, lead: 8}));
  }
  const elapsed = performance.now() - started, checkpoint = await checkpointDigest(host.world.checkpoint());
  const guard = new Promise((_, fail) => setTimeout(() => fail(new Error('the peers did not get there')), 60_000).unref());
  const [early, late, told] = await Promise.race([Promise.all([...peers, native_]), guard]);

  for (const [name, page] of [['the first page', early], ['the late page', late]]) {
    assert.equal(page.status, 'live', `${name}: ${page.reason}`);
    assert.equal(page.confirmed, TICKS, name);
    assert.equal(page.checkpoint, checkpoint, `${name} ends on the checkpoint of the authority`);
    assert.ok(page.walked > 3, `${name} walked ${page.walked} m`);
    assert.ok(page.session.received > 0 && page.session.malformed === 0);
  }
  assert.deepEqual([early.session.adopted, late.session.adopted], [0, 1]);
  assert.ok(late.first >= LATE - KEYFRAMES && late.first % KEYFRAMES === 0, `it came in at tick ${late.first}`);
  assert.ok(LATE - HISTORY > 0 && early.client.keyframes === Math.ceil(TICKS / KEYFRAMES) - 1);

  // The native client: the walker it drives, and all that is within its cells.
  assert.deepEqual([told.run, told.tick], [host.run, TICKS]);
  const at = host.world.pose('a2').position, near = value => Math.floor(value / 8);
  const must = entitiesOf(source).filter(id => { const {position: [x, , z]} = host.world.pose(id); return Math.abs(near(x) - near(at[0])) <= 1 && Math.abs(near(z) - near(at[2])) <= 1; });
  for (const id of must) assert.ok(told.entities.some(row => row.id === id), id + ' is near and was not told');
  assert.ok(told.entities.length >= 2);
  for (const {id, position, rotation} of told.entities) {
    const there = host.world.pose(id);
    assert.ok(position.every((v, k) => Math.abs(v - there.position[k]) <= .0005 + 1e-9), `${id}: told ${position}, at ${there.position}`);
    assert.ok(rotation.every((v, k) => Math.abs(v - there.rotation[k]) <= .00005 + 1e-9), id);
  }
  const from = source.scene.nodes.find(({id}) => id === 'a2').position;
  assert.ok(host.world.journal().some(({commands}) => commands.some(({actor}) => actor === 'a2')) && Math.hypot(at[0] - from[0], at[2] - from[2]) > .5, 'the native client walked');
  assert.deepEqual(errors, []);
  assert.ok(!verdicts.malformed && !verdicts.foreign && !verdicts.run, JSON.stringify(verdicts));
  console.log(JSON.stringify({ticks: TICKS, seconds: Math.round(elapsed / 100) / 10, browser: early.agent.match(/Chrome\/[\d.]+/)?.[0], checkpoint: checkpoint.slice(0, 16), verdicts, traffic,
    first: {codec: 'compact', roundTrip: early.roundTrip, rollbacks: early.client.rollbacks, matched: early.client.matched, resimulated: early.client.resimulated},
    late: {codec: 'json', entered: late.first, rollbacks: late.client.rollbacks, matched: late.client.matched}, native: {views: told.views, bytes: told.bytesIn, entities: told.entities.length}}, null, 1));
  console.log('Session peers: OK');
} finally {
  native?.kill();
  await browser?.close();
  server.close(); wires.close(); host.world.dispose();
  await rm(stage, {recursive: true, force: true});
}
process.exit(0);
