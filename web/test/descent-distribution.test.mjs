import {test} from 'node:test';
import {equal, ok, rejects} from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {buildExplorer} from '../examples/descent/build-player.mjs';
import {maps} from '../examples/descent/scans.js';

test('desktop Nadir builds from a read-only engine with local worker, scans and Rust terrain', async t => {
  const outdir = mkdtempSync(join(tmpdir(), 'this-3d-explorer-'));
  t.after(() => rmSync(outdir, {recursive: true, force: true}));
  const planet = fileURLToPath(new URL('../build/planet.wasm', import.meta.url));
  const read = name => readFileSync(join(outdir, name), 'utf8');
  await buildExplorer({build, outdir, planet, target: 'safari16'});
  const html = read('index.html');
  equal(html.match(/<script[^>]*>/g)?.join(''), '<script type="module" src="./player.js">');
  ok(!html.includes('<video'));
  ok(!html.includes('people-voice'));
  ok(!readdirSync(join(outdir, 'materials')).includes('bonjour.mp3'));
  const player = read('player.js'), worker = read('bake-worker.js');
  const bytes = readFileSync(planet, 'base64');
  ok(player.includes(bytes) && worker.includes(bytes));
  ok(player.includes('./bake-worker.js'));
  ok(!player.includes('/nadir-frame'));
  ok(!player.includes('Tu viens avec moi'));
  equal(readdirSync(join(outdir, 'materials')).filter(name=>name.endsWith('.jpg')).length,4);
  for (const stem of Object.values(maps)) {
    const file = 'materials/' + stem + '.jpg';
    const original = readFileSync(new URL('../examples/descent/' + file, import.meta.url));
    ok(original.equals(readFileSync(join(outdir, file))));
  }
  const invalid = join(outdir, 'other.wasm');
  writeFileSync(invalid, Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  await rejects(buildExplorer({build, outdir, planet: invalid}), /Unsupported planetary kernel/);
  equal(read('player.js'), player);
});
