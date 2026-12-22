// The compact form of a message: the same values, to the bit, in fewer bytes;
// and bytes that are not one are refused, not guessed at.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {packValue, unpackValue} from '../src/compact.js';
import {createWorld} from '@this-rs/3d/world';
import {decodeMessage, encodeMessage} from '@this-rs/3d/session';
import {pad, source} from '../support/session-bench.mjs';
import {seeded} from '../support/random.mjs';

const same = (a, b) => typeof a === 'number' ? Object.is(a, b) : Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((v, k) => same(v, b[k]))
  : a !== null && typeof a === 'object' ? b !== null && typeof b === 'object' && same(Object.keys(a), Object.keys(b)) && Object.keys(a).every(key => same(a[key], b[key])) : a === b;
test('any JSON value comes back the same to the bit, keys in the same order', () => {
  const random = seeded(313), pick = list => list[Math.floor(random() * list.length)];
  const number = () => pick([() => Math.floor(random() * 200) - 60, () => Math.round((random() - .5) * 2 ** 50), () => Math.fround(random() * 100), () => random() - .5, () => Math.round(random() * 1e4) / 1e4, () => pick([0, -0, 63, 64, -16, -17, 2 ** 53, -(2 ** 51), 5e-324, 1.7976931348623157e308, .1, 1 / 3])])();
  const text = () => pick(['tick', 'position', 'alpha', 'zone-7', '', 'é漢🙂', 'x'.repeat(200), String(Math.floor(random() * 5))]);
  const value = depth => pick([number, number, text, () => null, () => random() < .5, ...(depth < 5 ? [() => Array.from({length: Math.floor(random() * 20)}, () => value(depth + 1)), () => Object.fromEntries(Array.from({length: Math.floor(random() * 18)}, () => [text(), value(depth + 1)]))] : [])])();
  let packed = 0, written = 0;
  for (let k = 0; k < 4000; k++) {
    const before = value(0), bytes = packValue(before);
    ok(same(unpackValue(bytes), before), JSON.stringify(before));
    packed += bytes.length; written += JSON.stringify(before).length;
  }
  ok(packed < written);
  for (const wrong of [NaN, Infinity, undefined, () => 1, 1n, [NaN]]) throws(() => packValue(wrong), TypeError);
  let deep = 1;
  for (let k = 0; k < 20; k++) deep = [deep];
  throws(() => packValue(deep), RangeError);
});

test('bytes that are not one compact value are refused: cut short, left over, unknown, too long to be true', () => {
  const bytes = packValue({k: 'rcpt', run: 'run-1', receipt: {tick: 900, commands: [{actor: 'alpha', move: [.6, -.8]}], events: [{id: 'alpha', position: [1.5, Math.PI, -3]}]}});
  for (let cut = 0; cut < bytes.length; cut++) throws(() => unpackValue(bytes.subarray(0, cut)), 'cut at ' + cut);
  throws(() => unpackValue(new Uint8Array([...bytes, 0])));
  for (const wrong of [[0xc0], [0xd1, 0], [0xdc, 255, 255, 3], [0xd0, 200, 1, 65], [0xd5, 128, 0], [0xd5, ...Array(9).fill(255)], [0x61, 5, 5], [0x62, 0x80, 1, 0x80, 2], [0xd6, 0, 0, 0xc0, 0x7f], [0xd0, 1, 0xff], [0x61, 0xd0, 9, ...new TextEncoder().encode('__proto__'), 1]])
    throws(() => unpackValue(new Uint8Array(wrong)), JSON.stringify(wrong));
  // Hostile bytes never escape the decoder of messages either.
  const random = seeded(99);
  for (let k = 0; k < 3000; k++) {
    const noise = Uint8Array.from({length: 2 + Math.floor(random() * 60)}, () => Math.floor(random() * 256));
    noise[0] = 0xc3;
    ok(['malformed', 'version', 'oversize'].includes(decodeMessage(noise).reason));
  }
  const flipped = encodeMessage({k: 'need', run: 'run-1', from: 3, to: 9}, {codec: 'compact'});
  deepEqual(decodeMessage(flipped), {ok: true, codec: 'compact', message: {v: 2, k: 'need', run: 'run-1', from: 3, to: 9}});
  flipped[1] = 9;
  deepEqual(decodeMessage(flipped), {ok: false, reason: 'version'});
});

test('the receipts, commands and states of a real run, in both forms: the same messages, in a third to a half of the bytes', async t => {
  const world = await createWorld(source), sums = {};
  t.after(() => world.dispose());
  const weigh = message => {
    const text = encodeMessage(message, {maxStateBytes: 1 << 20}), compact = encodeMessage(message, {maxStateBytes: 1 << 20, codec: 'compact'}), read = bytes => decodeMessage(bytes, {maxStateBytes: 1 << 20}).message;
    ok(same(read(compact), read(text)), message.k);
    const sum = sums[message.k] ??= {count: 0, json: 0, compact: 0};
    sum.count++; sum.json += text.length; sum.compact += compact.length;
  };
  for (let k = 0; k < 240; k++) {
    const commands = ['alpha', 'beta'].map(actor => ({actor, tick: world.tick, move: pad(actor, world.tick)}));
    for (const command of commands) weigh({k: 'cmd', run: 'run-1', command});
    weigh({k: 'rcpt', run: 'run-1', receipt: world.step(commands.map(({actor, move, tick}) => world.actor(actor).intent(move, tick)))});
  }
  weigh({k: 'state', run: 'run-1', document: 'ab'.repeat(32), state: world.visible()});
  weigh({k: 'hello', document: 'ab'.repeat(32), from: 0}); weigh({k: 'need', run: 'run-1', from: 200, to: 231});
  const share = Object.fromEntries(Object.entries(sums).map(([kind, {count, json, compact}]) => [kind, {json: Math.round(json / count), compact: Math.round(compact / count), share: +(compact / json).toFixed(2)}]));
  ok(share.rcpt.share < .36 && share.cmd.share < .5 && share.state.share < .5, JSON.stringify(share));
  equal(sums.rcpt.count, 240);
  t.diagnostic(JSON.stringify(share));
});
