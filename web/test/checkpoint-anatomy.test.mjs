import {ok} from 'node:assert/strict';
import test from 'node:test';
import {perBody, priceOf, prices} from '../support/checkpoint-anatomy.mjs';

test('the bytes of a checkpoint are those of what it holds: a law read from six crowds predicts six others', async t => {
  const bytes = await prices();
  t.diagnostic('bytes: ' + Object.entries(bytes).map(([thing, value]) => `${thing} ${value.toFixed(0)}`).join(', '));
  // Crowds the law was not read from. The first is the one of entities.test.mjs, about 4 kB a body.
  const crowds = {
    'boxes on a slab flush with the ground': {},
    'balls on a slab flush with the ground': {solid: 'sphere'},
    'boxes on the ground alone': {floor: 'under'},
    'boxes side by side, 10 cm apart': {gap: .6},
    'boxes in contact with their neighbours': {gap: .52},
    'balls in contact with their neighbours': {solid: 'sphere', gap: .505},
  };
  const rows = {};
  for (const [name, options] of Object.entries(crowds)) {
    const row = rows[name] = await perBody(options), predicted = priceOf(bytes, row);
    t.diagnostic(`${name}: ${row.binary.toFixed(0)} bytes a body, ${predicted.toFixed(0)} predicted, and ${row.json.toFixed(0)} of JSON of which ${row.document.toFixed(0)} are the document`);
    ok(Math.abs(predicted / row.binary - 1) < .05, `${name}: ${row.binary} bytes, ${predicted} predicted`);
  }
  // What the four kilobytes are: a fifth for the body itself, half for the points of its contacts.
  const flush = rows['boxes on a slab flush with the ground'], share = value => value / flush.binary;
  ok(share(bytes.bodies) < .25 && share(bytes.groundPoints * flush.groundPoints) > .45);
  // Two floors at one height are two contacts for everything that stands there.
  ok(flush.grounded > 1.7 && rows['boxes on the ground alone'].grounded < 1.01 && flush.binary > 1.5 * rows['boxes on the ground alone'].binary);
});
