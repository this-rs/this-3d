// this.cinematic/1: an authored, data-only sequence of camera shots and scene
// actions. This module is headless. It never reads a clock, never loads a
// resource and never plays sound or text: the host supplies time and applies
// the sampled values. The same document and time always give the same bits.

export const CINEMATIC_FORMAT = 'this.cinematic/1';
export const CINEMATIC_EASES = Object.freeze(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step']);
export const CINEMATIC_LIMITS = Object.freeze({
  duration: 600, tracks: 32, keysPerTrack: 256, keys: 2048, errors: 32,
  eventDataValues: 64, eventDataDepth: 4, eventDataString: 256,
});

const TYPES = ['camera', 'node', 'light', 'clip', 'events', 'fade', 'letterbox'];
const PATHS = ['linear', 'catmullRom'];
const ID = /^[a-z0-9]+([-.][a-z0-9]+)*$/;
const SIMPLE = /^[A-Za-z0-9_-]{1,32}$/;
const VEC = 'expected [x, y, z] with finite numbers in -1000..1000';
const NODE_ID = 'expected a node id (lowercase letters, digits, "-" and ".", at most 64 characters)';

const plain = v => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const num = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const vec = (v, min, max) => Array.isArray(v) && v.length === 3 &&
  num(v[0], min, max) && num(v[1], min, max) && num(v[2], min, max);
const isId = v => typeof v === 'string' && v.length <= 64 && ID.test(v);
const isBool = v => typeof v === 'boolean';
const oneOf = list => 'expected one of ' + list.join(', ');

function dataFits(value) {
  let values = 0;
  const visit = (v, depth) => {
    if (++values > CINEMATIC_LIMITS.eventDataValues) return false;
    if (v === null || typeof v === 'boolean') return true;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v === 'string') return v.length <= CINEMATIC_LIMITS.eventDataString;
    if (depth >= CINEMATIC_LIMITS.eventDataDepth) return false;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) if (!visit(v[i], depth + 1)) return false;
      return true;
    }
    if (!plain(v)) return false;
    return Object.keys(v).every(k => k.length <= 64 && visit(v[k], depth + 1));
  };
  return visit(value, 0);
}

// One pass, every finding. Paths and messages are shared word for word with
// the Rust validator in crates/optics (see web/test/support/cinematic-cases.json).
function inspect(doc, {scene, clips} = {}) {
  const errors = [];
  const fail = (path, message) => {
    if (errors.length < CINEMATIC_LIMITS.errors) errors.push({path, message});
    return false;
  };
  const record = (v, allowed, path) => {
    if (!plain(v)) return fail(path, 'expected an object');
    for (const key of Object.keys(v).filter(k => !allowed.includes(k)).sort())
      fail(path + '.' + (SIMPLE.test(key) ? key : '?'), 'unsupported field; allowed: ' + allowed.join(', '));
    return true;
  };
  const optional = (v, ok, path, message) => v === undefined || ok(v) || fail(path, message);

  let sceneNodes = null, sceneLights = 2;
  if (scene !== undefined) {
    if (!plain(scene) || !Array.isArray(scene.nodes)) {
      fail('scene', 'expected a SceneV2 document');
      return errors;
    }
    sceneNodes = new Map();
    for (const node of scene.nodes) if (plain(node) && typeof node.id === 'string') sceneNodes.set(node.id, node.asset !== undefined);
    // An omitted light list means the builder's default pair: ambient 0, directional 1.
    if (Array.isArray(scene.lights)) sceneLights = scene.lights.length;
  }
  if (clips !== undefined && (!plain(clips) || !Object.values(clips).every(v => Array.isArray(v) && v.every(n => typeof n === 'string'))))
    throw new TypeError('clips: expected an object of node id to clip names');

  const nodeRef = (v, path, asset = false) => {
    if (!isId(v)) return fail(path, NODE_ID);
    if (sceneNodes) {
      if (!sceneNodes.has(v)) return fail(path, 'unknown node "' + v + '"; use the id of a node of the scene');
      if (asset && !sceneNodes.get(v))
        return fail(path, 'node "' + v + '" is not an asset node; only asset nodes carry animation clips');
    }
    return true;
  };

  if (!record(doc, ['format', 'title', 'duration', 'skippable', 'tracks'], 'cinematic')) return errors;
  if (doc.format !== CINEMATIC_FORMAT) fail('format', 'expected "this.cinematic/1"');
  optional(doc.title, v => typeof v === 'string' && v.length <= 120, 'title', 'expected a string of at most 120 characters');
  const timed = num(doc.duration, 0, CINEMATIC_LIMITS.duration) && doc.duration > 0;
  if (!timed) fail('duration', 'expected a number of seconds greater than 0 and at most 600');
  const duration = timed ? doc.duration : CINEMATIC_LIMITS.duration;
  optional(doc.skippable, isBool, 'skippable', 'expected true or false');
  if (!Array.isArray(doc.tracks) || doc.tracks.length < 1 || doc.tracks.length > CINEMATIC_LIMITS.tracks) {
    fail('tracks', 'expected an array of 1 to 32 tracks');
    return errors;
  }

  let budget = 0;
  // order: strict (later than the previous key), cut (a cut key may share the
  // previous time once) or loose (events may share a time).
  const entries = (track, field, path, fields, order, each) => {
    const list = track[field];
    if (!Array.isArray(list) || list.length < 1 || list.length > CINEMATIC_LIMITS.keysPerTrack)
      return fail(path + '.' + field, 'expected an array of 1 to 256 entries');
    budget += list.length;
    let last, tied = false, previous;
    for (let i = 0; i < list.length; i++) {
      const key = list[i], kp = path + '.' + field + '[' + i + ']';
      if (!record(key, fields, kp)) { previous = undefined; continue; }
      if (!num(key.at, 0, duration)) fail(kp + '.at', 'expected a time in seconds from 0 to duration');
      else {
        if (last !== undefined) {
          const shared = key.at === last;
          const ok = key.at > last || (shared && (order === 'loose' || (order === 'cut' && key.cut === true && !tied)));
          if (!ok) fail(kp + '.at', order === 'loose' ? 'must not be earlier than the previous event'
            : order === 'cut' ? 'must be later than the previous key (one key with cut: true may share its time)'
              : 'must be later than the previous key');
          tied = shared;
        }
        last = key.at;
      }
      if (fields.includes('ease')) optional(key.ease, v => CINEMATIC_EASES.includes(v), kp + '.ease', oneOf(CINEMATIC_EASES));
      each(key, kp, i, previous);
      previous = key;
    }
    return true;
  };
  const anyOf = (key, kp, channels) => channels.some(c => key[c] !== undefined) ||
    fail(kp, 'expected at least one of ' + channels.join(', '));
  // A camera position or target is either a fixed point or a scene node.
  const source = (key, kp, point, node) => {
    if ((key[point] !== undefined) === (key[node] !== undefined)) {
      fail(kp, 'expected exactly one of ' + point + ' or ' + node);
      return null;
    }
    if (key[point] !== undefined) return vec(key[point], -1000, 1000) ? 'point' : (fail(kp + '.' + point, VEC), null);
    const ref = key[node], rp = kp + '.' + node;
    if (!record(ref, ['node', 'offset'], rp)) return null;
    const known = nodeRef(ref.node, rp + '.node');
    const placed = optional(ref.offset, v => vec(v, -1000, 1000), rp + '.offset', VEC);
    return known && placed ? 'node:' + ref.node : null;
  };

  const single = new Set(), nodeTracks = new Set(), lightTracks = new Set(), clipTracks = new Set();
  doc.tracks.forEach((track, index) => {
    const path = 'tracks[' + index + ']';
    if (!plain(track)) return fail(path, 'expected an object');
    const type = track.type;
    if (!TYPES.includes(type)) return fail(path + '.type', oneOf(TYPES));
    if (type === 'camera' || type === 'fade' || type === 'letterbox') {
      if (single.has(type)) fail(path, 'duplicate ' + type + ' track; keep a single one');
      single.add(type);
    }
    if (type === 'camera') {
      record(track, ['type', 'path', 'keys'], path);
      optional(track.path, v => PATHS.includes(v), path + '.path', oneOf(PATHS));
      let withFov, sources;
      entries(track, 'keys', path, ['at', 'position', 'follow', 'target', 'lookAt', 'fov', 'ease', 'cut'], 'cut', (key, kp, i, previous) => {
        optional(key.cut, isBool, kp + '.cut', 'expected true or false');
        const now = [source(key, kp, 'position', 'follow'), source(key, kp, 'target', 'lookAt')];
        if (now[0] === 'point' && now[1] === 'point' && key.position.every((v, axis) => v === key.target[axis]))
          fail(kp + '.target', 'must differ from position');
        optional(key.fov, v => num(v, 1, 120), kp + '.fov', 'expected degrees from 1 to 120');
        if (withFov === undefined) withFov = key.fov !== undefined;
        else if ((key.fov !== undefined) !== withFov) fail(kp + '.fov', 'set fov on every camera key or on none');
        if (previous && sources && key.cut !== true && key.ease !== 'step') {
          const names = [['position', 'follow'], ['target', 'lookAt']];
          for (let s = 0; s < 2; s++) {
            if (now[s] && sources[s] && now[s] !== sources[s])
              fail(kp, names[s][0] + ' source differs from the previous key; add cut: true to switch between ' +
                names[s][0] + ' and ' + names[s][1] + ' or between nodes');
          }
        }
        sources = now;
      });
    } else if (type === 'node') {
      record(track, ['type', 'node', 'path', 'keys'], path);
      if (nodeRef(track.node, path + '.node')) {
        if (nodeTracks.has(track.node)) fail(path + '.node', 'node "' + track.node + '" already has a node track; merge the keys into one track');
        nodeTracks.add(track.node);
      }
      optional(track.path, v => PATHS.includes(v), path + '.path', oneOf(PATHS));
      entries(track, 'keys', path, ['at', 'position', 'rotation', 'scale', 'visible', 'ease'], 'strict', (key, kp) => {
        anyOf(key, kp, ['position', 'rotation', 'scale', 'visible']);
        optional(key.position, v => vec(v, -1000, 1000), kp + '.position', VEC);
        optional(key.rotation, v => vec(v, -3600, 3600), kp + '.rotation', 'expected [x, y, z] Euler degrees in -3600..3600');
        optional(key.scale, v => num(v, 0.0001, 100) || vec(v, 0.0001, 100), kp + '.scale',
          'expected a number or [x, y, z] in 0.0001..100');
        optional(key.visible, isBool, kp + '.visible', 'expected true or false');
      });
    } else if (type === 'light') {
      record(track, ['type', 'light', 'keys'], path);
      if (!Number.isInteger(track.light) || track.light < 0 || track.light > 15)
        fail(path + '.light', 'expected a light index from 0 to 15 (position in the scene lights array)');
      else {
        if (sceneNodes && track.light >= sceneLights)
          fail(path + '.light', 'light index out of range; the scene has ' + sceneLights + ' lights');
        if (lightTracks.has(track.light)) fail(path + '.light', 'this light already has a light track; merge the keys into one track');
        lightTracks.add(track.light);
      }
      entries(track, 'keys', path, ['at', 'intensity', 'color', 'ease'], 'strict', (key, kp) => {
        anyOf(key, kp, ['intensity', 'color']);
        optional(key.intensity, v => num(v, 0, 100), kp + '.intensity', 'expected a number from 0 to 100');
        optional(key.color, v => vec(v, 0, 1), kp + '.color', 'expected [r, g, b] with numbers in 0..1');
      });
    } else if (type === 'clip') {
      record(track, ['type', 'node', 'keys'], path);
      const known = nodeRef(track.node, path + '.node', true);
      if (known) {
        if (clipTracks.has(track.node)) fail(path + '.node', 'node "' + track.node + '" already has a clip track; merge the keys into one track');
        clipTracks.add(track.node);
      }
      const approved = known && clips && Object.hasOwn(clips, track.node) ? clips[track.node] : null;
      entries(track, 'keys', path, ['at', 'clip', 'speed', 'loop', 'stop'], 'strict', (key, kp) => {
        if (key.stop !== undefined) {
          if (key.stop !== true) fail(kp + '.stop', 'expected true');
          if (key.clip !== undefined || key.speed !== undefined || key.loop !== undefined)
            fail(kp, 'a stop key takes only at and stop');
          return;
        }
        if (typeof key.clip !== 'string' || key.clip.trim().length === 0 || key.clip.length > 120)
          fail(kp + '.clip', 'expected a clip name of 1 to 120 characters (or stop: true)');
        else if (approved && !approved.includes(key.clip))
          fail(kp + '.clip', 'unknown clip for node "' + track.node + '"; allowed: ' + approved.join(', '));
        optional(key.speed, v => num(v, 0, 16) && v > 0, kp + '.speed', 'expected a number greater than 0 and at most 16');
        optional(key.loop, isBool, kp + '.loop', 'expected true or false');
      });
    } else if (type === 'events') {
      record(track, ['type', 'events'], path);
      entries(track, 'events', path, ['at', 'name', 'data'], 'loose', (key, kp) => {
        if (!isId(key.name))
          fail(kp + '.name', 'expected an event name like "subtitle.show" (lowercase letters, digits, "-" and ".", at most 64 characters)');
        optional(key.data, dataFits, kp + '.data',
          'expected plain JSON data (at most 64 values, depth 4, strings of at most 256 characters)');
      });
    } else {
      const fade = type === 'fade';
      record(track, fade ? ['type', 'color', 'keys'] : ['type', 'keys'], path);
      if (fade) optional(track.color, v => vec(v, 0, 1), path + '.color', 'expected [r, g, b] with numbers in 0..1');
      entries(track, 'keys', path, ['at', 'value', 'ease'], 'strict', (key, kp) => {
        if (!num(key.value, 0, fade ? 1 : 0.5)) fail(kp + '.value', fade ? 'expected a number from 0 to 1'
          : 'expected a number from 0 to 0.5 (fraction of the viewport height covered by each bar)');
      });
    }
  });
  if (budget > CINEMATIC_LIMITS.keys) fail('tracks', 'key budget exceeded: at most 2048 keys and events in total');
  return errors;
}

const copy = v => Array.isArray(v) ? v.map(copy) : plain(v) ? Object.fromEntries(Object.keys(v).map(k => [k, copy(v[k])])) : v;
const freeze = v => {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const child of Object.values(v)) freeze(child);
  }
  return v;
};
const admitted = new WeakSet();

// A detached copy with every default written out. It is still a valid document.
function normalize(doc) {
  const ref = v => v === undefined ? undefined : {node: v.node, offset: [...(v.offset ?? [0, 0, 0])]};
  const out = {format: CINEMATIC_FORMAT, duration: doc.duration, skippable: doc.skippable ?? false};
  if (doc.title !== undefined) out.title = doc.title;
  out.tracks = doc.tracks.map(track => {
    const keys = fn => track.keys.map(key => {
      const next = fn(key);
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      return next;
    });
    const ease = key => key.ease ?? 'linear';
    switch (track.type) {
      case 'camera': return {type: 'camera', path: track.path ?? 'linear', keys: keys(key => ({
        at: key.at, position: copy(key.position), follow: ref(key.follow), target: copy(key.target),
        lookAt: ref(key.lookAt), fov: key.fov, ease: ease(key), cut: key.cut ?? false}))};
      case 'node': return {type: 'node', node: track.node, path: track.path ?? 'linear', keys: keys(key => ({
        at: key.at, position: copy(key.position), rotation: copy(key.rotation),
        scale: typeof key.scale === 'number' ? [key.scale, key.scale, key.scale] : copy(key.scale),
        visible: key.visible, ease: ease(key)}))};
      case 'light': return {type: 'light', light: track.light, keys: keys(key => ({
        at: key.at, intensity: key.intensity, color: copy(key.color), ease: ease(key)}))};
      case 'clip': return {type: 'clip', node: track.node, keys: keys(key => key.stop ? {at: key.at, stop: true}
        : {at: key.at, clip: key.clip, speed: key.speed ?? 1, loop: key.loop ?? false})};
      case 'events': return {type: 'events', events: track.events.map(event => event.data === undefined
        ? {at: event.at, name: event.name} : {at: event.at, name: event.name, data: copy(event.data)})};
      case 'fade': return {type: 'fade', color: [...(track.color ?? [0, 0, 0])],
        keys: keys(key => ({at: key.at, value: key.value, ease: ease(key)}))};
      default: return {type: 'letterbox', keys: keys(key => ({at: key.at, value: key.value, ease: ease(key)}))};
    }
  });
  return out;
}

/** Every finding, never a throw for a bad document. */
export function checkCinematic(doc, options) {
  const errors = inspect(doc, options);
  return {ok: errors.length === 0, errors};
}

/** Returns a detached, frozen copy with defaults written out, or throws the first finding. */
export function validateCinematic(doc, options) {
  const errors = inspect(doc, options);
  if (errors.length) {
    const error = new TypeError(errors[0].path + ': ' + errors[0].message +
      (errors.length > 1 ? ' (and ' + (errors.length - 1) + ' more)' : ''));
    error.errors = errors;
    throw error;
  }
  const value = freeze(normalize(doc));
  admitted.add(value);
  return value;
}

// A frozen admitted copy is trusted; anything else is validated again.
const admit = doc => admitted.has(doc) ? doc : validateCinematic(doc);

const EASE = {
  linear: u => u,
  easeIn: u => u * u * u,
  easeOut: u => { const v = 1 - u; return 1 - v * v * v; },
  easeInOut: u => { if (u < 0.5) return 4 * u * u * u; const v = 1 - u; return 1 - 4 * v * v * v; },
  step: () => 0,
};
// Exact at both ends: no rounding from a + (b - a) * 1.
const mix = (a, b, u) => u === 0 ? a : u === 1 ? b : a + (b - a) * u;
const mix3 = (a, b, u) => [mix(a[0], b[0], u), mix(a[1], b[1], u), mix(a[2], b[2], u)];
const spline = (p0, p1, p2, p3, u) => u === 0 ? p1 : 0.5 * (2 * p1 + (p2 - p0) * u +
  (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);

// Last key at or before t and the next one, among the keys that carry a channel.
function locate(keys, t, channel) {
  let a = -1, b = -1, before = -1, after = -1;
  for (let i = 0; i < keys.length; i++) {
    if (channel !== undefined && keys[i][channel] === undefined) continue;
    if (keys[i].at <= t) { before = a; a = i; } else if (b < 0) b = i; else { after = i; break; }
  }
  return {a, b, before, after};
}
function progress(a, b, t) {
  return b.cut ? 0 : EASE[b.ease]((t - a.at) / (b.at - a.at));
}
// A track holds its first value before its first key and its last value after its last key.
function channel(keys, t, name, curved) {
  const {a, b, before, after} = locate(keys, t, name);
  if (a < 0 && b < 0) return undefined;
  if (a < 0) return keys[b][name];
  if (b < 0) return keys[a][name];
  const from = keys[a], to = keys[b], u = progress(from, to, t);
  if (typeof from[name] === 'number') return mix(from[name], to[name], u);
  if (u === 0) return from[name];
  if (!curved) return mix3(from[name], to[name], u);
  // The curve does not look across a jump: a cut or step key starts a new trajectory.
  const jump = key => key.cut || key.ease === 'step';
  const p0 = before >= 0 && !jump(from) ? keys[before][name] : from[name];
  const p3 = after >= 0 && !jump(keys[after]) ? keys[after][name] : to[name];
  return [0, 1, 2].map(i => spline(p0[i], from[name][i], to[name][i], p3[i], u));
}
const held = (keys, t, name) => {
  const {a, b} = locate(keys, t, name);
  return a >= 0 ? keys[a][name] : b >= 0 ? keys[b][name] : undefined;
};

function sampleCamera(track, t) {
  const keys = track.keys, {a, b} = locate(keys, t);
  const from = keys[a < 0 ? b : a], to = a < 0 || b < 0 ? from : keys[b];
  const u = from === to ? 0 : progress(from, to, t);
  let shot = 0;
  for (let i = 1; i < keys.length && keys[i].at <= t; i++) if (keys[i].cut) shot++;
  const node = name => from[name] === undefined ? null
    : {node: from[name].node, offset: u === 0 ? [...from[name].offset] : mix3(from[name].offset, to[name].offset, u)};
  // While a key is held (u is 0: a cut or a step ahead), the next key is not
  // read at all: it may use another source.
  const point = name => from[name] === undefined ? null : u === 0 ? [...from[name]] : mix3(from[name], to[name], u);
  // Positions on a curve are only fixed points; a followed node keeps its offset linear.
  const curved = track.path === 'catmullRom' && u !== 0 && from.position !== undefined;
  return {
    position: curved ? [...channel(keys, t, 'position', true)] : point('position'),
    follow: node('follow'),
    target: point('target'),
    lookAt: node('lookAt'),
    fov: from.fov === undefined ? null : mix(from.fov, to.fov, u),
    shot,
  };
}

function time(doc, t) {
  if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError('time: expected a finite number of seconds');
  return t <= 0 ? 0 : t >= doc.duration ? doc.duration : t;
}

/** The complete state at time t (seconds, clamped to the document). Pure: no clock, no memory. */
export function sampleCinematic(source, t) {
  const doc = admit(source);
  t = time(doc, t);
  const sample = {time: t, camera: null, nodes: [], lights: [], clips: [], fade: {value: 0, color: [0, 0, 0]}, letterbox: 0};
  for (const track of doc.tracks) {
    const keys = track.keys;
    switch (track.type) {
      case 'camera': sample.camera = sampleCamera(track, t); break;
      case 'node': {
        const row = {node: track.node};
        for (const name of ['position', 'rotation', 'scale']) {
          const value = channel(keys, t, name, name === 'position' && track.path === 'catmullRom');
          if (value !== undefined) row[name] = [...value];
        }
        const visible = held(keys, t, 'visible');
        if (visible !== undefined) row.visible = visible;
        sample.nodes.push(row);
        break;
      }
      case 'light': {
        const row = {light: track.light};
        const intensity = channel(keys, t, 'intensity'), color = channel(keys, t, 'color');
        if (intensity !== undefined) row.intensity = intensity;
        if (color !== undefined) row.color = [...color];
        sample.lights.push(row);
        break;
      }
      case 'clip': {
        const {a} = locate(keys, t);
        if (a >= 0 && !keys[a].stop) {
          const {at, clip, speed, loop} = keys[a];
          // Local clip time. The host wraps or clamps it with the clip's own duration.
          sample.clips.push({node: track.node, name: clip, at, time: (t - at) * speed, speed, loop});
        }
        break;
      }
      case 'fade': sample.fade = {value: channel(keys, t, 'value'), color: [...track.color]}; break;
      case 'letterbox': sample.letterbox = channel(keys, t, 'value'); break;
    }
  }
  return sample;
}

/**
 * Events with t0 < at <= t1, in time order, then track order, then list order.
 * inclusiveStart also returns the events exactly at t0 (the first window of a run).
 */
export function eventsBetween(source, t0, t1, {inclusiveStart = false} = {}) {
  const doc = admit(source);
  if (![t0, t1].every(t => typeof t === 'number' && Number.isFinite(t)))
    throw new TypeError('time: expected a finite number of seconds');
  const found = [];
  doc.tracks.forEach((track, index) => {
    if (track.type !== 'events') return;
    for (const event of track.events) {
      if ((event.at > t0 || (inclusiveStart && event.at === t0)) && event.at <= t1)
        found.push(event.data === undefined ? {at: event.at, name: event.name, track: index}
          : {at: event.at, name: event.name, data: event.data, track: index});
    }
  });
  // Array sort is stable: equal times keep track order, then list order.
  return found.sort((x, y) => x.at - y.at);
}

/** Resolve follow and lookAt with the host's node positions (world space, metres). */
export function resolveCinematicCamera(camera, nodePosition) {
  if (camera === null || camera === undefined) return null;
  const place = (point, ref, label) => {
    if (point) return [...point];
    const at = nodePosition?.(ref.node);
    if (!vec(at, -Infinity, Infinity)) throw new TypeError('camera.' + label + ': no position for node "' + ref.node + '"');
    return [at[0] + ref.offset[0], at[1] + ref.offset[1], at[2] + ref.offset[2]];
  };
  return {
    position: place(camera.position, camera.follow, 'follow'),
    target: place(camera.target, camera.lookAt, 'lookAt'),
    fov: camera.fov, shot: camera.shot,
  };
}

/** What a cinematic writes, so a host can save exactly that before playing. */
export function cinematicTargets(source) {
  const doc = admit(source);
  const targets = {camera: false, follows: [], nodes: [], lights: [], clips: []};
  const channels = (track, names) => names.filter(name => track.keys.some(key => key[name] !== undefined));
  for (const track of doc.tracks) {
    if (track.type === 'camera') {
      targets.camera = true;
      for (const key of track.keys) for (const ref of [key.follow, key.lookAt])
        if (ref && !targets.follows.includes(ref.node)) targets.follows.push(ref.node);
    } else if (track.type === 'node') targets.nodes.push({node: track.node, channels: channels(track, ['position', 'rotation', 'scale', 'visible'])});
    else if (track.type === 'light') targets.lights.push({light: track.light, channels: channels(track, ['intensity', 'color'])});
    else if (track.type === 'clip') targets.clips.push(track.node);
  }
  return targets;
}

/**
 * Read, through the host's readers, the values this cinematic will overwrite.
 * The result has the shape of a sample, limited to the touched channels.
 */
export function captureCinematicState(source, readers = {}) {
  const targets = cinematicTargets(source);
  const pick = (kind, id, channels, read) => {
    if (typeof read !== 'function') throw new TypeError('capture: missing ' + kind + ' reader');
    const value = read(id), row = {[kind]: id};
    for (const name of channels) {
      const v = value?.[name];
      const ok = name === 'visible' ? isBool(v) : name === 'intensity' ? num(v, -Infinity, Infinity) : vec(v, -Infinity, Infinity);
      if (!ok) throw new TypeError('capture: ' + kind + ' "' + id + '" has no valid ' + name);
      row[name] = Array.isArray(v) ? [...v] : v;
    }
    return row;
  };
  const state = {camera: null, nodes: [], lights: [], clips: [...targets.clips]};
  if (targets.camera) {
    if (typeof readers.camera !== 'function') throw new TypeError('capture: missing camera reader');
    const camera = readers.camera();
    if (!vec(camera?.position, -Infinity, Infinity) || !vec(camera?.target, -Infinity, Infinity) ||
        !(camera.fov === null || camera.fov === undefined || num(camera.fov, -Infinity, Infinity)))
      throw new TypeError('capture: the camera reader must return position, target and optional fov');
    state.camera = {position: [...camera.position], target: [...camera.target], fov: camera.fov ?? null};
  }
  for (const {node, channels} of targets.nodes) state.nodes.push(pick('node', node, channels, readers.node));
  for (const {light, channels} of targets.lights) state.lights.push(pick('light', light, channels, readers.light));
  return state;
}

/** Hand a captured state back to the host's writers. Clips are stopped, not rewound. */
export function restoreCinematicState(state, writers = {}) {
  if (!plain(state) || !Array.isArray(state.nodes) || !Array.isArray(state.lights) || !Array.isArray(state.clips))
    throw new TypeError('restore: expected a state from captureCinematicState');
  for (const node of state.clips) writers.clip?.(node);
  for (const row of state.nodes) writers.node?.(row);
  for (const row of state.lights) writers.light?.(row);
  if (state.camera) writers.camera?.(state.camera);
}

/**
 * Transport over one document. The host calls advance(dt) or advanceTo(time) from its own step;
 * events fire once, in order. Hooks: onEvent(event, {skipped}), onEnd({reason, time}),
 * capture() and restore(state).
 */
export function createCinematicPlayer(source, hooks = {}, options) {
  const doc = admitted.has(source) && options === undefined ? source : validateCinematic(source, options);
  if (!plain(hooks)) throw new TypeError('hooks: expected an object');
  for (const name of ['onEvent', 'onEnd', 'capture', 'restore']) {
    if (hooks[name] !== undefined && typeof hooks[name] !== 'function') throw new TypeError('hooks.' + name + ': expected a function');
  }
  const {onEvent, onEnd, capture, restore} = hooks;
  let state = 'idle', now = 0, fresh = true, epoch = 0, saved, holding = false;

  // False when a hook moved the player (seek, stop, skip) while events were being delivered.
  function emit(from, to, skipped) {
    const events = eventsBetween(doc, from, to, {inclusiveStart: fresh});
    fresh = false;
    const mine = epoch;
    for (const event of events) {
      onEvent?.(event, {skipped});
      if (epoch !== mine) return false;
    }
    return true;
  }
  function end(reason, at) {
    epoch++;
    onEnd?.({reason, time: at});
  }
  function forward(to) {
    if (state !== 'playing') return sampleCinematic(doc, now);
    const from = now, reached = to >= doc.duration;
    now = reached ? doc.duration : to;
    if (emit(from, now, false) && reached && state === 'playing') { state = 'ended'; end('completed', now); }
    return sampleCinematic(doc, now);
  }
  return {
    get doc() { return doc; },
    get duration() { return doc.duration; },
    get skippable() { return doc.skippable; },
    get state() { return state; },
    get time() { return now; },
    sample: () => sampleCinematic(doc, now),
    play() {
      if (state === 'playing') return false;
      if (state === 'ended') { now = 0; fresh = true; }
      if (state !== 'paused' && capture && !holding) { saved = capture(); holding = true; }
      state = 'playing';
      return true;
    },
    pause() {
      if (state !== 'playing') return false;
      state = 'paused';
      return true;
    },
    /** Move without emitting. Events at the new time fire on the next advance. */
    seek(t) {
      now = time(doc, t);
      fresh = true; epoch++;
      if (state === 'ended') state = 'paused';
      return now;
    },
    advance(dt) {
      if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) throw new TypeError('dt: expected a finite number of seconds, zero or more');
      return forward(now + dt);
    },
    /** Absolute time, for a host that counts ticks: tick * step has no accumulated rounding. */
    advanceTo(t) {
      if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError('time: expected a finite number of seconds');
      if (state !== 'playing') return sampleCinematic(doc, now);
      if (t < now) throw new RangeError('time: advanceTo cannot go back; use seek');
      return forward(t);
    },
    /** Jump to the end. The remaining events are delivered with skipped: true. */
    skip() {
      if (!doc.skippable || (state !== 'playing' && state !== 'paused')) return false;
      const from = now;
      now = doc.duration; state = 'ended';
      const mine = ++epoch;
      const events = eventsBetween(doc, from, now, {inclusiveStart: fresh});
      fresh = false;
      for (const event of events) {
        onEvent?.(event, {skipped: true});
        if (epoch !== mine) return true;
      }
      end('skipped', now);
      return true;
    },
    stop() {
      if (state === 'idle') return false;
      const running = state !== 'ended', at = now;
      state = 'idle'; now = 0; fresh = true;
      if (running) end('stopped', at); else epoch++;
      return true;
    },
    /** Give back what capture() saved when this run started. Once. */
    restore() {
      if (!holding) return false;
      const value = saved;
      saved = undefined; holding = false;
      restore?.(value);
      return true;
    },
  };
}
