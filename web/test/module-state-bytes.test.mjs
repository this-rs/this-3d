import test from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {MODULE_API, createModuleHost} from '../src/modules.js';

const world = () => ({tick: 0, step() { return {tick: ++this.tick}; }});
const module = (stateBytes, tick, options = {}) => ({
  api: MODULE_API, id: 'notice', version: 1, requires: [],
  budget: {commands: 0, stateBytes}, tick, ...options,
});

test('UTF-8 budget accepts the exact serialized boundary and keeps the previous state on overflow', () => {
  for (const [label, exact] of [['abcdef', 8], ['étéé', 9], ['😺', 6], ['\n', 4]]) {
    equal(Buffer.byteLength(JSON.stringify(label), 'utf8'), exact);
    for (const cap of [exact - 1, exact]) {
      const host = createModuleHost(world());
      host.register(module(cap, () => ({state: label})), '');
      const {modules: [report]} = host.step();
      equal(report.status, cap === exact ? 'ok' : 'fault', JSON.stringify([label, cap]));
      equal(host.state('notice').state, cap === exact ? label : '');
    }
  }
});

test('UTF-8 budget also applies at registration and migration', () => {
  const host = createModuleHost(world());
  throws(() => host.register(module(8, () => ({state: 'ok'})), 'étéé'), /8 bytes/);
  host.register(module(8, () => ({state: 'ok'})), '');
  let invoked = false;
  host.stage(module(8, () => { invoked = true; return {state: 'new'}; },
    {version: 2, migrate: () => 'étéé'}));
  const {modules: [report]} = host.step();
  deepEqual(report.reload, {outcome: 'rolled-back', from: 1, to: 2, reason: 'state exceeds 8 bytes'});
  equal(invoked, false);
  equal(host.state('notice').state, 'ok');
});
