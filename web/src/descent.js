// The same generation.wasm instance can serve terrain, flora and finite
// design questions. The Rust descent owns all choices and proof checks.
const required = ['descent_abi', 'descent_input', 'descent_solve', 'descent_output'];
const limit = 1 << 20;
const invalid = () => ({status: 'invalid', parts: [], scales: [], returned: 0, steps: 0});

function encode(encoder, question, options) {
  // Keep the wire format lossless. JSON alone silently drops undefined
  // members and converts non-finite numbers to null. The native side
  // checks all domain bounds and references before any search.
  let count = 0;
  const text = JSON.stringify({question, options}, (key, value) => {
    if (++count > limit / 2 || key.length > 16) throw new RangeError();
    if (Number.isSafeInteger(value)) return value;
    if (Array.isArray(value) && value.length <= limit / 2) return value;
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
      return value;
    throw new TypeError();
  });
  return text.length <= limit ? encoder.encode(text) : null;
}

/** Bind the synchronous descent to trusted generation.wasm exports.
 * Each result is detached from the instance and survives later calls. */
export function bindDescent(api) {
  if (!(api?.memory instanceof WebAssembly.Memory) ||
      required.some(name => typeof api[name] !== 'function') || api.descent_abi() !== 1)
    throw new TypeError('Unsupported descent WASM ABI');
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  return function descend(question, options = {}) {
    let bytes;
    try {
      bytes = encode(encoder, question, options);
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) return invalid();
      throw error;
    }
    if (!bytes || bytes.length > limit) return invalid();
    const input = api.descent_input(bytes.length);
    if (!input) return invalid();
    new Uint8Array(api.memory.buffer, input, bytes.length).set(bytes);
    const length = api.descent_solve(), output = api.descent_output();
    // Search or serialization can grow memory and invalidate the input view.
    return JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, output, length)));
  };
}
