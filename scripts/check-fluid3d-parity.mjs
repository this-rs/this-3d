// The native executable supplies initial data and a binary64 oracle at every step.
// Build web/build/fluid3d.wasm with bash wasm/build.sh --fluid3d first.
import {equal, ok} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createFluid3D} from '../web/src/fluid3d.js';

const root = new URL('../', import.meta.url);
const bytes = readFileSync(new URL('web/build/fluid3d.wasm', root));
const wasm = await WebAssembly.compile(bytes);
const browser = process.argv.includes('--browser');
const fixtures = [];
const oracle = execFileSync('cargo', ['run', '--release', '--quiet', '--locked', '--example', 'fluid3d_trace'],
  {cwd: root, maxBuffer: 4*1024*1024});
let cursor = 0, compared = 0, steps = 0;
const read = () => { const value = oracle.readDoubleLE(cursor); cursor += 8; return value; };
const values = n => Float64Array.from({length: n}, read);
const size = [7,6,5], [nx,ny,nz] = size;
const p = 'periodic';
for (const boundary of [[p,p,p],[p,'no-slip',p],['free','no-slip','free'],['no-slip/free',p,'free/no-slip']]) {
  for (const transport of [false,true]) {
    const u = values((nx+1)*ny*nz), v = values(nx*(ny+1)*nz), w = values(nx*ny*(nz+1));
    const fraction = transport ? values(nx*ny*nz) : undefined;
    const fluid = await createFluid3D(wasm, {size, spacing: .25, boundary, u, v, w, fraction});
    const frames = [];
    if (browser && transport) fixtures.push({config: {size, spacing: .25, boundary,
      u: [...u], v: [...v], w: [...w], fraction: [...fraction]}, frames});
    for (let step = 1; step <= 16; step++) {
      const report = fluid.advance(.01, {viscosity: .007, acceleration: [.02,-.1,.03],
        tolerance: 1e-10, maxVelocityCorrection: 1e-5});
      const {iterations, projectedDivergenceRms, transportedDivergenceRms, maxVelocityCorrection} = report;
      const fields = fluid.state();
      const check = (name, data) => {
        for (let i = 0; i < data.length; i++) {
          const expected = read();
          if (!Number.isFinite(expected) || !Object.is(data[i], expected)) {
            throw new Error([boundary, transport, step, name, i, data[i], expected].join(' / '));
          }
          compared++;
        }
      };
      check('report', [iterations, projectedDivergenceRms, transportedDivergenceRms, maxVelocityCorrection]);
      for (const key of ['u', 'v', 'w']) check(key, fields[key]);
      if (transport) {
        check('fraction', fields.fraction);
        if (browser) frames.push(Array.from(fields.fraction, Math.fround));
        ok(Math.abs(fields.fraction.reduce((a,b) => a+b) - fraction.reduce((a,b) => a+b)) < 1e-11);
      }
      steps++;
    }
  }
}
equal(cursor, oracle.length);
console.log('Native and WebAssembly MAC fields agree exactly for %d doubles over %d steps.', compared, steps);

if (browser) {
  const {checkTextures} = await import('../web/scripts/fluid3d-browser.mjs');
  await checkTextures(bytes, fixtures);
}
