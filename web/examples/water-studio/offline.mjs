// node offline.mjs [output.html] [--high]
// Store frame zero and each successive 10 ms of the same simulated tanks as the live page.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {buildSync} from 'esbuild';
import {capture, tank} from './simulation.mjs';

const here = import.meta.dirname;
const source = name => readFileSync(resolve(here, name), 'utf8');

function bake(kind, n, last) {
  const water = tank(kind, n);
  const frames = [];
  try {
    for (let frame = 0; frame <= last; frame++) {
      if (frame) water.advance(.01);
      frames.push(capture(water));
    }
  } finally { water.dispose(); }
  return {n, frames};
}

function encode({n, frames}) {
  if (!Number.isInteger(n) || n < 1 || !Array.isArray(frames) || !frames.length ||
      !frames.every(frame => frame instanceof Uint8Array && frame.length === n ** 3)) {
    throw new TypeError('Expected one byte per cell in every cubic frame');
  }
  return {n, data: gzipSync(Buffer.concat(frames), {level: 9}).toString('base64')};
}

/** Assemble an offline page from {drop: {n, frames}, dam: {n, frames}} without advancing either tank. */
export function buildStudio(clips) {
  const data = JSON.stringify({drop: encode(clips.drop), dam: encode(clips.dam)});
  const template = source('index.html');
  const licence = source('../../node_modules/three/LICENSE');
  const tag = '<script type="module" src="./main.mjs"></script>';
  if (!template.includes(tag) || licence.includes('-->')) throw new Error('Unexpected water studio template or licence');
  const bundle = buildSync({
    entryPoints: [resolve(here, 'main.mjs')],
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
    minify: true, metafile: true, legalComments: 'inline',
  });
  const outputs = Object.values(bundle.metafile.outputs);
  if (outputs.length !== 1 || outputs[0].imports.length) throw new Error('Unexpected external assets in water studio');
  const js = bundle.outputFiles[0].text.replace(/<\/script/gi, match => '<\\/' + match.slice(2));
  return template
    .replace(/<script\s+type=["']importmap["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(tag, () => `<!--\n${licence}\n-->\n<script>globalThis.waterClips=${data};</script>\n<script type="module">\n${js}\n</script>`);
}

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2);
  const high = args.includes('--high');
  const paths = args.filter(arg => arg !== '--high');
  if (paths.length > 1 || paths[0]?.startsWith('--')) throw new Error('Usage: node offline.mjs [output.html] [--high]');
  const target = paths.length ? resolve(paths[0]) : resolve(here, '../../build/WaterStudio.html');
  const last = high ? 34 : 30;
  const html = buildStudio({drop: bake('drop', high ? 48 : 24, last), dam: bake('dam', high ? 44 : 24, last)});
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, html);
  console.log('Wrote', target, '(' + Buffer.byteLength(html) + ' bytes)');
}
