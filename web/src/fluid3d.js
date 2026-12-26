// Private instances of the no_std Rust MAC solver. The host supplies the
// trusted kernel separately from the scene. The solver owns its f64 arrays.
const boundaries = ['periodic', 'free', 'no-slip', 'free/no-slip', 'no-slip/free'];
const failures = ['', 'grid or cell budget', 'time step', 'solver options', 'physical input or correction budget',
  'field length', 'non-finite field', 'boundary violation', 'CFL limit exceeded', 'pressure solver did not converge'];

function requireValid(condition, field) {
  if (!condition) throw new RangeError('Invalid fluid3d ' + field);
}
function checkKeys(object, keys) {
  requireValid(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(k => keys.includes(k)), 'options');
}
function vector(values, field) {
  requireValid(Array.isArray(values) && values.length === 3, field);
  return [values[0], values[1], values[2]];
}
function copyInput(values, length, field) {
  const data = new Float64Array(length);
  if (values === undefined) return data;
  requireValid((Array.isArray(values) || values instanceof Float64Array) && values.length === length, field);
  for (let i = 0; i < length; i++) {
    const value = values[i];
    requireValid(Number.isFinite(value) && (field !== 'fraction' || (value >= 0 && value <= 1)), field);
    data[i] = value;
  }
  return data;
}
function checkFaces(values, count, stride, mode) {
  const block = (count + 1) * stride;
  for (let base = 0; base < values.length; base += block) for (let i = 0; i < stride; i++) {
    const low = values[base + i], high = values[base + i + count * stride];
    requireValid(mode === 0 ? low === high : low === 0 && high === 0, 'boundary violation');
  }
}
function target(out, length) {
  requireValid((out instanceof Float32Array || out instanceof Float64Array) && out.length === length, 'output buffer');
}

/** One staggered incompressible grid, optionally transporting a passive fraction. */
export async function createFluid3D(wasm, config) {
  checkKeys(config, ['size', 'spacing', 'boundary', 'u', 'v', 'w', 'fraction']);
  const {size, spacing, boundary = ['periodic', 'periodic', 'periodic'], u, v, w, fraction} = config;
  const [nx, ny, nz] = vector(size, 'size'), n = nx * ny * nz;
  requireValid([nx,ny,nz].every(d => Number.isInteger(d) && d >= 3 && d <= 4096) && n <= 32768, 'grid or cell budget');
  requireValid(Number.isFinite(spacing) && spacing > 0 && spacing <= 1e4, 'spacing');
  const modes = vector(boundary, 'boundary').map(b => boundaries.indexOf(b));
  requireValid(modes.every(b => b >= 0), 'boundary');
  const initial = [copyInput(u, (nx+1)*ny*nz, 'u'), copyInput(v, nx*(ny+1)*nz, 'v'),
    copyInput(w, nx*ny*(nz+1), 'w'), copyInput(fraction, n, 'fraction')];
  checkFaces(initial[0], nx, 1, modes[0]);
  checkFaces(initial[1], ny, nx, modes[1]);
  checkFaces(initial[2], nz, nx*ny, modes[2]);
  const transport = fraction !== undefined;
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const {exports: api} = await WebAssembly.instantiate(module);
  if (api.fluid3d_abi?.() !== 1 || api.fluid3d_capacity?.() !== 32768 ||
      typeof api.fluid3d_step !== 'function' || typeof api.fluid3d_buffer !== 'function' ||
      !(api.memory instanceof WebAssembly.Memory)) throw new TypeError('Unsupported fluid3d WASM ABI');
  let offset = api.fluid3d_buffer();
  function take(length) {
    const view = new Float64Array(api.memory.buffer, offset, length);
    offset += length * 8;
    return view;
  }
  const [x,y,z,amount] = initial.map(data => {
    const view = take(data.length);
    view.set(data);
    return view;
  });
  const report = take(4);
  let time = 0, advancing = false;

  function advance(seconds, options = {}) {
    requireValid(!advancing, 'reentrant advance');
    advancing = true;
    try {
      checkKeys(options, ['viscosity', 'acceleration', 'tolerance', 'maxIterations', 'maxCfl', 'maxVelocityCorrection']);
      const {viscosity = 0, acceleration = [0,0,0], tolerance = 1e-8, maxIterations = 500,
        maxCfl = 1, maxVelocityCorrection} = options;
      const force = vector(acceleration, 'acceleration');
      requireValid(Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(time + seconds) &&
        (seconds === 0 || time + seconds > time), 'time step');
      requireValid(Number.isFinite(viscosity) && force.every(Number.isFinite), 'physical input');
      requireValid(Number.isInteger(maxIterations) && maxIterations >= 1 && maxIterations <= 100000 &&
        Number.isFinite(tolerance) && Number.isFinite(maxCfl), 'solver options');
      if (transport) requireValid(Number.isFinite(maxVelocityCorrection) && maxVelocityCorrection >= 0, 'maxVelocityCorrection');
      const code = api.fluid3d_step(nx, ny, nz, spacing, ...modes, seconds, viscosity, ...force,
        tolerance, maxIterations, maxCfl, +transport, transport ? maxVelocityCorrection : 0);
      requireValid(code === 0, failures[code] ?? 'kernel status');
      time += seconds;
      return {time, iterations: report[0], projectedDivergenceRms: report[1],
        transportedDivergenceRms: report[2], maxVelocityCorrection: report[3]};
    } finally { advancing = false; }
  }

  // Caller-owned arrays can back a Three.js BufferAttribute or Data3DTexture.
  // Neither operation exposes WASM memory or allocates another full field.
  function copyCellVelocities(out) {
    target(out, 3*n);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cell = i + nx*(j + ny*k), a = cell + j + ny*k, b = cell + nx*k;
      out[3*cell] = .5*x[a] + .5*x[a+1];
      out[3*cell+1] = .5*y[b] + .5*y[b+nx];
      out[3*cell+2] = .5*z[cell] + .5*z[cell+nx*ny];
    }
    return out;
  }
  function copyFraction(out) {
    requireValid(transport, 'missing fraction');
    target(out, n);
    Float64Array.prototype.set.call(out, amount);
    return out;
  }
  function state() {
    return {time, u: x.slice(), v: y.slice(), w: z.slice(), ...transport && {fraction: amount.slice()}};
  }
  return Object.freeze({advance, state, copyCellVelocities, copyFraction});
}
