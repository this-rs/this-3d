import {NumberKeyframeTrack, Quaternion, QuaternionKeyframeTrack, VectorKeyframeTrack} from 'three';
import {MOTION_STEP} from './motion.js';
import {isAssetId} from './asset-catalog.js';
import {createGraphAnimator} from '../presentation/pose-three.js';

const MAX_CLIPS = 64;
const MAX_TRACKS = 256;
const MAX_VALUES = 1_000_000;
const MAX_DURATION = 3600;
const MAX_SPEED = 16;
const MAX_FADE_TICKS = 3600;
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

/**
 * Animation operates on a dedicated visual subtree, not on simulated poses.
 * With `graph`, the approved clips are played by a pose graph: its states,
 * transitions and fades, and its state kept by the host, instead of `play`
 * and `crossfade`.
 */
export function createAssetAnimator(visualRoot, clips, {approvedNames, ticksPerSecond = DEFAULT_TICK_RATE, graph} = {}) {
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
  if (graph !== undefined) {
    const {clips: options = {}, ...document} = graph ?? {};
    for (const name of Object.keys(options)) if (!bank.has(name)) throw new RangeError('Unapproved animation clip: ' + name);
    return createGraphAnimator(visualRoot, approvedNames.map(name => byName.get(name)),
      {...document, ticksPerSecond, clips: Object.fromEntries(approvedNames.map(name => [name, options[name] ?? {}]))});
  }

  let playing, fade, lastSampledTick;
  const rotation = new Quaternion(), otherRotation = new Quaternion();
  function verify(track) {
    if (!scopeIncludes(visualRoot, track.node) ||
        (track.field === 'morphTargetInfluences' && track.node[track.field]?.length !== track.size)) {
      throw new Error('Animation target no longer belongs to the visual subtree');
    }
  }
  function state(name, {atTick, speed=1, loop=false}={}) {
    const clip = bank.get(name);
    if (!clip) throw new RangeError('Unapproved animation clip');
    if (!validTick(atTick) || !Number.isFinite(speed) || speed <= 0 || speed > MAX_SPEED ||
        typeof loop !== 'boolean') throw new TypeError('Invalid animation start, speed, or loop');
    clip.tracks.forEach(verify);
    return {name, atTick, speed, loop, clip};
  }
  function timeFor({name, atTick, speed, loop, clip}, tick) {
    const elapsed = (tick - atTick) / ticksPerSecond * speed;
    const active = elapsed >= 0;
    const time = !active ? 0 : loop ? elapsed % clip.duration : Math.min(elapsed, clip.duration);
    return {name, time, active, finished: active && !loop && elapsed >= clip.duration};
  }
  const trackValue=(track,time,rest)=>track&&time.active?track.interpolant.evaluate(time.time):rest;
  const slotFor=track=>track.node.uuid+'.'+track.field;
  function stop() {
    if (!playing) return false;
    const rows = fade?.slots ?? playing.clip.tracks.map((track,i)=>({track,rest:playing.rest[i]}));
    playing = fade = lastSampledTick = undefined;
    // Do not write to detached/reparented objects, including on cleanup.
    for (const {track,rest} of rows) {
      if (scopeIncludes(visualRoot, track.node) &&
          (track.field !== 'morphTargetInfluences' || track.node[track.field]?.length === track.size)) {
        apply(track.node, track.field, rest, track.size);
      }
    }
    return true;
  }
  return {
    play(name, options) {
      const incoming=state(name,options);
      stop();
      playing = {...incoming, rest:incoming.clip.tracks.map(track=>read(track.node,track.field))};
    },
    crossfade(name, options) {
      const incoming=state(name,options);
      const fadeTicks=options?.fadeTicks;
      if (!Number.isInteger(fadeTicks) || fadeTicks<1 || fadeTicks>MAX_FADE_TICKS ||
          !validTick(incoming.atTick+fadeTicks)) throw new TypeError('Invalid animation fade length');
      const end=incoming.atTick+fadeTicks;
      if (!playing) throw new Error('Animation crossfade requires a playing clip');
      if (fade && (incoming.atTick<fade.end || !(lastSampledTick>=fade.end)))
        throw new RangeError('Animation crossfade overlaps a retained transition');
      if (incoming.atTick<playing.atTick) throw new RangeError('Animation crossfade starts before outgoing clip');
      playing.clip.tracks.forEach(verify);

      const rows=new Map();
      for (const [i,track] of playing.clip.tracks.entries()) {
        rows.set(slotFor(track),{track,from:track,rest:playing.rest[i],scratch:new Float64Array(track.size)});
      }
      const rest=incoming.clip.tracks.map(track=>{
        const slot=slotFor(track);
        let row=rows.get(slot);
        if (!row) {
          row={track,rest:read(track.node,track.field),scratch:new Float64Array(track.size)};
          rows.set(slot,row);
        }
        row.to=track;
        return row.rest;
      });
      // Keep exactly one reversible pair. No scene writes happen during scheduling.
      fade={from:playing,end,fadeTicks,slots:[...rows.values()]};
      playing={...incoming,rest};
      lastSampledTick=undefined;
    },
    sample(tick) {
      if (!validTick(tick)) throw new TypeError('Invalid animation tick');
      if (!playing) return undefined;
      const to=timeFor(playing,tick);
      if (!fade) {
        playing.clip.tracks.forEach(verify);
        for (const [i,track] of playing.clip.tracks.entries()) {
          apply(track.node, track.field, trackValue(track,to,playing.rest[i]), track.size, to.active);
        }
        lastSampledTick=tick;
        return to;
      }
      // Validate the entire reversible pair before mutating any local transform.
      for (const row of fade.slots) verify(row.track);
      const from=timeFor(fade.from,tick);
      const weight=Math.max(0,Math.min(1,(tick-playing.atTick)/fade.fadeTicks));
      for (const {track,from:outgoing,to:incoming,rest,scratch} of fade.slots) {
        const {node,field,size}=track;
        if (weight===0) apply(node,field,trackValue(outgoing,from,rest),size,!!outgoing&&from.active);
        else if (weight===1) apply(node,field,trackValue(incoming,to,rest),size,!!incoming&&to.active);
        else {
          // A restart of the same clip can reuse the same interpolant on both
          // timelines. Copy the first sample, since evaluate() reuses its buffer.
          scratch.set(trackValue(outgoing,from,rest));
          const target=trackValue(incoming,to,rest);
          if (field==='quaternion') {
            rotation.fromArray(scratch).normalize();
            otherRotation.fromArray(target).normalize();
            rotation.slerp(otherRotation,weight).toArray(scratch);
          } else {
            for(let i=0;i<size;i++)scratch[i]+=(target[i]-scratch[i])*weight;
          }
          apply(node,field,scratch,size,true);
        }
      }
      lastSampledTick=tick;
      if (tick<playing.atTick) return from;
      if (tick<fade.end) return {...to,transition:{from:fade.from.name,progress:weight}};
      return to;
    },
    stop,
  };
}

/** Apply one named static pose to this visual subtree. Never updates physics. */
export function setAssetMorphWeights(visualRoot, weights) {
  const entries=weights&&typeof weights==='object'&&!Array.isArray(weights)?Object.entries(weights):[];
  if(visualRoot?.isObject3D!==true||!entries.length||entries.length>8||
     entries.some(([key,value])=>!isAssetId(key)||!Number.isFinite(value)||value<0||value>1))
    throw new TypeError('Invalid named POSITION morph weights');
  const staged=[], found=new Set();
  visualRoot.traverse(node=>{
    const names=node.morphTargetDictionary, values=node.morphTargetInfluences;
    if(!names||!Array.isArray(values))return;
    if(!Array.isArray(node.geometry?.morphAttributes?.position)||node.geometry.morphTargetsRelative!==true||
       Object.keys(node.geometry.morphAttributes).some(k=>k!=='position'))
      throw new TypeError('Expected relative POSITION-only morph targets');
    for(const [key,value] of entries){
      if(!Object.hasOwn(names,key))continue;
      const i=names[key];
      if(!Number.isInteger(i)||i<0||i>=values.length)throw new TypeError('Invalid POSITION morph slot');
      found.add(key);staged.push([values,i,value]);
    }
  });
  if(found.size!==entries.length)throw new TypeError('Unknown named POSITION morph target');
  for(const [values,i,value] of staged)values[i]=value;
}
