// Web binding of the Rust terrain tile kernel (crates/world): a procedural
// relief recipe and a tile request go in, standalone typed arrays come out.
// No Three, no Rapier, no fetch: the caller supplies trusted WASM bytes.

/** The Rust `ReliefRecipe::default()`: rolling hills 120 m high, 600 m features. */
export const defaultReliefRecipe = Object.freeze({
  seed: 1, base: 0, amplitude: 120, wavelength: 600, octaves: 6, lacunarity: 2, gain: 0.5,
  ridge: 0, terraceStep: 0, terraceStrength: 0, cliffHeight: 0, cliffWavelength: 800,
  cliffSharpness: 0.8,
});

// Slot order of the WASM recipe buffer: Rust RECIPE_RANGES, then octaves.
const slots = ['base', 'amplitude', 'wavelength', 'lacunarity', 'gain', 'ridge', 'terraceStep',
  'terraceStrength', 'cliffHeight', 'cliffWavelength', 'cliffSharpness', 'octaves'];
const requestKeys = ['recipe', 'x', 'z', 'cells', 'cellSize', 'lod', 'heightOrder', 'coarseView'];
const required = ['terrain_abi', 'terrain_recipe', 'terrain_set_recipe', 'terrain_fingerprint',
  'terrain_tile_key', 'terrain_generate', 'terrain_key', 'terrain_key_len', 'terrain_error',
  'terrain_error_len', 'terrain_positions', 'terrain_positions_len', 'terrain_normals',
  'terrain_normals_len', 'terrain_indices', 'terrain_indices_len', 'terrain_heights',
  'terrain_heights_len', 'terrain_coarse_indices', 'terrain_coarse_indices_len',
  'terrain_coarse_error', 'terrain_min_height', 'terrain_max_height'];

const plain = (value, what, keys) => {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
    throw new TypeError(`Expected a plain ${what} object`);
  const unknown = Object.keys(value).find(key => !keys.includes(key));
  if (unknown !== undefined) throw new TypeError(`Unknown ${what} field \`${unknown}\``);
  return value;
};
const camel = text => text.replace(/`([a-z_]+)`/g,
  (_, name) => '`' + name.replace(/_(.)/g, (_, c) => c.toUpperCase()) + '`');

/**
 * Instantiate the kernel from `terrain.wasm` bytes or a compiled module.
 * One instance generates one tile at a time; use one instance per Worker.
 */
export async function createTerrainTiles(wasm) {
  let instance;
  if (wasm instanceof WebAssembly.Module) instance = await WebAssembly.instantiate(wasm);
  else if (wasm instanceof Uint8Array) ({instance} = await WebAssembly.instantiate(new Uint8Array(wasm)));
  else throw new TypeError('Expected terrain WASM bytes or a WebAssembly.Module');
  return bindTerrain(instance.exports);
}

// Internal entry point for the solver, sharing the same instance and
// marshaling. Only the measured path can issue a generation receipt.
export function bindTerrain(api, checked = false) {
  if (!(api.memory instanceof WebAssembly.Memory) ||
      required.some(name => typeof api[name] !== 'function') || api.terrain_abi() !== 1)
    throw new TypeError('Unsupported terrain WASM ABI');
  const decoder = new TextDecoder();
  const text = (ptr, length) => decoder.decode(new Uint8Array(api.memory.buffer, ptr, length));
  const refuse = () => {
    throw new RangeError(camel(text(api.terrain_error(), api.terrain_error_len())));
  };

  function setRecipe(recipe) {
    if (!api) throw new Error('Terrain tiles disposed');
    if (recipe?.source === 'nadir') {
      plain(recipe, 'Nadir recipe', ['source', 'latitude', 'longitude']);
      const {latitude = 0, longitude = 0} = recipe;
      if (typeof latitude !== 'number' || typeof longitude !== 'number')
        throw new TypeError('Nadir latitude and longitude must be numbers');
      if (typeof api.terrain_set_nadir !== 'function') throw new TypeError('Terrain WASM lacks Nadir terrain');
      if (!api.terrain_set_nadir(latitude, longitude)) refuse();
      return;
    }
    plain(recipe, 'relief recipe', ['seed', ...slots]);
    const seed = recipe.seed ?? defaultReliefRecipe.seed;
    const wide = typeof seed === 'bigint' ? seed : Number.isSafeInteger(seed) ? BigInt(seed) : -1n;
    if (wide < 0n || wide > 0xffff_ffff_ffff_ffffn)
      throw new RangeError('relief recipe field `seed` must be a safe integer or a bigint in 0..2^64-1');
    // Views are created per call: any call may grow, and so replace, the WASM memory.
    const input = new Float64Array(api.memory.buffer, api.terrain_recipe(), slots.length);
    slots.forEach((name, slot) => {
      const value = recipe[name] ?? defaultReliefRecipe[name];
      if (typeof value !== 'number') throw new TypeError(`relief recipe field \`${name}\` must be a number`);
      input[slot] = value;
    });
    if (!api.terrain_set_recipe(wide)) refuse();
  }

  function call(entry, request) {
    if (!api) throw new Error('Terrain tiles disposed');
    plain(request, 'terrain tile request', requestKeys);
    const {recipe, x, z, cells, cellSize, lod = 0, heightOrder = 'row-major', coarseView = false} = request;
    setRecipe(recipe);
    for (const [name, value] of [['x', x], ['z', z]])
      if (!Number.isInteger(value) || Math.abs(value) > 0x7fff_ffff)
        throw new RangeError(`tile \`${name}\` must be an integer tile coordinate`);
    for (const [name, value] of [['cells', cells], ['lod', lod]])
      if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff)
        throw new RangeError(`tile \`${name}\` must be a non-negative integer`);
    if (typeof cellSize !== 'number') throw new TypeError('tile `cellSize` must be a number');
    if (heightOrder !== 'row-major' && heightOrder !== 'column-major')
      throw new RangeError('tile `heightOrder` must be "row-major" or "column-major"');
    if (typeof coarseView !== 'boolean') throw new TypeError('tile `coarseView` must be a boolean');
    const flags = (heightOrder === 'column-major' ? 1 : 0) | (coarseView ? 2 : 0);
    if (!api[entry](x, z, cells, cellSize, lod, flags)) refuse();
    return text(api.terrain_key(), api.terrain_key_len());
  }

  return {
    recipeFingerprint(recipe) {
      setRecipe(recipe);
      return BigInt.asUintN(64, api.terrain_fingerprint()).toString(16).padStart(16, '0');
    },
    tileKey(request) {
      return call('terrain_tile_key', request);
    },
    generateTile(request) {
      const key = call(checked ? 'generation_generate' : 'terrain_generate', request);
      const {buffer} = api.memory;
      const floats = name => new Float32Array(buffer, api[name](), api[name + '_len']()).slice();
      const ints = name => new Uint32Array(buffer, api[name](), api[name + '_len']()).slice();
      const {x, z, cells, cellSize, lod = 0, heightOrder = 'row-major', coarseView = false} = request;
      const tile = {
        key, x, z, lod,
        cells: cells / 2 ** lod,
        cellSize: cellSize * 2 ** lod,
        size: cells * cellSize,
        positions: floats('terrain_positions'),
        normals: floats('terrain_normals'),
        indices: ints('terrain_indices'),
        heights: floats('terrain_heights'),
        heightOrder,
        minHeight: api.terrain_min_height(),
        maxHeight: api.terrain_max_height(),
      };
      if (checked) {
        const samples = api.generation_samples(), triangles = api.generation_triangles();
        if (!samples || samples !== tile.heights.length || 3 * triangles !== tile.indices.length)
          throw new Error('Missing native terrain receipt');
        tile.receipt = {key, samples, triangles};
      }
      if (coarseView) {
        tile.coarseIndices = ints('terrain_coarse_indices');
        tile.coarseError = api.terrain_coarse_error();
      }
      return tile;
    },
    dispose() {
      api = null; // Release the grow-only WASM memory even if callers keep this object.
    },
  };
}

/** The ArrayBuffers of a tile, for `postMessage(tile, terrainTileTransferList(tile))`. */
export function terrainTileTransferList(tile) {
  return ['positions', 'normals', 'indices', 'heights', 'coarseIndices']
    .filter(name => ArrayBuffer.isView(tile[name])).map(name => tile[name].buffer);
}
