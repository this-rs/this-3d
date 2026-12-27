import test from 'node:test';
import assert from 'node:assert/strict';
import {openPictures, shelfOf} from '../src/virtual-geometry.js';

/** A page that is the same all over, and where the pages of the file lie: so far apart that each is read by itself. */
const one = new Uint8Array(new Uint32Array([256 << 16, 0, 0, 0, 0, 0]).buffer), at = k => 1e6 + 200_000 * k;

// The thread that reads files, in place of the browser's: it keeps what it is asked for until the test answers it. In a file of its own, for the
// reader keeps the first thread that it is given.
const reading = new Map(), stopped = [];
let thread = null;
globalThis.document = {};
globalThis.Worker = class {
  constructor() { thread = this; }
  postMessage({id, begins, stop}) {
    if (!stop) return void reading.set(id, (begins - 1e6) / 200_000);
    stopped.push([id, reading.get(id)]);
    reading.delete(id);
  }
};
const settle = () => new Promise(done => { setImmediate(done); });
const answer = async id => { thread.onmessage({data: {id, bytes: one.slice().buffer}}); await settle(); };

test('many parts of a file are read at once, and at another place those on their way that are of no use there are broken off', async () => {
  const shelf = shelfOf([2048, 2048]), pages = shelf.pages.length, table = 13, index = new Uint32Array(table + 2 * pages);
  index.set([0x53434950, 1, 1, pages, table, 0, 0, 0, 2048, 2048, 0, 0, 0xffffffff]);
  for (let k = 0; k < pages; k++) index.set([at(k) / 4, 24], table + 2 * k);
  const source = await openPictures(new Blob([index])), came = [], failed = [];
  const ask = (...some) => some.forEach(which => source.page(which).then(() => came.push(which), () => failed.push(which)));
  const waiting = () => [...reading.values()], many = (from, to) => Array.from({length: to - from}, (_, k) => from + k);
  ask(...many(0, 40));
  await settle();
  assert.deepEqual(waiting(), many(0, 32), 'thirty-two at once, those first that were asked for first');
  // Not at another place: what is on its way goes on, and what nobody has begun to read is called back.
  assert.deepEqual(source.forget(which => which === 5 || which === 35), [32, 33, 34, 36, 37, 38, 39]);
  assert.equal(stopped.length, 0);
  // At another place, where 5 is still looked at: all others are called back, and those on their way are broken off.
  const old = [...reading.keys()];
  assert.deepEqual(source.forget(which => which === 5, true), [35, ...many(0, 5), ...many(6, 32)]);
  assert.deepEqual(stopped.map(([, which]) => which), [...many(0, 5), ...many(6, 32)]);
  // Their places are free at once; and a second call says nothing of them again.
  assert.deepEqual(source.forget(which => which === 5, true), []);
  await settle();
  ask(100, 101);
  await settle();
  assert.deepEqual(waiting(), [5, 100, 101]);
  // An answer that was on its way when its read was broken off is let be.
  await answer(old[0]);
  for (const id of [...reading.keys()]) await answer(id);
  assert.deepEqual([came, failed], [[5, 100, 101], []]);
});
