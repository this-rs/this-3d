// Domain-independent scale descent, measured terrain and native flora
// share one instance. Nothing in this layer imports a renderer or a DOM.
import {bindDescent} from './descent.js';
import {bindTerrain} from './terrain.js';

const required = ['generation_abi', 'generation_generate', 'generation_samples',
  'generation_triangles', 'generation_view', 'stand_chart', 'stand_form',
  'stand_stems', 'stand_result', 'stand_solve'];

export async function createGeneration(wasm) {
  if (!(wasm instanceof WebAssembly.Module || wasm instanceof Uint8Array))
    throw new TypeError('Expected generation WASM bytes or a WebAssembly.Module');
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  let api = (await WebAssembly.instantiate(module)).exports;
  if (required.some(name => typeof api[name] !== 'function') || api.generation_abi() !== 1)
    throw new TypeError('Unsupported generation WASM ABI');
  const terrain = bindTerrain(api, true);
  let descend = bindDescent(api), ready = false;
  const decoder = new TextDecoder();
  const live = () => { if (!api) throw new Error('Generation disposed'); };
  return {
    ...terrain,
    descend(question, options) {
      live();
      return descend(question, options);
    },
    coarseView(error, pixelsPerMetre, target = 1, hysteresis = 0.1, previous = false) {
      live();
      if (![error, pixelsPerMetre, target, hysteresis].every(Number.isFinite) || typeof previous !== 'boolean')
        throw new TypeError('Invalid projection parameters');
      const value = api.generation_view(error, pixelsPerMetre, target, hysteresis, previous);
      if (value < 0) throw new RangeError('Invalid projection parameters');
      return value === 1;
    },
    setTreeForms(forms) {
      live();
      ready = false;
      if (!Array.isArray(forms) || forms.length !== 18) throw new RangeError('Expected the 18 Nadir tree forms');
      for (let i = 0; i < forms.length; i++) {
        const {chart, reach, height, crown, trunk} = forms[i];
        if (!(chart instanceof Uint8Array) || chart.length !== 4096 ||
            ![reach, height, crown, trunk].every(Number.isFinite)) throw new TypeError('Invalid root chart');
        new Uint8Array(api.memory.buffer, api.stand_chart(), chart.length).set(chart);
        if (!api.stand_form(i, reach, height, crown, trunk)) throw new RangeError('Invalid tree form ' + i);
      }
      ready = true;
    },
    solveStand(stems, {seed = 0, rock = 0.25, down = [0, 0]} = {}) {
      live();
      if (!ready) throw new Error('Call setTreeForms before solveStand');
      if (!Array.isArray(stems) || stems.length > 32 || !Number.isSafeInteger(seed) || seed < 0 ||
          !Number.isFinite(rock) || !Array.isArray(down) || down.length !== 2 ||
          !down.every(Number.isFinite)) throw new RangeError('Invalid stand');
      const view = new Float32Array(api.memory.buffer, api.stand_stems(), stems.length * 5);
      for (const [i, {x, z, form, scale, worth = 1}] of stems.entries()) {
        if (![x, z, scale].every(Number.isFinite) || !Number.isInteger(form) || form < 0 || form >= 18 ||
            !Number.isInteger(worth) || worth < 1 || worth > 1000)
          throw new RangeError('Invalid stem');
        view.set([x, z, form, scale, worth], 5 * i);
      }
      const n = api.stand_solve(stems.length, BigInt(seed), rock, ...down);
      if (!n) throw new RangeError('Invalid stand');
      return JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, api.stand_result(), n)));
    },
    dispose() {
      terrain.dispose();
      api = descend = null;
    },
  };
}
