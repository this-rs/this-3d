import {validateSceneV2} from './scene-schema.js';

// Match Rust's inverse half-byte thresholds on the Float32 colour guides.
const thresholds = Float64Array.from({length:255}, (_,i) => {
  const s = (i + .5) / 255;
  return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
});

export function encodeSrgbByte(linear) {
  const v = Math.fround(linear);
  let lo = 0, hi = thresholds.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (thresholds[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const required = [
  'optics_abi', 'optics_input', 'optics_render', 'optics_error', 'optics_error_len',
  'optics_color', 'optics_depth', 'optics_ids', 'optics_motion', 'optics_previous_depth', 'optics_clear',
];

// Each instance owns one temporal history. The caller supplies a trusted
// binary. No imports, scene-selected code, automatic fetch or fallback.
export async function createOpticsRenderer(wasm) {
  if (!(wasm instanceof Uint8Array)) throw new TypeError('Expected optics WASM bytes');
  let {instance:{exports:api}} = await WebAssembly.instantiate(new Uint8Array(wasm));
  if (!(api.memory instanceof WebAssembly.Memory) ||
      required.some(name => typeof api[name] !== 'function') || api.optics_abi() !== 1)
    throw new TypeError('Unsupported optics WASM ABI');

  let pixels = 0, busy = false;
  function idle() {
    if (busy) throw new Error('Optics render in progress');
    if (!api) throw new Error('Optics renderer disposed');
  }
  function failed() {
    const ptr = api.optics_error(), n = api.optics_error_len();
    const message = n && ptr && new TextDecoder().decode(new Uint8Array(api.memory.buffer, ptr, n));
    throw new Error(message || 'Optics render failed');
  }
  function render(scene, width, height, options = {}) {
    idle();
    busy = true;
    try {
      if (![width,height].every(x => Number.isInteger(x) && x >= 1 && x <= 4096) ||
          width * height > 1048576) throw new RangeError('Invalid optics dimensions');
      if (!options || Object.getPrototypeOf(options) !== Object.prototype ||
          Object.keys(options).some(k => !['historyWeight', 'reset', 'samples', 'time'].includes(k)))
        throw new TypeError('Invalid optics options');
      const {historyWeight = 0, reset = false, samples = 1, time = 0} = options;
      if (samples !== 1 && samples !== 4) throw new RangeError('Optics samples must be 1 or 4');
      if (samples === 4 && typeof api.optics_render_samples_v1 !== 'function')
        throw new Error('Optics WASM lacks 4× sampling support. Rebuild optics.wasm.');
      if (!Number.isFinite(historyWeight) || historyWeight < 0 || historyWeight > .95 ||
          typeof reset !== 'boolean') throw new RangeError('Invalid optics history parameters');
      if (!Number.isFinite(time)) throw new RangeError('Invalid optics time');
      if (time !== 0 && typeof api.optics_time !== 'function') throw new Error('Optics WASM lacks a clock. Rebuild optics.wasm.');

      // Capture host getters once so validation and rendering see identical data.
      const source = validateSceneV2(structuredClone(scene));
      const bytes = new TextEncoder().encode(JSON.stringify(source));
      if (bytes.length > 524288) throw new RangeError('Optics scene exceeds 512 KiB');
      const ptr = api.optics_input(bytes.length);
      if (!ptr) failed();
      new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes);
      api.optics_time?.(time);
      const rgba = samples === 1
        ? api.optics_render(width, height, historyWeight, Number(reset))
        : api.optics_render_samples_v1(width, height, historyWeight, Number(reset), samples);
      if (!rgba) failed();
      pixels = width * height;
      // Allocation and rendering can grow WASM memory. Never cache or expose a view.
      return new Uint8ClampedArray(api.memory.buffer, rgba, 4 * pixels).slice();
    } finally {
      busy = false;
    }
  }
  function guides() {
    idle();
    if (!pixels) throw new Error('Render an optics frame before requesting guides');
    const floats = (ptr, channels) => new Float32Array(api.memory.buffer, ptr, channels * pixels).slice();
    return {
      color: floats(api.optics_color(), 3),
      depth: floats(api.optics_depth(), 1),
      ids: new Uint32Array(api.memory.buffer, api.optics_ids(), pixels).slice(),
      motion: floats(api.optics_motion(), 2),
      previousDepth: floats(api.optics_previous_depth(), 1),
    };
  }
  // What the last rendered scene asked for that the tracer did not draw:
  // one 'path: reason' string per authored field. Empty when nothing is missing.
  function unrendered() {
    idle();
    if (!pixels) throw new Error('Render an optics frame before requesting its unrendered fields');
    if (typeof api.optics_unrendered !== 'function')
      throw new Error('Optics WASM lacks the unrendered report. Rebuild optics.wasm.');
    const ptr = api.optics_unrendered(), n = api.optics_unrendered_len();
    if (!n) return [];
    return new TextDecoder().decode(new Uint8Array(api.memory.buffer, ptr, n)).split('\n');
  }
  function dispose() {
    if (!api) return;
    idle();
    api.optics_clear();
    api = null; // Release the grow-only WASM memory even if callers keep the renderer.
  }
  return {render, guides, unrendered, dispose};
}
