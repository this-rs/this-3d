import {NumberKeyframeTrack, QuaternionKeyframeTrack, VectorKeyframeTrack} from 'three';
import {MOTION_STEP} from './motion.js';

const MAX_CLIPS = 64;
const MAX_TRACKS = 256;
const MAX_VALUES = 1_000_000;
const MAX_DURATION = 3600;
const MAX_SPEED = 16;
const DEFAULT_TICK_RATE = Math.round(1 / MOTION_STEP);
const fields = new Set(['position', 'quaternion', 'scale', 'morphTargetInfluences']);
const validName = name => typeof name === 'string' && name.trim().length > 0 && name.length <= 120;
const validTick = tick => Number.isSafeInteger(tick) && tick >= 0;
const scopeIncludes = (root, node) => {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) if (ancestor === root) return true;
  return false;
};

function owners(root) {
  const visual = new Map();
  function add(key, node) {
    if (!key) return;
    if (visual.has(key) && visual.get(key) !== node) visual.set(key, null);
    else visual.set(key, node);
  }
  root.traverse(node => {
    add(node.name, node);
    add(node.uuid, node);
  });
  return visual;
}

function read(node, field) {
  return field === 'morphTargetInfluences' ? node[field].slice() : node[field].toArray();
}

function apply(node, field, value, size, sampled = false) {
  if (field === 'morphTargetInfluences') {
    for (let i = 0; i < size; i++) node[field][i] = value[i];
  } else {
    node[field].fromArray(value);
    if (sampled && field === 'quaternion') node[field].normalize();
  }
}

function bindTrack(track, visual, root, account) {
  const name = track?.name;
  if (typeof name !== 'string' || name.length > 256) throw new TypeError('Invalid animation track name');
  const split = name.lastIndexOf('.');
  const target = name.slice(0, split);
  const field = name.slice(split + 1);
  if (split < 1 || !fields.has(field)) throw new TypeError('Unsupported visual track: ' + name);
  const node = visual.get(target);
  // A direct Object3D name or UUID, not a Three property path. In particular
  // index expressions, nested bindings and the visual root cannot bind here.
  if (!node || node === root) throw new TypeError('Animation track requires an unambiguous visual descendant: ' + name);
  const normalType = field === 'quaternion' ? QuaternionKeyframeTrack :
    field === 'morphTargetInfluences' ? NumberKeyframeTrack : VectorKeyframeTrack;
  if (!(track instanceof normalType)) throw new TypeError('Unexpected track type: ' + name);
  const morph = field === 'morphTargetInfluences';
  const size = morph ? node[field]?.length : field === 'quaternion' ? 4 : 3;
  const times = track.times, values = track.values;
  const cubic = track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline === true;
  if (!Number.isInteger(size) || size < 1 || size > 256 || !times.length ||
      values.length !== times.length * size * (cubic ? 3 : 1)) {
    throw new TypeError('Invalid animation track shape: ' + name);
  }
  account(times.length + values.length);
  for (let i = 0; i < times.length; i++) {
    if (!Number.isFinite(times[i]) || times[i] < 0 || (i && times[i] <= times[i - 1]))
      throw new TypeError('Expected strictly increasing animation times: ' + name);
  }
  for (const value of values) if (!Number.isFinite(value)) throw new TypeError('Non-finite animation value: ' + name);

  // Detach the accepted tracks from the caller's mutable clip metadata. Three's
  // clone preserves the GLTF custom cubic interpolant factory when present.
  const owned = track.clone();
  const interpolant = owned.createInterpolant(new Float64Array(size));
  return {node, field, size, lastTime: times[times.length - 1], interpolant};
}

/** Animation operates on a dedicated visual subtree, not on simulated poses. */
export function createAssetAnimator(visualRoot, clips, {approvedNames, ticksPerSecond = DEFAULT_TICK_RATE} = {}) {
  if (visualRoot?.isObject3D !== true || !Array.isArray(clips) || clips.length > MAX_CLIPS ||
      !Array.isArray(approvedNames) || !approvedNames.length || approvedNames.length > MAX_CLIPS ||
      !approvedNames.every(validName) || new Set(approvedNames).size !== approvedNames.length ||
      !Number.isInteger(ticksPerSecond) || ticksPerSecond < 1 || ticksPerSecond > 1000) {
    throw new TypeError('Invalid asset animation configuration');
  }
  const byName = new Map();
  for (const clip of clips) {
    if (byName.has(clip?.name)) throw new TypeError('Duplicate clip name: ' + clip.name);
    byName.set(clip?.name, clip);
  }

  const visual = owners(visualRoot), bank = new Map();
  let total = 0;
  const account = amount => {
    total += amount;
    if (total > MAX_VALUES) throw new RangeError('Asset animation sample budget exceeded');
  };
  for (const name of approvedNames) {
    const clip = byName.get(name);
    if (!clip || !Number.isFinite(clip.duration) || clip.duration <= 0 ||
        clip.duration > MAX_DURATION || !Array.isArray(clip.tracks) || !clip.tracks.length ||
        clip.tracks.length > MAX_TRACKS) throw new TypeError('Missing or invalid approved clip: ' + name);
    const slots = new Set();
    const tracks = clip.tracks.map(track => {
      const row = bindTrack(track, visual, visualRoot, account);
      const slot = row.node.uuid + '.' + row.field;
      if (slots.has(slot) || row.lastTime > clip.duration) throw new TypeError('Invalid track extent or duplicate track: ' + track.name);
      slots.add(slot);
      return row;
    });
    bank.set(name, {duration: clip.duration, tracks});
  }

  let playing;
  function verify(track) {
    if (!scopeIncludes(visualRoot, track.node) ||
        (track.field === 'morphTargetInfluences' && track.node[track.field]?.length !== track.size)) {
      throw new Error('Animation target no longer belongs to the visual subtree');
    }
  }
  function stop() {
    if (!playing) return false;
    const former = playing;
    playing = undefined;
    // Do not write to detached/reparented objects, including on cleanup.
    for (const [i, track] of former.clip.tracks.entries()) {
      if (scopeIncludes(visualRoot, track.node) &&
          (track.field !== 'morphTargetInfluences' || track.node[track.field]?.length === track.size)) {
        apply(track.node, track.field, former.rest[i], track.size);
      }
    }
    return true;
  }
  return {
    play(name, {atTick, speed = 1, loop = false} = {}) {
      const clip = bank.get(name);
      if (!clip) throw new RangeError('Unapproved animation clip');
      if (!validTick(atTick) || !Number.isFinite(speed) || speed <= 0 || speed > MAX_SPEED ||
          typeof loop !== 'boolean') throw new TypeError('Invalid animation start, speed, or loop');
      clip.tracks.forEach(verify);
      stop();
      playing = {name, atTick, speed, loop, clip, rest: clip.tracks.map(track => read(track.node, track.field))};
    },
    sample(tick) {
      if (!validTick(tick)) throw new TypeError('Invalid animation tick');
      if (!playing) return undefined;
      playing.clip.tracks.forEach(verify);
      const {name, atTick, speed, loop, clip, rest} = playing;
      const elapsed = (tick - atTick) / ticksPerSecond * speed;
      const active = elapsed >= 0;
      const time = !active ? 0 : loop ? elapsed % clip.duration : Math.min(elapsed, clip.duration);
      for (const [i, track] of clip.tracks.entries()) {
        apply(track.node, track.field, active ? track.interpolant.evaluate(time) : rest[i], track.size, active);
      }
      return {name, time, active, finished: active && !loop && elapsed >= clip.duration};
    },
    stop,
  };
}
