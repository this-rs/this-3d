import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  CINEMATIC_FORMAT, CINEMATIC_LIMITS, captureCinematicState, checkCinematic, cinematicTargets, createCinematicPlayer,
  eventsBetween, resolveCinematicCamera, restoreCinematicState, sampleCinematic, validateCinematic,
} from '@this-rs/3d/cinematic';
import * as root from '@this-rs/3d';

// The same cases are run by the Rust validator (crates/optics/tests/cinematic.rs).
const cases = JSON.parse(readFileSync(new URL('./support/cinematic-cases.json', import.meta.url), 'utf8'));
const format = CINEMATIC_FORMAT;
const messages = (doc, options) => checkCinematic(doc, options).errors.map(e => e.path + ': ' + e.message);
const go = {type: 'events', events: [{at: 0, name: 'go'}]};

const shots = () => ({format, duration: 10, skippable: true, tracks: [
  {type: 'camera', keys: [
    {at: 0, position: [0, 0, 0], target: [0, 0, -1], fov: 40},
    {at: 4, position: [8, 0, 0], target: [8, 0, -1], fov: 60},
    {at: 4, cut: true, position: [0, 10, 0], target: [0, 0, 0], fov: 30},
    {at: 8, position: [0, 20, 0], target: [0, 0, 0], fov: 30, ease: 'easeIn'},
  ]},
  {type: 'node', node: 'door', keys: [
    {at: 1, rotation: [0, 0, 0], visible: false},
    {at: 2, visible: true},
    {at: 3, rotation: [0, 90, 0], scale: 2},
    {at: 5, scale: [1, 4, 1], ease: 'step'},
  ]},
  {type: 'light', light: 0, keys: [{at: 0, intensity: 0, color: [1, 0, 0]}, {at: 10, intensity: 5, color: [0, 0, 1], ease: 'easeInOut'}]},
  {type: 'clip', node: 'hero', keys: [{at: 1, clip: 'Walk', speed: 2, loop: true}, {at: 3, stop: true}, {at: 6, clip: 'Wave'}]},
  {type: 'events', events: [{at: 0, name: 'start'}, {at: 2, name: 'line', data: {text: 'Hi'}}, {at: 10, name: 'end'}]},
  {type: 'events', events: [{at: 2, name: 'sfx'}, {at: 7.5, name: 'late'}]},
  {type: 'fade', keys: [{at: 0, value: 1}, {at: 2, value: 0, ease: 'easeOut'}]},
  {type: 'letterbox', keys: [{at: 0, value: 0.1}]},
]});

test('shared cases: admitted documents and every refusal family, with paths', () => {
  let admittedCount = 0;
  for (const {name, doc, scene, errors} of cases) {
    const options = scene ? {scene} : undefined;
    deepEqual(messages(doc, options), errors, name);
    if (errors.length) {
      throws(() => validateCinematic(doc, options), error => error instanceof TypeError &&
        error.message.startsWith(errors[0]) && error.errors.length === errors.length, name);
    } else {
      admittedCount++;
      const admitted = validateCinematic(doc, options);
      deepEqual(validateCinematic(admitted, options), admitted, name);
    }
  }
  equal(admittedCount, 6);
  ok(cases.length - admittedCount >= 25);
});

test('values that JSON cannot carry are refused too', () => {
  const key = extra => ({format, duration: 5, tracks: [{type: 'fade', keys: [{at: 0, value: 0, ...extra}]}]});
  deepEqual(messages(key({value: NaN})), ['tracks[0].keys[0].value: expected a number from 0 to 1']);
  deepEqual(messages(key({at: Infinity})), ['tracks[0].keys[0].at: expected a time in seconds from 0 to duration']);
  deepEqual(messages({...key(), duration: NaN}), ['duration: expected a number of seconds greater than 0 and at most 600']);
  deepEqual(messages(new (class Doc {})()), ['cinematic: expected an object']);
  deepEqual(messages({format, duration: 5, tracks: [new Map()]}), ['tracks[0]: expected an object']);
  const data = value => messages({format, duration: 5, tracks: [{type: 'events', events: [{at: 0, name: 'x', data: value}]}]});
  for (const value of [() => 1, new Date(0), {run: () => 1}, [undefined], 1n, Symbol('x'), {n: -Infinity}])
    equal(data(value).length, 1);
  deepEqual(data({text: 'ok', n: [1, 2]}), []);
});

test('bounds: tracks, keys per track, total keys and reported findings', () => {
  const events = n => ({type: 'events', events: Array.from({length: n}, () => ({at: 0, name: 'x'}))});
  deepEqual(messages({format, duration: 1, tracks: Array.from({length: 32}, () => events(1))}), []);
  deepEqual(messages({format, duration: 1, tracks: Array.from({length: 33}, () => events(1))}),
    ['tracks: expected an array of 1 to 32 tracks']);
  deepEqual(messages({format, duration: 1, tracks: [events(256)]}), []);
  deepEqual(messages({format, duration: 1, tracks: [events(257)]}), ['tracks[0].events: expected an array of 1 to 256 entries']);
  deepEqual(messages({format, duration: 1, tracks: Array.from({length: 8}, () => events(256))}), []);
  deepEqual(messages({format, duration: 1, tracks: [...Array.from({length: 8}, () => events(256)), events(1)]}),
    ['tracks: key budget exceeded: at most 2048 keys and events in total']);
  deepEqual(messages({format, duration: 600, tracks: [go]}), []);
  const noisy = {format, duration: 1, tracks: [{type: 'events', events: Array.from({length: 100}, () => ({at: 0, name: 'Bad Name'}))}]};
  equal(messages(noisy).length, CINEMATIC_LIMITS.errors);
});

test('approved clip names are checked when the host supplies them', () => {
  const doc = {format, duration: 5, tracks: [{type: 'clip', node: 'hero', keys: [{at: 0, clip: 'Run'}]}]};
  deepEqual(messages(doc, {clips: {hero: ['Walk', 'Wave']}}), ['tracks[0].keys[0].clip: unknown clip for node "hero"; allowed: Walk, Wave']);
  deepEqual(messages(doc, {clips: {hero: ['Run']}}), []);
  deepEqual(messages(doc, {clips: {other: []}}), []);
  throws(() => checkCinematic(doc, {clips: {hero: 'Run'}}), /clips/);
});

test('admission returns a detached frozen copy with defaults written out', () => {
  const source = shots(), admitted = validateCinematic(source);
  source.tracks[0].keys[0].position[0] = 99;
  source.duration = 1;
  equal(admitted.duration, 10);
  deepEqual(admitted.tracks[0].keys[0], {at: 0, position: [0, 0, 0], target: [0, 0, -1], fov: 40, ease: 'linear', cut: false});
  equal(admitted.tracks[0].path, 'linear');
  deepEqual(admitted.tracks[1].keys[2].scale, [2, 2, 2]);
  deepEqual(admitted.tracks[3].keys, [{at: 1, clip: 'Walk', speed: 2, loop: true}, {at: 3, stop: true}, {at: 6, clip: 'Wave', speed: 1, loop: false}]);
  deepEqual(admitted.tracks[6].color, [0, 0, 0]);
  throws(() => { admitted.tracks[0].keys[0].position[0] = 1; }, TypeError);
  throws(() => { admitted.duration = 2; }, TypeError);
  equal(validateCinematic({format, duration: 1, tracks: [go]}).skippable, false);
  // The root entry exposes the same functions.
  equal(root.sampleCinematic, sampleCinematic);
  equal(root.validateCinematic, validateCinematic);
});

const bits = value => {
  const out = [];
  (function walk(v) {
    if (typeof v === 'number') out.push(new BigUint64Array(new Float64Array([v]).buffer)[0]);
    else if (v !== null && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k]);
  })(value);
  return out;
};

test('sampling is pure: same time gives the same bits, in any order, from any copy', () => {
  const doc = validateCinematic(shots()), copy = JSON.parse(JSON.stringify(shots()));
  const times = Array.from({length: 241}, (_, i) => i / 24).concat([1 / 3, Math.PI, 3.9999999999, 4, 9.999]);
  const forward = times.map(t => sampleCinematic(doc, t));
  const backward = [...times].reverse().map(t => sampleCinematic(doc, t)).reverse();
  const raw = times.map(t => sampleCinematic(copy, t));
  deepEqual(backward, forward);
  deepEqual(raw, forward);
  for (let i = 0; i < times.length; i++) {
    deepEqual(bits(backward[i]), bits(forward[i]));
    deepEqual(bits(raw[i]), bits(forward[i]));
  }
  // Samples are fresh values: changing one changes neither the document nor the next sample.
  const first = sampleCinematic(doc, 2);
  first.camera.position[0] = 123; first.nodes[0].rotation[1] = 7; first.fade.color[0] = 1;
  deepEqual(sampleCinematic(doc, 2), forward[48]);
  for (const t of [NaN, Infinity, '1', undefined]) throws(() => sampleCinematic(doc, t), /time/);
});

test('interpolation is exact on keys, eased between them and held outside', () => {
  const doc = validateCinematic(shots());
  const camera = t => sampleCinematic(doc, t).camera;
  deepEqual(camera(0), {position: [0, 0, 0], follow: null, target: [0, 0, -1], lookAt: null, fov: 40, shot: 0});
  deepEqual(camera(2), {position: [4, 0, 0], follow: null, target: [4, 0, -1], lookAt: null, fov: 50, shot: 0});
  deepEqual(camera(1).position, [2, 0, 0]);
  // easeIn is cubic: half way in time is one eighth of the way in space.
  deepEqual(camera(6).position, [0, 11.25, 0]);
  deepEqual(camera(8).position, [0, 20, 0]);
  deepEqual(camera(9.5), camera(8));
  equal(sampleCinematic(doc, -5).time, 0);
  equal(sampleCinematic(doc, 50).time, 10);
  deepEqual(sampleCinematic(doc, 50), sampleCinematic(doc, 10));

  const value = (ease, t) => sampleCinematic({format, duration: 1, tracks: [
    {type: 'fade', keys: [{at: 0, value: 0}, {at: 1, value: 1, ease}]}]}, t).fade.value;
  deepEqual(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step'].map(ease => value(ease, 0.5)), [0.5, 0.125, 0.875, 0.5, 0]);
  equal(value('easeInOut', 0.25), 0.0625);
  equal(value('easeInOut', 0.75), 0.9375);
  for (const ease of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step']) {
    equal(value(ease, 0), 0);
    equal(value(ease, 1), 1);
  }
  equal(value('step', 0.999), 0);
  // A value that a + (b - a) would round is still returned exactly on its key.
  const awkward = {format, duration: 2, tracks: [{type: 'node', node: 'a', keys: [{at: 0.1, position: [0.1, 0.7, -0.3]}, {at: 1.7, position: [0.3, 0.1, 0.9]}]}]};
  deepEqual(sampleCinematic(awkward, 1.7).nodes[0].position, [0.3, 0.1, 0.9]);
  deepEqual(sampleCinematic(awkward, 0.1).nodes[0].position, [0.1, 0.7, -0.3]);
  deepEqual(sampleCinematic(awkward, 0).nodes[0].position, [0.1, 0.7, -0.3]);
});

test('a cut jumps on its instant and counts a new shot', () => {
  const doc = validateCinematic(shots());
  const before = sampleCinematic(doc, 4 - 1e-9).camera, at = sampleCinematic(doc, 4).camera;
  equal(before.shot, 0);
  ok(Math.abs(before.position[0] - 8) < 1e-6 && before.position[1] === 0);
  deepEqual(at, {position: [0, 10, 0], follow: null, target: [0, 0, 0], lookAt: null, fov: 30, shot: 1});
  // A cut later in time holds the previous key instead of blending.
  const held = {format, duration: 4, tracks: [{type: 'camera', keys: [
    {at: 0, position: [0, 0, 5], target: [0, 0, 0]}, {at: 2, cut: true, position: [9, 0, 5], target: [0, 0, 0]},
    {at: 3, cut: true, position: [0, 9, 5], target: [0, 0, 0]}]}]};
  deepEqual([0, 1, 1.999, 2, 2.5, 3, 4].map(t => sampleCinematic(held, t).camera.position[0]), [0, 0, 0, 9, 9, 0, 0]);
  deepEqual([0, 1.999, 2, 3, 4].map(t => sampleCinematic(held, t).camera.shot), [0, 0, 1, 2, 2]);
  equal(sampleCinematic(held, 1).camera.fov, null);
  // While a pose is held, the key ahead may use other sources: it is not read.
  for (const path of ['linear', 'catmullRom']) for (const jump of [{cut: true}, {ease: 'step'}]) {
    const switching = {format, duration: 4, tracks: [{type: 'camera', path, keys: [
      {at: 0, position: [0, 1, 5], target: [0, 0, 0]},
      {at: 2, follow: {node: 'hero', offset: [0, 2, 0]}, lookAt: {node: 'hero'}, ...jump},
      {at: 3, position: [3, 3, 3], target: [1, 1, 1], ...jump}]}]};
    deepEqual(sampleCinematic(switching, 1).camera,
      {position: [0, 1, 5], follow: null, target: [0, 0, 0], lookAt: null, fov: null, shot: 0});
    deepEqual(sampleCinematic(switching, 2.5).camera, {position: null, follow: {node: 'hero', offset: [0, 2, 0]},
      target: null, lookAt: {node: 'hero', offset: [0, 0, 0]}, fov: null, shot: jump.cut ? 1 : 0});
    deepEqual(sampleCinematic(switching, 3).camera.position, [3, 3, 3]);
  }
});

test('catmullRom passes through every key and bends between them', () => {
  const keys = [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]].map((position, at) => ({at, position, target: [1, 1, -9]}));
  const curve = path => validateCinematic({format, duration: 3, tracks: [{type: 'camera', path, keys}]});
  const curved = curve('catmullRom'), straight = curve('linear');
  for (let at = 0; at < 4; at++) deepEqual(sampleCinematic(curved, at).camera.position, keys[at].position);
  deepEqual(sampleCinematic(straight, 1.5).camera.position, [2, 1, 0]);
  // Uniform Catmull-Rom at the middle of the second span: 9/16 of the inner keys, -1/16 of the outer ones.
  deepEqual(sampleCinematic(curved, 1.5).camera.position, [2.25, 1, 0]);
  deepEqual(sampleCinematic(curved, 1.5).camera.target, [1, 1, -9]);
  // Equally spaced collinear keys stay on the line at constant speed.
  const line = validateCinematic({format, duration: 3, tracks: [{type: 'node', node: 'a', path: 'catmullRom',
    keys: [0, 1, 2, 3].map(at => ({at, position: [at * 2, 0, 0]}))}]});
  deepEqual(sampleCinematic(line, 1.25).nodes[0].position, [2.5, 0, 0]);
  // The curve does not look across a cut.
  const cut = structuredClone(keys);
  cut[2] = {...cut[2], at: 2}; cut.splice(2, 0, {at: 2, position: [5, 5, 5], target: [1, 1, -9]}); cut[3].cut = true;
  cut[2].at = 2; cut[3].at = 2; cut[4].at = 3;
  const broken = validateCinematic({format, duration: 3, tracks: [{type: 'camera', path: 'catmullRom', keys: cut}]});
  // Span 2 -> 3 starts at the cut key: its incoming tangent ignores the keys before the cut.
  deepEqual(sampleCinematic(broken, 2.5).camera.position, [1, 2, 0]);
  notDeepEqual(sampleCinematic(broken, 1.5).camera.position, sampleCinematic(curved, 1.5).camera.position);
});

test('follow and lookAt stay symbolic until the host supplies node positions', () => {
  const doc = validateCinematic({format, duration: 4, tracks: [{type: 'camera', keys: [
    {at: 0, follow: {node: 'hero', offset: [0, 2, -4]}, lookAt: {node: 'hero'}, fov: 50},
    {at: 2, follow: {node: 'hero', offset: [0, 6, -8]}, lookAt: {node: 'hero', offset: [0, 1, 0]}, fov: 50},
    {at: 3, cut: true, position: [0, 9, 0], lookAt: {node: 'door'}, fov: 50},
  ]}]}, {scene: {version: '2', nodes: [{id: 'hero', primitive: {kind: 'box'}}, {id: 'door', primitive: {kind: 'box'}}]}});
  const mid = sampleCinematic(doc, 1).camera;
  deepEqual(mid, {position: null, follow: {node: 'hero', offset: [0, 4, -6]}, target: null,
    lookAt: {node: 'hero', offset: [0, 0.5, 0]}, fov: 50, shot: 0});
  const places = {hero: [10, 0, 10], door: [-3, 1, 0]};
  deepEqual(resolveCinematicCamera(mid, id => places[id]), {position: [10, 4, 4], target: [10, 0.5, 10], fov: 50, shot: 0});
  deepEqual(resolveCinematicCamera(sampleCinematic(doc, 3.5).camera, id => places[id]),
    {position: [0, 9, 0], target: [-3, 1, 0], fov: 50, shot: 1});
  // The followed node moves with the host: same sample, new place.
  deepEqual(resolveCinematicCamera(mid, () => [0, 0, 0]).position, [0, 4, -6]);
  throws(() => resolveCinematicCamera(mid, () => undefined), /no position for node "hero"/);
  throws(() => resolveCinematicCamera(mid), /no position for node "hero"/);
  equal(resolveCinematicCamera(null), null);
  deepEqual(cinematicTargets(doc), {camera: true, follows: ['hero', 'door'], nodes: [], lights: [], clips: []});
});

test('node, light, clip, fade and letterbox channels', () => {
  const doc = validateCinematic(shots());
  const at = t => sampleCinematic(doc, t);
  // Channels are independent: each one moves between the keys that carry it.
  deepEqual(at(0).nodes, [{node: 'door', rotation: [0, 0, 0], scale: [2, 2, 2], visible: false}]);
  deepEqual(at(2).nodes, [{node: 'door', rotation: [0, 45, 0], scale: [2, 2, 2], visible: true}]);
  deepEqual(at(1.999).nodes[0].visible, false);
  deepEqual(at(4).nodes, [{node: 'door', rotation: [0, 90, 0], scale: [2, 2, 2], visible: true}]);
  deepEqual(at(4.999).nodes[0].scale, [2, 2, 2]);
  deepEqual(at(5).nodes[0].scale, [1, 4, 1]);
  deepEqual(at(5).lights, [{light: 0, intensity: 2.5, color: [0.5, 0, 0.5]}]);
  deepEqual(at(10).lights, [{light: 0, intensity: 5, color: [0, 0, 1]}]);
  deepEqual(at(0.5).clips, []);
  deepEqual(at(1).clips, [{node: 'hero', name: 'Walk', at: 1, time: 0, speed: 2, loop: true}]);
  deepEqual(at(2.5).clips, [{node: 'hero', name: 'Walk', at: 1, time: 3, speed: 2, loop: true}]);
  deepEqual(at(3).clips, []);
  deepEqual(at(8).clips, [{node: 'hero', name: 'Wave', at: 6, time: 2, speed: 1, loop: false}]);
  deepEqual(at(0).fade, {value: 1, color: [0, 0, 0]});
  deepEqual(at(1).fade, {value: 0.125, color: [0, 0, 0]});
  deepEqual(at(7).fade, {value: 0, color: [0, 0, 0]});
  equal(at(7).letterbox, 0.1);
  // Without the track, nothing is asked of the host.
  deepEqual(sampleCinematic({format, duration: 1, tracks: [go]}, 0.5),
    {time: 0.5, camera: null, nodes: [], lights: [], clips: [], fade: {value: 0, color: [0, 0, 0]}, letterbox: 0});
});

test('eventsBetween is half-open on the left and ordered by time, track, then position', () => {
  const doc = validateCinematic(shots());
  const names = (...args) => eventsBetween(doc, ...args).map(e => e.name);
  deepEqual(names(0, 10), ['line', 'sfx', 'late', 'end']);
  deepEqual(names(0, 10, {inclusiveStart: true}), ['start', 'line', 'sfx', 'late', 'end']);
  deepEqual(names(2, 7.5), ['late']);
  deepEqual(names(1.999, 2), ['line', 'sfx']);
  deepEqual(names(5, 1), []);
  deepEqual(names(-4, 0), ['start']);
  deepEqual(eventsBetween(doc, 1, 2), [{at: 2, name: 'line', data: {text: 'Hi'}, track: 4}, {at: 2, name: 'sfx', track: 5}]);
  throws(() => eventsBetween(doc, 0, NaN), /time/);
});

test('the shipped example is admitted against its scene and plays its five events', async () => {
  const {cinematic, scene} = await import('../examples/cinematic-sequencer/opening.js');
  deepEqual(messages(cinematic, {scene}), []);
  deepEqual(JSON.parse(JSON.stringify(cinematic)), cinematic, 'plain JSON');
  const names = [];
  const player = createCinematicPlayer(cinematic, {onEvent: event => names.push(event.name), onEnd: info => names.push(info.reason)}, {scene});
  player.play();
  for (let tick = 1; player.state === 'playing'; tick++) player.advanceTo(tick / 60);
  deepEqual(names, ['music.start', 'subtitle.show', 'subtitle.hide', 'sfx.gate-open', 'gameplay.resume', 'completed']);
  deepEqual(sampleCinematic(cinematic, 3.999).camera.shot, 0);
  deepEqual(sampleCinematic(cinematic, 4).camera.follow, {node: 'walker', offset: [1.4, 1.5, 3.8]});
});

function recorder(doc = shots(), options) {
  const log = [];
  const player = createCinematicPlayer(doc, {
    onEvent: (event, info) => log.push(event.name + (info.skipped ? '*' : '')),
    onEnd: info => log.push('<' + info.reason + '@' + info.time + '>'),
  }, options);
  return {player, log};
}

test('the player emits each event once, in order, whatever the step', () => {
  const expected = ['start', 'line', 'sfx', 'late', 'end', '<completed@10>'];
  for (const dt of [1 / 60, 1 / 24, 0.5, 2, 3.7, 10, 100]) {
    const {player, log} = recorder();
    equal(player.state, 'idle');
    equal(player.advance(1).time, 0, 'an idle player does not move');
    equal(player.play(), true);
    equal(player.play(), false);
    let steps = 0;
    while (player.state === 'playing' && steps++ < 1000) player.advance(dt);
    deepEqual(log, expected, 'dt ' + dt);
    equal(player.state, 'ended');
    equal(player.time, 10);
    player.advance(1);
    deepEqual(log, expected);
  }
  const {player, log} = recorder();
  player.play();
  deepEqual(player.advance(0).time, 0);
  deepEqual(log, ['start'], 'events at the start fire on the first advance, even of zero seconds');
  player.advance(0);
  deepEqual(log, ['start']);
  for (const dt of [-1, NaN, Infinity, '1']) throws(() => player.advance(dt), /dt/);
});

test('advanceTo takes absolute time, so a tick-counting host lands exactly on every key', () => {
  const {player, log} = recorder();
  player.play();
  const times = [];
  for (let tick = 1; player.state === 'playing'; tick++) times.push(player.advanceTo(tick / 60).time);
  equal(times.length, 600);
  equal(times[119], 2);
  equal(times[479], 8);
  deepEqual(player.sample().camera.position, [0, 20, 0]);
  deepEqual(log, ['start', 'line', 'sfx', 'late', 'end', '<completed@10>']);
  // The same run by summing dt is still deterministic, but its times are rounded sums.
  const summed = recorder();
  summed.player.play();
  let sum = 0;
  for (let tick = 1; tick <= 120; tick++) sum = summed.player.advance(1 / 60).time;
  ok(sum !== 2 && Math.abs(sum - 2) < 1e-12);
  const moving = recorder();
  equal(moving.player.advanceTo(5).time, 0, 'an idle player does not move');
  moving.player.play();
  moving.player.advanceTo(3);
  throws(() => moving.player.advanceTo(2), /use seek/);
  throws(() => moving.player.advanceTo(NaN), /time/);
  equal(moving.player.advanceTo(3).time, 3);
  deepEqual(moving.log, ['start', 'line', 'sfx']);
});

test('pause and seek: no event is lost at the new time, none is repeated within a pass', () => {
  const {player, log} = recorder();
  player.play();
  player.advance(1);
  equal(player.pause(), true);
  equal(player.pause(), false);
  equal(player.advance(5).time, 1);
  equal(player.seek(7.5), 7.5);
  deepEqual(log, ['start'], 'a seek emits nothing, and skips what it jumps over');
  player.play();
  player.advance(0.1);
  deepEqual(log, ['start', 'late'], 'the event on the seek time fires once');
  player.advance(0.1);
  deepEqual(log, ['start', 'late']);
  // Seeking back replays what lies after the new time: a second pass, in order.
  player.seek(1.5);
  equal(player.state, 'playing');
  player.advance(1);
  deepEqual(log, ['start', 'late', 'line', 'sfx']);
  player.seek(2);
  player.advance(0.25);
  deepEqual(log, ['start', 'late', 'line', 'sfx', 'line', 'sfx']);
  player.advance(20);
  deepEqual(log.slice(6), ['late', 'end', '<completed@10>']);
  // Seeking a finished player parks it; play resumes from there.
  equal(player.seek(-3), 0);
  equal(player.state, 'paused');
  equal(player.seek(99), 10);
  throws(() => player.seek(NaN), /time/);
  deepEqual(player.sample(), sampleCinematic(player.doc, 10));
  // Replaying a finished player starts a new pass from zero.
  const again = recorder();
  again.player.play(); again.player.advance(10);
  again.player.play(); again.player.advance(10);
  deepEqual(again.log, ['start', 'line', 'sfx', 'late', 'end', '<completed@10>', 'start', 'line', 'sfx', 'late', 'end', '<completed@10>']);
});

test('skip delivers the remaining events flagged, only when the document allows it', () => {
  const {player, log} = recorder();
  equal(player.skippable, true);
  equal(player.skip(), false, 'nothing to skip before play');
  player.play();
  player.advance(2.5);
  equal(player.skip(), true);
  deepEqual(log, ['start', 'line', 'sfx', 'late*', 'end*', '<skipped@10>']);
  equal(player.state, 'ended');
  equal(player.time, 10);
  equal(player.skip(), false);
  const fixed = recorder({...shots(), skippable: false});
  fixed.player.play();
  equal(fixed.player.skip(), false);
  equal(fixed.player.state, 'playing');
  deepEqual(fixed.log, []);
  // A paused run can be skipped, including the events on its own instant.
  const parked = recorder();
  parked.player.play(); parked.player.pause();
  equal(parked.player.skip(), true);
  deepEqual(parked.log, ['start*', 'line*', 'sfx*', 'late*', 'end*', '<skipped@10>']);
});

test('stop ends the run once and rewinds; hooks may move the player', () => {
  const {player, log} = recorder();
  equal(player.stop(), false);
  player.play();
  player.advance(3);
  equal(player.stop(), true);
  deepEqual(log, ['start', 'line', 'sfx', '<stopped@3>']);
  equal(player.state, 'idle');
  equal(player.time, 0);
  player.play();
  player.advance(10);
  equal(player.stop(), true, 'a finished player rewinds without a second end');
  deepEqual(log.slice(4), ['start', 'line', 'sfx', 'late', 'end', '<completed@10>']);

  const seen = [];
  const reentrant = createCinematicPlayer(shots(), {
    onEvent(event) { seen.push(event.name); if (event.name === 'line') reentrant.stop(); },
    onEnd: info => seen.push(info.reason),
  });
  reentrant.play();
  equal(reentrant.advance(10).time, 0);
  deepEqual(seen, ['start', 'line', 'stopped'], 'events after the stop are not delivered');
  throws(() => createCinematicPlayer(shots(), {onEvent: 'log'}), /hooks.onEvent/);
  throws(() => createCinematicPlayer({format, duration: 1, tracks: []}), /tracks/);
  throws(() => createCinematicPlayer(shots(), {}, {scene: {version: '2', nodes: [{id: 'door', primitive: {kind: 'box'}}]}}),
    /tracks\[3\]\.node: unknown node "hero"/);
});

test('captured state covers exactly what the cinematic writes and restores it', () => {
  const doc = validateCinematic(shots());
  deepEqual(cinematicTargets(doc), {camera: true, follows: [],
    nodes: [{node: 'door', channels: ['rotation', 'scale', 'visible']}],
    lights: [{light: 0, channels: ['intensity', 'color']}], clips: ['hero']});
  // A minimal headless host: plain values, written by samples.
  const fresh = () => ({
    camera: {position: [1, 2, 3], target: [0, 0, 0], fov: 45},
    nodes: {door: {position: [5, 0, 5], rotation: [0, 10, 0], scale: [1, 1, 1], visible: true}, crate: {position: [1, 1, 1]}},
    lights: [{intensity: 1.5, color: [1, 1, 1]}], clips: {hero: 'Idle'},
  });
  const host = fresh();
  const apply = sample => {
    if (sample.camera) {
      const {position, target, fov} = resolveCinematicCamera(sample.camera);
      Object.assign(host.camera, {position, target, fov});
    }
    for (const {node, ...channels} of sample.nodes) Object.assign(host.nodes[node], channels);
    for (const {light, ...channels} of sample.lights) Object.assign(host.lights[light], channels);
    for (const clip of sample.clips) host.clips[clip.node] = clip.name;
  };
  const calls = [];
  const player = createCinematicPlayer(doc, {
    capture: () => { calls.push('capture'); return captureCinematicState(doc, {
      camera: () => host.camera, node: id => host.nodes[id], light: index => host.lights[index]}); },
    restore: state => { calls.push('restore'); restoreCinematicState(state, {
      camera: ({position, target, fov}) => Object.assign(host.camera, {position, target, fov}),
      node: ({node, ...channels}) => Object.assign(host.nodes[node], channels),
      light: ({light, ...channels}) => Object.assign(host.lights[light], channels),
      clip: node => { host.clips[node] = 'Idle'; },
    }); },
  });
  equal(player.restore(), false, 'nothing to restore before a run');
  player.play();
  for (let i = 0; i < 100 && player.state === 'playing'; i++) apply(player.advance(0.1));
  notDeepEqual(host, fresh());
  deepEqual(host.nodes.door.position, [5, 0, 5], 'a channel without keys is never written');
  equal(host.clips.hero, 'Wave');
  player.play();
  apply(player.advance(1));
  deepEqual(calls, ['capture'], 'a replay keeps the state from before the first run');
  equal(player.restore(), true);
  equal(player.restore(), false);
  deepEqual(calls, ['capture', 'restore']);
  deepEqual(host, fresh());

  const state = captureCinematicState(doc, {camera: () => host.camera, node: id => host.nodes[id], light: i => host.lights[i]});
  deepEqual(state, {camera: {position: [1, 2, 3], target: [0, 0, 0], fov: 45},
    nodes: [{node: 'door', rotation: [0, 10, 0], scale: [1, 1, 1], visible: true}],
    lights: [{light: 0, intensity: 1.5, color: [1, 1, 1]}], clips: ['hero']});
  state.nodes[0].rotation[1] = 77;
  equal(host.nodes.door.rotation[1], 10, 'the captured state is detached');
  throws(() => captureCinematicState(doc, {}), /missing camera reader/);
  throws(() => captureCinematicState(doc, {camera: () => host.camera, node: () => ({}), light: i => host.lights[i]}),
    /node "door" has no valid rotation/);
  throws(() => restoreCinematicState({}), /expected a state/);
});
