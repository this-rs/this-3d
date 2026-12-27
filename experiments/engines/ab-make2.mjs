// Probe only: where the time of the shadow of what bends goes. One module of the page per variant. Run from the root of the repository.
import {execFileSync} from 'node:child_process';
import {copyFileSync, readFileSync, writeFileSync} from 'node:fs';
const swap = (file, find, put) => {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(find)) throw new Error(`not found in ${file}: ${find}`);
  writeFileSync(file, text.replace(find, () => put));
};
const git = (...args) => execFileSync('git', args, {stdio: 'inherit'});
const gpu = 'crates/clusters/gpu', script = 'web/scripts/virtual-geometry-frame.mjs', burn = `${gpu}/burn.wgsl`;
const call = '{program: \'burn\', indirect: casting, binds: {0: casts, 1: casting, 3: atlas, 5: aside}},';
const changes = {
  main: () => {},
  // Nothing is drawn into the shadow at all: what all of it costs.
  none: () => swap(script, call, ''),
  // Each corner is carried twice: what carrying them costs.
  carried: () => swap(burn, 'spots[v] = vec4<f32>(carried(own, v), 1.0) * cast_.front;', 'let one = vec4<f32>(carried(own, v), 1.0) * cast_.front;\n      let two = vec4<f32>(carried(own, v ^ 1u), 1.0) * cast_.front;\n      spots[v] = one + two * 1e-30;'),
  // All is worked out and nothing is written: what writing the texels costs.
  unwritten: () => {
    swap(burn, '    if (is_parted) {\n      atomicMax(&aside[first + u32(x)], told);\n    } else {\n      atomicMax(&atlas[first + u32(x)], told);\n    }', '    if (told == 1u && x == 4096) {\n      atomicMax(&atlas[first + u32(x)], told);\n    }');
  },
  // How the height goes across a triangle is worked out only for one that touches a texel.
  late: () => {
    swap(burn, '    it.slope = vec2<f32>(ab.z * ac.y - ac.z * ab.y, ac.z * ab.x - ab.z * ac.x) / (ab.x * ac.y - ab.y * ac.x);\n', '');
    swap(burn, '  it.there = all(it.low <= it.high);\n', '  it.there = all(it.low <= it.high);\n  if (!it.there) {\n    return it;\n  }\n  if ((kind & 2u) == 0u) {\n    let u = p[1] - p[0];\n    let v = p[2] - p[0];\n    it.slope = vec2<f32>(u.z * v.y - v.z * u.y, v.z * u.x - u.z * v.x) / (u.x * v.y - u.y * v.x);\n  }\n');
  },
  // All that casts, drawn once more by the drawing circuit: what that costs.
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
