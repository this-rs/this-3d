export const MOTION_STEP = 1 / 60;
const MAX_STEPS = 5;
const STRIDE = 4;
const TAU = 2 * Math.PI;

function blend(from, to, alpha, heading) {
  if (!Number.isFinite(from)) return Number.isFinite(to) ? to : 0;
  if (!Number.isFinite(to) || alpha === 0) return from;
  if (alpha === 1) return to;
  let delta = to - from;
  if (heading) {
    delta %= TAU;
    if (delta > Math.PI) delta -= TAU;
    if (delta < -Math.PI) delta += TAU;
  }
  return from + delta * alpha;
}

function interpolateJS(previous, current, alpha, output, count) {
  alpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0;
  for (let i = 0; i < count * STRIDE; i++) {
    output[i] = blend(previous[i], current[i], alpha, i % STRIDE === 3);
  }
}

function frameJS(accumulator, elapsed) {
  const pending = accumulator >= 0 && accumulator < MOTION_STEP ? accumulator : 0;
  const delta = Number.isFinite(elapsed) ? Math.min(MAX_STEPS * MOTION_STEP, Math.max(0, elapsed)) : 0;
  const total = pending + delta;
  const steps = Math.min(MAX_STEPS, Math.floor((total + 1e-12) / MOTION_STEP));
  const remainder = Math.max(0, total - steps * MOTION_STEP);
  return {steps, remainder, alpha: remainder / MOTION_STEP};
}

function makeEngine(backend, interpolateBatch, fixedFrame) {
  return {
    backend,
    fixedFrame,
    // One x/y/z/yaw tuple per actor, in radians. Buffers can be reused each frame.
    interpolate(previous, current, alpha, output, count = current.length / STRIDE) {
      if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Nombre de poses invalide.');
      if (![previous, current, output].every(a => a instanceof Float64Array && a.length >= count * STRIDE)) {
        throw new RangeError('Les tampons de pose doivent contenir quatre Float64 par acteur.');
      }
      interpolateBatch(previous, current, alpha, output, count);
      return output;
    },
  };
}

const fallback = makeEngine('js', interpolateJS, frameJS);

function wasmEngine(exports) {
  if (exports.motion_abi() !== 1) throw new Error('ABI de mouvement inconnue.');
  const capacity = exports.pose_capacity();
  if (!Number.isSafeInteger(capacity) || capacity <= 0 ||
      ['interpolate_poses', 'fixed_frame', 'frame_remainder'].some(name => typeof exports[name] !== 'function')) {
    throw new Error('Noyau de mouvement incomplet.');
  }
  const slots = capacity * STRIDE;
  const banks = new Float64Array(exports.memory.buffer, exports.pose_buffer(), 3 * slots);
  function interpolateBatch(previous, current, alpha, output, count) {
    for (let first = 0; first < count; first += capacity) {
      const batch = Math.min(capacity, count - first);
      const start = first * STRIDE, end = (first + batch) * STRIDE;
      banks.set(previous.subarray(start, end), 0);
      banks.set(current.subarray(start, end), slots);
      exports.interpolate_poses(batch, alpha);
      output.set(banks.subarray(2 * slots, 2 * slots + batch * STRIDE), start);
    }
  }
  function fixedFrame(accumulator, elapsed) {
    const steps = exports.fixed_frame(accumulator, elapsed);
    const remainder = exports.frame_remainder();
    return {steps, remainder, alpha: remainder / MOTION_STEP};
  }
  return makeEngine('wasm', interpolateBatch, fixedFrame);
}

// A game can use the JS implementation immediately while the local asset loads.
// Tests and non-browser hosts may provide a loader that returns the binary bytes.
export async function loadEngineMotion(load) {
  try {
    const resource = await load();
    let bytes = resource;
    if (typeof resource?.arrayBuffer === 'function') {
      if (resource.ok === false) return fallback;
      bytes = await resource.arrayBuffer();
    }
    const {instance} = await WebAssembly.instantiate(bytes);
    return wasmEngine(instance.exports);
  } catch {
    return fallback;
  }
}

export const engineMotion = fallback;
