// Probe only: one module of the page per variant of the programs, side by side. Run from the root of the repository.
import {execFileSync} from 'node:child_process';
import {copyFileSync, readFileSync, writeFileSync} from 'node:fs';
const swap = (file, find, put) => {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(find)) throw new Error(`not found in ${file}: ${find}`);
  writeFileSync(file, text.replace(find, () => put));
};
const git = (...args) => execFileSync('git', args, {stdio: 'inherit'});
const gpu = 'crates/clusters/gpu', script = 'web/scripts/virtual-geometry-frame.mjs';
const burn = '{program: \'burn\', indirect: casting, binds: {0: casts, 1: casting, 3: atlas, 5: aside}},';
const changes = {
  main: () => git('checkout', '-q', 'FETCH_HEAD', '--', gpu),
  tight: () => {},
  burn2: () => swap(script, burn, burn + '\n    ' + burn),
  lay2: () => {
    const file = `${gpu}/burn.wgsl`, text = readFileSync(file, 'utf8'), from = text.indexOf('@compute @workgroup_size(256)\nfn lay_over('), to = text.indexOf('\n}\n', from) + 3;
    const again = text.slice(from, to).replace('fn lay_over(', 'fn lay_peek(').replace('atomicExchange(', 'atomicLoad(').replace('at.x], 0u)', 'at.x])');
    if (from < 0 || !again.includes('atomicLoad(&aside[(pages.parts')) throw new Error('lay_over not as expected:\n' + again);
    writeFileSync(file, text.slice(0, to) + again + text.slice(to));
    swap(script, '{program: \'lay_over\', indirect: parts,', '{program: \'lay_peek\', indirect: parts, if: \'restless\', binds: {2: pages, 3: atlas, 4: {sheet: \'shadows\'}, 5: aside}},\n    {program: \'lay_over\', indirect: parts,');
    swap(script, '    lay_over: program(', '    lay_peek: program(\'sun.wgsl burn.wgsl\', \'lay_peek\', {2: \'read\', 3: \'write\', 4: \'laid\', 5: \'write\'}),\n    lay_over: program(');
  },
  coarse: () => swap(`${gpu}/cast.wgsl`, 'return error * scale > texel_of(viewer.level);', 'return error * scale > select(1.0, 2.0, things[thing].bones != 0u) * texel_of(viewer.level);'),
  // All that casts, drawn once more by the drawing circuit: what that costs beside what `burn2` does.
  raster: () => file => {
    swap(file, '  /** Writes a frame of `view` into `encoder`, that ends on `screen`.', readFileSync('experiments/engines/raster-patch.js', 'utf8').trim());
    swap(file, "        compute.end();\n", "        compute.end();\n        if (pass.name === 'shadow, draw') byHardware(encoder);\n");
    swap(file, 'return {ready, resize,', 'return {probeHard, ready, resize,');
  },
};
const list = [];
for (const [name, change] of Object.entries(changes)) {
  const after = change();
  execFileSync('node', [script], {stdio: 'inherit'});
  copyFileSync('web/src/virtual-geometry-program.js', `web/src/virtual-geometry-program-${name}.js`);
  copyFileSync('web/src/virtual-geometry.js', `web/src/virtual-geometry-${name}.js`);
  swap(`web/src/virtual-geometry-${name}.js`, './virtual-geometry-program.js', `./virtual-geometry-program-${name}.js`);
  if (name === 'raster') after(`web/src/virtual-geometry-${name}.js`);
  list.push(`  ${name}: () => import('../../web/src/virtual-geometry-${name}.js'),`);
  git('checkout', '-q', 'HEAD', '--', gpu, script, 'web/src/virtual-geometry-program.js', `${gpu}/frame.json`);
}
writeFileSync('experiments/engines/ab-list.js', `export const variants = {\n${list.join('\n')}\n};\n`);
