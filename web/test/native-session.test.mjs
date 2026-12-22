// The compact form and the digest of a document, written twice: here and in
// Rust. Both must read and write the same bytes.
import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {packValue, unpackValue as unpack} from '../src/compact.js';
import {documentDigest} from '@this-rs/3d/session';
import {field} from '../support/crowd-bench.mjs';
import {seeded} from '../support/random.mjs';
import {source} from '../support/session-bench.mjs';

const peer = process.env.THIS_3D_SESSION_PEER, needed = {skip: peer ? false : 'needs THIS_3D_SESSION_PEER'};
const run = (args, input) => { const {status, stdout, stderr} = spawnSync(peer, args, {input, maxBuffer: 1 << 28}); equal(status, 0, String(stderr)); return stdout; };
const frame = bytes => { const head = Buffer.alloc(4); head.writeUInt32BE(bytes.length); return Buffer.concat([head, bytes]); };
const random = seeded(2026), pick = list => list[Math.floor(random() * list.length)];
const number = () => pick([() => Math.floor(random() * 300) - 90, () => Math.round((random() - .5) * 2 ** 53), () => Math.fround(random() * 100 - 50), () => random() - .5, () => Math.round(random() * 1e5) / 1e4, () => (random() - .5) * 10 ** Math.floor(random() * 60 - 30),
  () => pick([0, -0, 63, 64, -16, -17, 2 ** 51, -(2 ** 51), 2 ** 53, 5e-324, 1.7976931348623157e308, .1, 1e21, 123456789012345680000, 1e-7, 1 / 3])])();
const text = () => pick(['tick', 'position', 'alpha', 'zone-7', '', 'é漢🙂\n"\\\u0001', 'x'.repeat(150), 'k' + Math.floor(random() * 6), '\u2028']);
const value = depth => pick([number, number, number, text, () => null, () => random() < .5, ...(depth < 5 ? [() => Array.from({length: Math.floor(random() * 20)}, () => value(depth + 1)), () => Object.fromEntries(Array.from({length: Math.floor(random() * 18)}, () => [text(), value(depth + 1)]))] : [])])();

test('what one side packs the other reads, to the bit, and packs again into the same bytes; what is not a value both refuse', needed, () => {
  const values = Array.from({length: 3000}, () => value(0)), packed = values.map(each => packValue(each));
  const noise = Array.from({length: 1500}, () => Uint8Array.from({length: 1 + Math.floor(random() * 40)}, () => Math.floor(random() * 256)));
  const out = run(['codec'], Buffer.concat([...packed, ...noise].map(frame)));
  let at = 0;
  const next = () => { const size = out.readUInt32BE(at), bytes = out.subarray(at + 4, at + 4 + size); at += 4 + size; return bytes; };
  values.forEach((each, k) => {
    equal(next().toString(), JSON.stringify(each), 'value ' + k);
    deepEqual(new Uint8Array(next()), packed[k], 'bytes of value ' + k);
  });
  let refused = 0;
  for (const bytes of noise) {
    const said = next().toString(), again = next();
    let here;
    try { here = JSON.stringify(unpack(bytes)); } catch { here = 'refused'; }
    equal(said, here, [...bytes].join(' '));
    if (said === 'refused') refused++; else ok(again.length <= bytes.length);
  }
  ok(refused > 1000 && refused < 1500, `${refused} refused`);
  equal(at, out.length);
});

test('a document has the same digest on both sides', needed, async () => {
  const stage = mkdtempSync(join(tmpdir(), 'this-3d-digest-'));
  try {
    const documents = [source, field(8), ...Array.from({length: 24}, () => ({scene: value(1), other: value(1), n: number()}))];
    for (const document of documents) {
      writeFileSync(join(stage, 'document.json'), JSON.stringify(document, null, Math.floor(random() * 3)));
      equal(run(['digest', join(stage, 'document.json')]).toString().trim(), await documentDigest(JSON.parse(JSON.stringify(document))));
    }
  } finally { rmSync(stage, {recursive: true, force: true}); }
});
