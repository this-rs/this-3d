import assert from 'node:assert/strict';
import test from 'node:test';
import {createAudioOutput} from '@this-rs/3d/audio-output';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';

// As much of Web Audio as the output uses: nodes that know who hears them, and gains that are where they were last told to go.
function fakeContext() {
  const node = more => ({to: [], connect(target, output = 0, input = 0) { this.to.push({target, output, input}); return target; },
    disconnect(target) { if (target && !this.to.some(link => link.target === target)) throw new Error('not connected'); this.to = target ? this.to.filter(link => link.target !== target) : []; }, ...more});
  const param = () => ({value: 1, told: [], setTargetAtTime(value, at, constant) { this.value = value; this.told.push({value, at, constant}); }, setValueAtTime(value, at) { this.value = value; this.told.push({value, at}); }});
  const context = {currentTime: 2, destination: node({}), createGain: () => node({gain: param()}), createChannelMerger: channels => node({channels}), sound: () => node({})};
  // What a side of the destination hears of a node, along every way there.
  context.heard = (from, into = context.destination) => {
    const sides = [0, 0];
    const walk = (at, level) => { for (const {target, input} of at.to) { if (target.channels) { if (target.to.some(link => link.target === into)) sides[input] += level; } else walk(target, level * (target.gain?.value ?? 1)); } };
    walk(from, 1);
    return sides;
  };
  return context;
}
const listener = {position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0]};

test('each source has its own two levels, a level is told once, and one that has no cue is silent', () => {
  const context = fakeContext(), output = createAudioOutput(context), bell = context.sound(), horn = context.sound();
  output.attach('bell', bell); output.attach('horn', horn);
  assert.deepEqual([output.sources, context.heard(bell), context.heard(horn)], [['bell', 'horn'], [0, 0], [0, 0]]);
  const cues = sampleSpatialAudio(listener, [{id: 'bell', position: [3, 0, -4], gain: .8}, {id: 'horn', position: [-1, 0, 0]}, {id: 'nobody', position: [0, 0, -1]}]);
  output.apply(cues);
  assert.deepEqual([context.heard(bell), context.heard(horn)], [[cues[0].left, cues[0].right], [cues[1].left, cues[1].right]]);
  assert.ok(cues[0].right > cues[0].left && cues[1].left > .99);
  const gains = bell.to[0].target.to.map(link => link.target.gain);
  assert.equal(gains[0].told.length, 1);
  // A level is reached to a hundredth in the time of the glide, from now on.
  assert.deepEqual(gains[0].told[0], {value: cues[0].left, at: 2, constant: .02 / Math.log(100)});
  output.apply(cues);
  assert.equal(gains[0].told.length, 1, 'the same level is not told again');
  output.apply(cues.slice(1));
  assert.deepEqual([context.heard(bell), context.heard(horn)], [[0, 0], [cues[1].left, cues[1].right]]);
});

test('a source changes its sound or is taken out without a trace, and its sound goes on for whoever else hears it', () => {
  const context = fakeContext(), mixer = context.createGain(), output = createAudioOutput(context, {destination: mixer, glide: 0}), first = context.sound(), second = context.sound(), elsewhere = context.createGain();
  first.connect(elsewhere);
  output.attach('bell', first); output.apply([{id: 'bell', left: .5, right: .25}]);
  assert.deepEqual([context.heard(first, mixer), context.heard(first)], [[.5, .25], [0, 0]]);
  assert.deepEqual(first.to[1].target.to[0].target.gain.told, [{value: .5, at: 2}], 'without a glide, a step');
  output.attach('bell', second);
  assert.deepEqual([context.heard(first, mixer), context.heard(second, mixer), output.sources], [[0, 0], [0, 0], ['bell']], 'the new sound waits for its cue');
  assert.deepEqual(first.to.map(link => link.target), [elsewhere]);
  assert.deepEqual([output.detach('bell'), output.detach('bell'), second.to, output.sources], [true, false, [], []]);
  output.attach('bell', second); output.apply([{id: 'bell', left: 1, right: 1}]); output.dispose();
  assert.deepEqual([second.to, output.sources, context.heard(second, mixer)], [[], [], [0, 0]]);
});

test('what is not a context, a sound, a level or a glide is refused', () => {
  const context = fakeContext(), output = createAudioOutput(context);
  for (const bad of [undefined, null, {}, {createChannelMerger: 1}]) assert.throws(() => createAudioOutput(bad), TypeError);
  assert.throws(() => createAudioOutput(context, {destination: null}), TypeError);
  for (const glide of [-1, 1.5, NaN, '0']) assert.throws(() => createAudioOutput(context, {glide}), RangeError);
  assert.throws(() => output.attach('', context.sound()), TypeError);
  assert.throws(() => output.attach('bell', {}), TypeError);
  output.attach('bell', context.sound());
  assert.throws(() => output.apply('loud'), TypeError);
  for (const left of [-.1, 1.1, NaN, '1']) assert.throws(() => output.apply([{id: 'bell', left, right: 0}]), /bell: levels/);
});
