// Probe only: what bends, drawn into its shadow by the drawing circuit, beside the program that draws it now. Run from the root of the repository.
import {execFileSync} from 'node:child_process';
import {copyFileSync, readFileSync, writeFileSync} from 'node:fs';
const swap = (file, find, put) => {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(find)) throw new Error(`not found in ${file}: ${find}`);
  writeFileSync(file, text.replace(find, () => put));
};
const git = (...args) => execFileSync('git', args, {stdio: 'inherit'});
const gpu = 'crates/clusters/gpu', script = 'web/scripts/virtual-geometry-frame.mjs', burn = `${gpu}/burn.wgsl`;
const changes = {
  main: () => {},
  hard: () => {
    swap(burn, '  let there = index < min(now.many, now.room);\n  let cast_ = casts[now.first + select(0u, index, there)];', '  let listed = index < min(now.many, now.room);\n  let cast_ = casts[now.first + select(0u, index, listed)];\n  let there = listed && (cast_.page >> 31u) == 0u;');
    return file => {
      swap(file, '  /** Writes a frame of `view` into `encoder`, that ends on `screen`.', readFileSync('experiments/engines/hard-patch.js', 'utf8') + '  /** Writes a frame of `view` into `encoder`, that ends on `screen`.');
      swap(file, 'const compute = encoder.beginComputePass({label: pass.name, timestampWrites});', 'let compute = encoder.beginComputePass({label: pass.name, timestampWrites});');
      swap(file, '          if (last !== step.program) compute.setPipeline(pipelineOf(step.program));', "          if (step.program === 'lay') { compute = byCircuit(encoder, compute); last = null; }\n          if (last !== step.program) compute.setPipeline(pipelineOf(step.program));");
    };
  },
  // Nothing is drawn into the shadow at all: what all of it costs.
  none: () => swap(script, '{program: \'burn\', indirect: casting, binds: {0: casts, 1: casting, 3: atlas, 5: aside}},', ''),
};
const list = [];
for (const [name, change] of Object.entries(changes)) {
  const after = change();
  execFileSync('node', [script], {stdio: 'inherit'});
  copyFileSync('web/src/virtual-geometry-program.js', `web/src/virtual-geometry-program-${name}.js`);
  copyFileSync('web/src/virtual-geometry.js', `web/src/virtual-geometry-${name}.js`);
  swap(`web/src/virtual-geometry-${name}.js`, './virtual-geometry-program.js', `./virtual-geometry-program-${name}.js`);
  after?.(`web/src/virtual-geometry-${name}.js`);
  list.push(`  ${name}: () => import('../../web/src/virtual-geometry-${name}.js'),`);
  git('checkout', '-q', 'HEAD', '--', gpu, script, 'web/src/virtual-geometry-program.js', `${gpu}/frame.json`);
}
writeFileSync('experiments/engines/ab-list.js', `export const variants = {\n${list.join('\n')}\n};\n`);
