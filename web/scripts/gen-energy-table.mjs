// Writes into the shader of the ray tracer (src/optics-shader.js) what one bounce off a rough interface does not send back
// out, and what Schlick's grazing term weighs of the rest: the sums over the facets of examples/render-contract/law.mjs, at
// the middles of 16 steps of roughness by 16 of the cosine of the view. The Rust tracer works the same table out for itself,
// over as many facets.
//
//   node scripts/gen-energy-table.mjs [--check]
import {readFileSync, writeFileSync} from 'node:fs';
import {summed} from '../examples/render-contract/law.mjs';

const STEPS = 16, file = new URL('../src/optics-shader.js', import.meta.url), text = readFileSync(file, 'utf8');
const short = value => value.toFixed(7).replace(/^0/, '');
const rows = Array.from({length: STEPS}, (_, i) => Array.from({length: STEPS}, (_, k) => {
  const {whole, grazing} = summed((i + .5) / STEPS, (k + .5) / STEPS, 96, 64);
  return `vec2(${short(1 - whole)},${short(grazing)})`;
}).join(','));
const from = text.indexOf('const vec2 BOUNCED'), to = text.indexOf(');\n', from) + 3;
if (from < 0) throw new Error('No table in the shader');
const made = `const vec2 BOUNCED[${STEPS * STEPS}] = vec2[${STEPS * STEPS}](\n${rows.join(',\n')});\n`, next = text.slice(0, from) + made + text.slice(to);
if (process.argv.includes('--check')) {
  if (next !== text) { console.error('The energy table of optics-shader.js is stale: node scripts/gen-energy-table.mjs'); process.exit(1); }
} else writeFileSync(file, next);
console.log(`${process.argv.includes('--check') ? 'checked' : 'wrote'} ${STEPS * STEPS} steps`);
